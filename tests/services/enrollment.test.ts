import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { availabilityResponses, consents, duties, outboundMessages, people, qualifications, unavailabilities } from '../../server/db/schema'
import {
  approveEnrollmentRequest, createEnrollment, describeEnrollment, listEnrollmentRequests, listEnrollments,
  pendingEnrollmentCount, rejectEnrollmentRequest, reopenEnrollmentRequest, submitEnrollment, updateEnrollment,
} from '../../server/services/enrollment'
import { scheduleRequest } from '../../server/services/availability'
import { makeChurch, makeService, useDb } from '../helpers'

const NOW = new Date('2026-12-20T12:00:00Z')
const CLOSES = new Date('2027-01-07T23:00:00Z')

describe('inscrição aberta de voluntários', () => {
  const db = useDb()

  async function setup() {
    const f = await makeChurch(db(), 'porto')
    await db().update(duties).set({ coordinationOnly: true }).where(eq(duties.id, f.duties.sermao!))
    const s1 = await makeService(db(), f, '2027-01-10')
    const s2 = await makeService(db(), f, '2027-01-17')
    const e = await createEnrollment(db(), f.coord.ctx, { title: 'Voluntários 2027', month: '2027-01', closesAt: CLOSES }, NOW)
    return { f, e, s1, s2 }
  }

  it('só a coordenação abre; prazo precisa ser no futuro', async () => {
    const f = await makeChurch(db(), 'porto')
    await expect(createEnrollment(db(), f.ana.ctx, { closesAt: CLOSES }, NOW)).rejects.toMatchObject({ status: 403 })
    await expect(createEnrollment(db(), f.coord.ctx, { closesAt: new Date('2026-12-01T00:00:00Z') }, NOW)).rejects.toMatchObject({ code: 'closes_in_past' })
  })

  it('página pública mostra áreas sem funções só da coordenação e os cultos do mês', async () => {
    const { f, e } = await setup()
    const page = await describeEnrollment(db(), e.code, NOW)
    expect(page.open).toBe(true)
    expect(page.services).toHaveLength(2)
    const liturgia = page.areas.find((a) => a.id === f.ministries.Liturgia)!
    expect(liturgia.duties).toContain('Leitura')
    expect(liturgia.duties).not.toContain('Sermão')
    expect(JSON.stringify(page)).not.toContain('Ana Lima')
  })

  it('envio grava pedido, reenvio pelo mesmo WhatsApp atualiza, e encerrada responde 410', async () => {
    const { f, e, s1 } = await setup()
    const base = { displayName: 'Maria Nova', phone: '(51) 99876-5432', ministryIds: [f.ministries.Liturgia!], consent: true }
    const r1 = await submitEnrollment(db(), e.code, { ...base, unavailableServiceIds: [s1.id] }, NOW)
    expect(r1).toMatchObject({ ok: true, updated: false })
    const r2 = await submitEnrollment(db(), e.code, { ...base, ministryIds: [f.ministries.Liturgia!, f.ministries['Café']!] }, NOW)
    expect(r2.updated).toBe(true)
    const list = await listEnrollmentRequests(db(), f.coord.ctx, e.id)
    expect(list.requests).toHaveLength(1)
    expect(list.requests[0]!.ministryIds).toHaveLength(2)
    expect(list.requests[0]!.unavailableServiceIds).toEqual([])
    expect(await pendingEnrollmentCount(db(), f.church.id)).toBe(1)

    await expect(submitEnrollment(db(), e.code, { ...base, consent: false }, NOW)).rejects.toBeTruthy()
    await updateEnrollment(db(), f.coord.ctx, e.id, { closed: true }, NOW)
    await expect(submitEnrollment(db(), e.code, base, new Date(NOW.getTime() + 1000))).rejects.toMatchObject({ status: 410 })
  })

  it('robô (campo escondido preenchido) recebe sucesso falso e nada é gravado', async () => {
    const { f, e } = await setup()
    await submitEnrollment(db(), e.code, { displayName: 'Bot', phone: '51999990000', ministryIds: [f.ministries.Liturgia!], consent: true, website: 'spam.com' }, NOW)
    expect((await listEnrollmentRequests(db(), f.coord.ctx, e.id)).requests).toHaveLength(0)
  })

  it('aprovar cria a pessoa com as funções escolhidas, consentimento, indisponibilidade, resposta e convite', async () => {
    const { f, e, s1 } = await setup()
    await scheduleRequest(db(), f.coord.ctx, '2027-01', { sendAt: new Date(Date.now() + 86400_000), deadlineAt: new Date(Date.now() + 2 * 86400_000) })
    await submitEnrollment(db(), e.code, { displayName: 'Maria Nova', phone: '51998765432', ministryIds: [f.ministries.Liturgia!], unavailableServiceIds: [s1.id], consent: true }, NOW)
    const req = (await listEnrollmentRequests(db(), f.coord.ctx, e.id)).requests[0]!
    // Sugere as funções abertas da área, nunca as da coordenação.
    expect(req.suggestedDutyIds).toEqual(expect.arrayContaining([f.duties.leitura, f.duties.abertura]))
    expect(req.suggestedDutyIds).not.toContain(f.duties.sermao)

    const res = await approveEnrollmentRequest(db(), f.coord.ctx, req.id, { dutyIds: [f.duties.leitura!, f.duties.cafe!] })
    expect(res.created).toBe(true)
    const person = await db().query.people.findFirst({ where: eq(people.id, res.personId) })
    expect(person).toMatchObject({ displayName: 'Maria Nova', phoneE164: '+5551998765432' })
    const quals = await db().select().from(qualifications).where(eq(qualifications.personId, res.personId))
    expect(quals.map((q) => q.dutyId).sort()).toEqual([f.duties.leitura!, f.duties.cafe!].sort())
    const consent = await db().query.consents.findFirst({ where: eq(consents.personId, res.personId) })
    expect(consent).toMatchObject({ status: 'granted', source: 'formulario' })
    expect(await db().select().from(unavailabilities).where(eq(unavailabilities.personId, res.personId))).toHaveLength(1)
    expect(await db().select().from(availabilityResponses).where(eq(availabilityResponses.personId, res.personId))).toHaveLength(1)
    expect(res.invite.sent).toBe(true)
    const invites = await db().select().from(outboundMessages).where(and(eq(outboundMessages.personId, res.personId)))
    expect(invites.length).toBeGreaterThan(0)
    expect(await pendingEnrollmentCount(db(), f.church.id)).toBe(0)
    await expect(approveEnrollmentRequest(db(), f.coord.ctx, req.id, { dutyIds: [] })).rejects.toMatchObject({ status: 409 })
  })

  it('mesmo WhatsApp de quem já está cadastrado renova as funções dessa pessoa sem duplicar', async () => {
    const { f, e } = await setup()
    // Ana já faz leitura, abertura e café; a coordenação também a pôs no Sermão.
    await db().insert(qualifications).values({ churchId: f.church.id, personId: f.ana.id, dutyId: f.duties.sermao! }).onConflictDoNothing()
    await submitEnrollment(db(), e.code, { displayName: 'Ana L.', phone: f.ana.phone!, ministryIds: [f.ministries['Mídia']!], consent: true }, NOW)
    const req = (await listEnrollmentRequests(db(), f.coord.ctx, e.id)).requests[0]!
    expect(req.existingPerson?.id).toBe(f.ana.id)
    expect(req.existingPerson?.dutyIds).toEqual(expect.arrayContaining([f.duties.leitura, f.duties.cafe, f.duties.sermao]))
    // Vem marcado o que é da área escolhida e o que só a coordenação atribui; a leitura não.
    expect(req.suggestedDutyIds).toEqual(expect.arrayContaining([f.duties.holyrics, f.duties.sermao]))
    expect(req.suggestedDutyIds).not.toContain(f.duties.leitura)

    const res = await approveEnrollmentRequest(db(), f.coord.ctx, req.id, { dutyIds: [f.duties.holyrics!] })
    expect(res).toMatchObject({ personId: f.ana.id, created: false })
    expect([...res.removedDutyIds].sort()).toEqual([f.duties.leitura, f.duties.abertura, f.duties.cafe].sort())
    // Ana já tem conta: sem convite.
    expect(res.invite.sent).toBe(false)
    const quals = (await db().select().from(qualifications).where(eq(qualifications.personId, f.ana.id))).map((q) => q.dutyId)
    expect(quals.sort()).toEqual([f.duties.holyrics, f.duties.sermao].sort())
    const anas = await db().select().from(people).where(eq(people.phoneE164, f.ana.phone!))
    expect(anas).toHaveLength(1)
  })

  it('recusar, desfazer a recusa, e reabrir com novo prazo', async () => {
    const { f, e } = await setup()
    await submitEnrollment(db(), e.code, { displayName: 'Zé', phone: '51911112222', ministryIds: [f.ministries.Louvor!], consent: true }, NOW)
    const req = (await listEnrollmentRequests(db(), f.coord.ctx, e.id)).requests[0]!
    await rejectEnrollmentRequest(db(), f.coord.ctx, req.id)
    expect((await listEnrollmentRequests(db(), f.coord.ctx, e.id)).requests[0]!.status).toBe('rejected')
    await reopenEnrollmentRequest(db(), f.coord.ctx, req.id)
    expect((await listEnrollmentRequests(db(), f.coord.ctx, e.id)).requests[0]!.status).toBe('pending')

    await updateEnrollment(db(), f.coord.ctx, e.id, { closed: true }, NOW)
    expect((await listEnrollments(db(), f.coord.ctx, NOW))[0]).toMatchObject({ open: false })
    await updateEnrollment(db(), f.coord.ctx, e.id, { closed: false, closesAt: new Date('2027-01-09T23:00:00Z') }, NOW)
    expect((await describeEnrollment(db(), e.code, NOW)).open).toBe(true)
  })

  it('outra igreja não vê nem decide os pedidos', async () => {
    const { f, e } = await setup()
    const other = await makeChurch(db(), 'outra')
    await submitEnrollment(db(), e.code, { displayName: 'Maria', phone: '51933334444', ministryIds: [f.ministries.Liturgia!], consent: true }, NOW)
    const req = (await listEnrollmentRequests(db(), f.coord.ctx, e.id)).requests[0]!
    await expect(listEnrollmentRequests(db(), other.coord.ctx, e.id)).rejects.toMatchObject({ status: 404 })
    await expect(approveEnrollmentRequest(db(), other.coord.ctx, req.id, { dutyIds: [] })).rejects.toMatchObject({ status: 404 })
    await expect(rejectEnrollmentRequest(db(), other.coord.ctx, req.id)).rejects.toMatchObject({ status: 404 })
    await expect(submitEnrollment(db(), e.code, { displayName: 'Xis', phone: '51933334445', ministryIds: [other.ministries.Liturgia!], consent: true }, NOW))
      .rejects.toMatchObject({ code: 'invalid_area' })
  })
})

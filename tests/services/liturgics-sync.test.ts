import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { churches, duties, outboundMessages, services, slots } from '../../server/db/schema'
import type { LiturgicsRoster, LiturgicsService } from '../../server/integrations/liturgics'
import { clearLiturgicsCache, linkLiturgics, liturgicsTesting, setServiceMatch } from '../../server/services/liturgics-bridge'
import { inNoticeHours, readingLabel, syncLiturgics } from '../../server/services/liturgics-sync'
import { assignPerson, publishMonth } from '../../server/services/schedule'
import { fixtureResponse, fixtureService } from '../../scripts/liturgics-fixture'
import { makeChurch, makeService, slotOf, useDb } from '../helpers'

const KEY = `lgi_${'a'.repeat(43)}`
// Quinta antes do domingo 08/11: dentro da semana dos avisos.
const NOW = new Date('2026-11-05T12:00:00Z')
let writes: { id: string, body: LiturgicsRoster }[] = []
let servicesFor: (date: string) => LiturgicsService[]

// Culto marcado "Pronto para a equipe" no Liturgics.
const settled = (date: string, extra: Partial<LiturgicsService> = {}): LiturgicsService => ({ ...fixtureService(date), readyForTeamAt: '2026-11-04T22:00:00.000Z', ...extra })

beforeEach(() => {
  writes = []
  servicesFor = (d) => [settled(d)]
  clearLiturgicsCache()
  liturgicsTesting.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const auth = new Headers(init?.headers).get('authorization')
    const roster = url.pathname.match(/^\/v1\/integration\/services\/(.+)\/roster$/)
    if (roster && init?.method === 'PUT') {
      writes.push({ id: decodeURIComponent(roster[1]!), body: JSON.parse(String(init.body)) })
      return new Response(JSON.stringify({ revision: writes.length, changed: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    const { status, body } = fixtureResponse(url.pathname, url.searchParams, auth, (d) => servicesFor(d))
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
})
afterEach(() => {
  liturgicsTesting.fetch = undefined
})

describe('ponte com o Liturgics: escala e avisos', () => {
  const db = useDb()

  async function scenario() {
    const f = await makeChurch(db(), 'porto')
    await linkLiturgics(db(), f.coord.ctx, { key: KEY })
    Object.assign(f.church, await db().query.churches.findFirst({ where: eq(churches.id, f.church.id) }))
    const service = await makeService(db(), f, '2026-11-08')
    const svcSlots = await db().select().from(slots).where(eq(slots.serviceId, service.id))
    const dutyId = async (name: string) => (await db().query.duties.findFirst({ where: and(eq(duties.churchId, f.church.id), eq(duties.name, name)) }))!.id
    await assignPerson(db(), f.coord.ctx, slotOf(svcSlots, f.duties.leitura!), { personId: f.ana.id, notifyNow: false })
    await assignPerson(db(), f.coord.ctx, slotOf(svcSlots, f.duties.leitura!), { personId: f.bruno.id, notifyNow: false })
    await assignPerson(db(), f.coord.ctx, slotOf(svcSlots, f.duties.sermao!), { personId: f.pastor.id, notifyNow: false })
    await assignPerson(db(), f.coord.ctx, slotOf(svcSlots, f.duties.louvor!), { personId: f.carla.id, notifyNow: false })
    await assignPerson(db(), f.coord.ctx, slotOf(svcSlots, await dutyId('Eucaristia: preside')), { personId: f.pastor.id, notifyNow: false })
    return { f, service, svcSlots }
  }

  const notices = async (kind: string) => db().select().from(outboundMessages).where(eq(outboundMessages.kind, kind))

  it('manda a escala ao culto do Liturgics: partes, pastor e a Eucaristia; repete só quando muda', async () => {
    const { f, service } = await scenario()
    await syncLiturgics(db(), NOW)
    expect(writes).toHaveLength(1)
    const sent = writes[0]!
    expect(sent.id).toBe(fixtureService('2026-11-08').id)
    expect(sent.body.published).toBe(false)
    const part = (key: string) => sent.body.parts.find((p) => p.key === key)?.people
    expect(part('slot:first_reading')).toEqual([{ name: 'Ana Lima', status: 'pending', pastor: false }])
    expect(part('slot:gospel')).toEqual([{ name: 'Pastor Paulo', status: 'pending', pastor: true }])
    expect(part('role:eucharist_presiding')).toEqual([{ name: 'Pastor Paulo', status: 'pending', pastor: true }])
    // Escala ainda em rascunho: nenhum aviso.
    expect(await notices('reading_notice')).toHaveLength(0)

    await syncLiturgics(db(), NOW)
    expect(writes).toHaveLength(1)

    await publishMonth(db(), f.coord.ctx, '2026-11', { notifyNow: false, justification: 'teste' })
    await syncLiturgics(db(), NOW)
    expect(writes).toHaveLength(2)
    expect(writes[1]!.body.published).toBe(true)
    const row = await db().query.services.findFirst({ where: eq(services.id, service.id) })
    expect(row!.liturgicsRosterTarget).toBe(fixtureService('2026-11-08').id)
  })

  it('publicada, na semana do culto: aviso de leitura com a passagem e de músicas para o louvor, uma vez cada', async () => {
    const { f } = await scenario()
    await db().update(duties).set({ receivesMusicNotice: true }).where(eq(duties.id, f.duties.louvor!))
    await publishMonth(db(), f.coord.ctx, '2026-11', { notifyNow: false, justification: 'teste' })
    await syncLiturgics(db(), NOW)
    const reading = await notices('reading_notice')
    const ana = reading.find((m) => m.personId === f.ana.id)!
    expect(ana.preview).toContain('a Primeira leitura')
    expect(ana.preview).toContain('Isaías 1.1-3')
    expect(reading.find((m) => m.personId === f.pastor.id)!.preview).toContain('o Evangelho')
    const music = await notices('music_notice')
    expect(music.map((m) => m.personId)).toEqual([f.carla.id])
    expect(music[0]!.preview).toContain('Cântico de exemplo A, Cântico de exemplo B')

    // A passagem mudou no Liturgics: sai outro aviso só para quem lê essa parte.
    const before = reading.length
    servicesFor = (d) => {
      const s = settled(d, { revision: '2' })
      s.items = s.items.map((i) => (i.key === 'slot:first_reading' ? { ...i, reference: 'Isaías 2.1-5' } : i))
      return [s]
    }
    await syncLiturgics(db(), NOW)
    const after = await notices('reading_notice')
    expect(after).toHaveLength(before + 1)
    expect(after.some((m) => m.preview.includes('Isaías 2.1-5'))).toBe(true)
  })

  it('não avisa antes de o culto estar pronto para a equipe, nem antes da semana, nem com música a escolher', async () => {
    const { f } = await scenario()
    await db().update(duties).set({ receivesMusicNotice: true }).where(eq(duties.id, f.duties.louvor!))
    await publishMonth(db(), f.coord.ctx, '2026-11', { notifyNow: false, justification: 'teste' })
    servicesFor = (d) => [settled(d, { readyForTeamAt: undefined })]
    await syncLiturgics(db(), NOW)
    expect(await notices('reading_notice')).toHaveLength(0)
    await syncLiturgics(db(), new Date('2026-10-25T12:00:00Z'))
    expect(await notices('reading_notice')).toHaveLength(0)

    servicesFor = (d) => {
      const s = settled(d, { revision: '3' })
      s.items = s.items.map((i) => (i.key === 'title:cantico de comunhao' ? { ...i, songTitle: undefined } : i))
      return [s]
    }
    await syncLiturgics(db(), NOW)
    expect(await notices('reading_notice')).not.toHaveLength(0)
    expect(await notices('music_notice')).toHaveLength(0)
  })

  it('fora das 8h às 21h não avisa; às 8h o aviso sai', async () => {
    const { f } = await scenario()
    await publishMonth(db(), f.coord.ctx, '2026-11', { notifyNow: false, justification: 'teste' })
    // 23h em São Paulo: a escala vai para o Liturgics, mas nenhum aviso.
    await syncLiturgics(db(), new Date('2026-11-05T02:00:00Z'))
    expect(writes).toHaveLength(1)
    expect(await notices('reading_notice')).toHaveLength(0)
    await syncLiturgics(db(), new Date('2026-11-05T10:59:00Z'))
    expect(await notices('reading_notice')).toHaveLength(0)
    await syncLiturgics(db(), new Date('2026-11-05T11:00:00Z'))
    expect(await notices('reading_notice')).not.toHaveLength(0)
    expect(inNoticeHours(new Date('2026-11-05T23:59:00Z'), 'America/Sao_Paulo')).toBe(true)
    expect(inNoticeHours(new Date('2026-11-06T00:00:00Z'), 'America/Sao_Paulo')).toBe(false)
  })

  it('trocar o culto do Liturgics tira a escala do antigo', async () => {
    const { f, service } = await scenario()
    servicesFor = (d) => [settled(d, { time: '09:30' }), settled(d, { id: `outro-${d}`, time: '18:00' })]
    await syncLiturgics(db(), NOW)
    const first = writes.at(-1)!.id
    await setServiceMatch(db(), f.coord.ctx, service.id, { liturgicsServiceId: `outro-2026-11-08` })
    await syncLiturgics(db(), NOW)
    expect(writes.at(-2)).toEqual({ id: first, body: { parts: [], published: false } })
    expect(writes.at(-1)!.id).toBe('outro-2026-11-08')
  })

  it('o artigo da parte', () => {
    expect(readingLabel('Primeira leitura')).toBe('a Primeira leitura')
    expect(readingLabel('Salmo')).toBe('o Salmo')
    expect(readingLabel('Evangelho')).toBe('o Evangelho')
  })
})

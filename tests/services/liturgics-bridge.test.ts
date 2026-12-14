import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { churches, duties, qualifications, slots } from '../../server/db/schema'
import type { LiturgicsService } from '../../server/integrations/liturgics'
import { decryptSecret } from '../../server/lib/crypto'
import {
  assignParts,
  clearLiturgicsCache,
  fitSlotsToParts,
  linkLiturgics,
  liturgicsKeyDates,
  liturgicsTesting,
  liturgyByService,
  matchService,
  serviceLiturgy,
  setServiceMatch,
  suggestPartKeys,
  unlinkLiturgics,
} from '../../server/services/liturgics-bridge'
import { assignPerson, publishMonth } from '../../server/services/schedule'
import { fixtureParts, fixtureResponse, fixtureService } from '../../scripts/liturgics-fixture'
import { makeChurch, makeService, slotOf, useDb } from '../helpers'

const KEY = `lgi_${'a'.repeat(43)}`
let calls: string[] = []
let servicesFor: (date: string) => LiturgicsService[] = (d) => [fixtureService(d)]

beforeEach(() => {
  calls = []
  servicesFor = (d) => [fixtureService(d)]
  clearLiturgicsCache()
  liturgicsTesting.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push(url.pathname + url.search)
    const auth = new Headers(init?.headers).get('authorization')
    const { status, body } = fixtureResponse(url.pathname, url.searchParams, auth, (d) => servicesFor(d))
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
})
afterEach(() => {
  liturgicsTesting.fetch = undefined
})

describe('ponte com o Liturgics: ligação', () => {
  const db = useDb()

  it('só a coordenação liga; confere o código no Liturgics e guarda cifrado com os 4 últimos', async () => {
    const f = await makeChurch(db(), 'porto')
    await expect(linkLiturgics(db(), f.ana.ctx, { key: KEY })).rejects.toMatchObject({ status: 403 })
    await expect(linkLiturgics(db(), f.coord.ctx, { key: `lgi_${'revogado'.padEnd(43, 'x')}` })).rejects.toMatchObject({ code: 'liturgics_key_invalid' })
    const res = await linkLiturgics(db(), f.coord.ctx, { key: KEY })
    expect(res.status).toMatchObject({ linked: true, hint: 'aaaa' })
    const church = await db().query.churches.findFirst({ where: eq(churches.id, f.church.id) })
    expect(church!.liturgicsKey).not.toContain(KEY)
    expect(decryptSecret(church!.liturgicsKey!)).toBe(KEY)
    await unlinkLiturgics(db(), f.coord.ctx)
    const after = await db().query.churches.findFirst({ where: eq(churches.id, f.church.id) })
    expect(after!.liturgicsKey).toBeNull()
  })

  it('ao ligar, sugere as partes das funções vazias e cria as funções dos pastores, habilitando só pastores', async () => {
    const f = await makeChurch(db(), 'porto')
    await db().update(duties).set({ partKeys: ['title:acolhida'] }).where(eq(duties.id, f.duties.abertura!))
    const res = await linkLiturgics(db(), f.coord.ctx, { key: KEY })
    const byName = Object.fromEntries((await db().select().from(duties).where(eq(duties.churchId, f.church.id))).map((d) => [d.name, d]))
    // O que a coordenação já escolheu fica.
    expect(byName.Abertura!.partKeys).toEqual(['title:acolhida'])
    expect(byName.Leitura!.partKeys).toEqual(['slot:first_reading', 'slot:psalm', 'slot:second_reading'])
    expect(byName['Sermão']!.partKeys).toEqual(['title:sermao', 'slot:gospel'])
    expect(byName.Louvor!.partKeys).toEqual(['title:cantico de entrada', 'title:cantico de comunhao'])
    expect(byName.Holyrics!.partKeys).toEqual([])
    expect(res.createdDuties.map((d) => d.name).sort()).toEqual(['Absolvição', 'Bênção e despedida', 'Eucaristia: preside', 'Eucaristia: serve'])
    expect(byName['Absolvição']!.partKeys).toEqual(['title:absolvicao'])
    expect(byName['Eucaristia: serve']!.partKeys).toEqual([])
    const q = await db().select().from(qualifications).where(and(eq(qualifications.churchId, f.church.id), eq(qualifications.dutyId, byName['Absolvição']!.id)))
    expect(q.map((x) => x.personId)).toEqual([f.pastor.id])
    // Ligar de novo não duplica.
    const again = await linkLiturgics(db(), f.coord.ctx, { key: KEY })
    expect(again.createdDuties).toEqual([])
  })

  it('regras de partes da Porto: Kyrie com a confissão, coletas com a abertura, evangelho com quem prega', () => {
    const parts = fixtureParts()
    expect(suggestPartKeys({ name: 'Confissão', kind: 'general' }, parts)).toEqual(['title:confissao', 'title:kyrie'])
    expect(suggestPartKeys({ name: 'LITURGIA - Abertura', kind: 'general' }, parts)).toEqual(['title:acolhida', 'title:coleta pela pureza', 'title:coleta do dia'])
    expect(suggestPartKeys({ name: 'Bênção / Envio', kind: 'presiding' }, parts)).toEqual(['title:bencao e despedida'])
    expect(suggestPartKeys({ name: 'Eucaristia', kind: 'presiding' }, parts)).toEqual(['title:oracao eucaristica'])
    expect(suggestPartKeys({ name: 'Café da manhã', kind: 'general' }, parts)).toEqual([])
  })
})

describe('ponte com o Liturgics: culto ↔ culto', () => {
  it('escolhido à mão, senão mesma data e hora, senão o único do dia; dois no dia sem hora igual: pergunta', () => {
    const svc = { id: 'g', localDate: '2027-01-10', startsAt: new Date('2027-01-10T13:00:00Z'), liturgicsServiceId: null }
    const tz = 'America/Sao_Paulo'
    const a = fixtureService('2027-01-10', { id: 'a', time: '10:00' })
    const b = fixtureService('2027-01-10', { id: 'b', time: '18:00' })
    expect(matchService(svc, tz, [])).toEqual({ status: 'not_prepared' })
    expect(matchService(svc, tz, [b])).toEqual({ status: 'matched', id: 'b', manual: false })
    expect(matchService(svc, tz, [a, b])).toEqual({ status: 'matched', id: 'a', manual: false })
    expect(matchService({ ...svc, startsAt: new Date('2027-01-10T15:00:00Z') }, tz, [a, b]).status).toBe('ambiguous')
    expect(matchService({ ...svc, liturgicsServiceId: 'x' }, tz, [a, b])).toEqual({ status: 'matched', id: 'x', manual: true })
  })

  it('uma pessoa na função faz todas as partes; mais pessoas dividem em ordem; parte sem gente é falta', () => {
    const items = fixtureService('2027-01-10', { readings: 4 }).items
    const person = (n: string) => ({ personId: n, name: n, dutyId: 'd', dutyName: 'Leitura', status: 'pending', pastor: false })
    const leitura = { dutyId: 'd', dutyName: 'Leitura', partKeys: ['slot:first_reading', 'slot:psalm', 'slot:second_reading'], slotIds: ['s'], required: 2, musicNotice: false, people: [person('Ana'), person('Bruno')] }
    const { byKey, gaps } = assignParts(items, [leitura])
    expect(byKey.get('slot:first_reading')!.map((p) => p.name)).toEqual(['Ana'])
    expect(byKey.get('slot:psalm')!.map((p) => p.name)).toEqual(['Bruno'])
    expect(byKey.get('slot:second_reading')).toBeUndefined()
    expect(gaps).toEqual([{ dutyId: 'd', dutyName: 'Leitura', slotId: 's', required: 2, needed: 3, missingKeys: ['slot:second_reading'] }])
    const one = assignParts(items, [{ ...leitura, people: [person('Ana')] }])
    expect(one.byKey.get('slot:second_reading')!.map((p) => p.name)).toEqual(['Ana'])
    expect(one.gaps).toEqual([])
  })
})

describe('ponte com o Liturgics: o culto com as pessoas', () => {
  const db = useDb()

  async function scenario() {
    const f = await makeChurch(db(), 'porto')
    await linkLiturgics(db(), f.coord.ctx, { key: KEY })
    // Os contextos dos testes guardam a igreja de antes da ligação.
    Object.assign(f.church, await db().query.churches.findFirst({ where: eq(churches.id, f.church.id) }))
    const service = await makeService(db(), f, '2026-11-08')
    const svcSlots = await db().select().from(slots).where(eq(slots.serviceId, service.id))
    await assignPerson(db(), f.coord.ctx, slotOf(svcSlots, f.duties.leitura!), { personId: f.ana.id, notifyNow: false })
    await assignPerson(db(), f.coord.ctx, slotOf(svcSlots, f.duties.leitura!), { personId: f.bruno.id, notifyNow: false })
    await assignPerson(db(), f.coord.ctx, slotOf(svcSlots, f.duties.sermao!), { personId: f.pastor.id, notifyNow: false })
    return { f, service, svcSlots }
  }

  it('sem ligação: avisa; ligado: textos, quem faz cada parte, as partes da pessoa e "Sobre este domingo"', async () => {
    const f0 = await makeChurch(db(), 'outra')
    const s0 = await makeService(db(), f0, '2026-11-08')
    expect((await serviceLiturgy(db(), f0.ana.ctx, s0.id)).status).toBe('not_linked')

    const { f, service } = await scenario()
    await publishMonth(db(), f.coord.ctx, '2026-11', { notifyNow: false, justification: 'teste' })
    const view = await serviceLiturgy(db(), f.ana.ctx, service.id)
    if (view.status !== 'ready') throw new Error(view.status)
    expect(view.explanation?.title).toBe('Domingo de exemplo')
    expect(view.liturgics.color).toBe('verde')
    const mine = view.items.filter((i) => view.myItemIds.includes(i.id)).map((i) => i.key)
    expect(mine).toEqual(['slot:first_reading'])
    const psalm = view.items.find((i) => i.key === 'slot:psalm')!
    expect(psalm.people).toEqual([{ name: 'Bruno Reis', duty: 'Leitura', status: 'pending', me: false }])
    const gospel = view.items.find((i) => i.key === 'slot:gospel')!
    expect(gospel.people[0]!.name).toBe('Pastor Paulo')
    expect(view.items.find((i) => i.key === 'slot:first_reading')!.paragraphs.length).toBeGreaterThan(0)
    expect(view.gaps).toEqual([])
    // A coordenação vê as faltas (abertura sem ninguém).
    const coordView = await serviceLiturgy(db(), f.coord.ctx, service.id)
    if (coordView.status !== 'ready') throw new Error(coordView.status)
    expect(coordView.gaps.map((g) => g.dutyName)).toContain('Abertura')
  })

  it('antes de publicar, a pessoa só vê o próprio nome', async () => {
    const { f, service } = await scenario()
    const view = await serviceLiturgy(db(), f.ana.ctx, service.id)
    if (view.status !== 'ready') throw new Error(view.status)
    expect(view.items.find((i) => i.key === 'slot:psalm')!.people).toEqual([])
    expect(view.items.find((i) => i.key === 'slot:first_reading')!.people.map((p) => p.me)).toEqual([true])
  })

  it('culto com 4 leituras e 2 leitores: falta um; "ajustar vagas" deixa uma vaga por leitura', async () => {
    servicesFor = (d) => [fixtureService(d, { readings: 4 })]
    const { f, service, svcSlots } = await scenario()
    const view = await serviceLiturgy(db(), f.coord.ctx, service.id)
    if (view.status !== 'ready') throw new Error(view.status)
    expect(view.gaps.find((g) => g.dutyName === 'Leitura')).toMatchObject({ required: 2, needed: 3 })
    await expect(fitSlotsToParts(db(), f.ana.ctx, service.id)).rejects.toMatchObject({ status: 403 })
    const res = await fitSlotsToParts(db(), f.coord.ctx, service.id)
    expect(res.changed).toEqual([{ slotId: slotOf(svcSlots, f.duties.leitura!), dutyName: 'Leitura', requiredCount: 3 }])
  })

  it('sem culto no Liturgics: "ainda não preparado"; escolher à mão um culto inexistente também', async () => {
    servicesFor = () => []
    const { f, service } = await scenario()
    expect((await serviceLiturgy(db(), f.ana.ctx, service.id)).status).toBe('not_prepared')
    await expect(setServiceMatch(db(), f.ana.ctx, service.id, { liturgicsServiceId: 'x' })).rejects.toMatchObject({ status: 403 })
    await setServiceMatch(db(), f.coord.ctx, service.id, { liturgicsServiceId: 'svc-2026-11-07' })
    expect((await serviceLiturgy(db(), f.ana.ctx, service.id)).status).toBe('not_prepared')
  })

  it('código desligado no Liturgics: erro claro', async () => {
    const { f, service } = await scenario()
    liturgicsTesting.fetch = (async () => new Response('{}', { status: 401 })) as typeof fetch
    await expect(serviceLiturgy(db(), f.ana.ctx, service.id)).rejects.toMatchObject({ code: 'liturgics_unlinked' })
  })

  it('cor dos cultos numa consulta só, com cache; datas-chave do ano', async () => {
    const { f, service } = await scenario()
    const church = (await db().query.churches.findFirst({ where: eq(churches.id, f.church.id) }))!
    const rows = [{ id: service.id, localDate: service.localDate, startsAt: service.startsAt, liturgicsServiceId: null }]
    const first = await liturgyByService(church, rows)
    await liturgyByService(church, rows)
    expect(first.get(service.id)).toEqual({ color: 'verde', season: null, sundayName: 'Domingo de exemplo do Tempo Comum' })
    expect(calls.filter((c) => c.startsWith('/v1/integration/services?')).length).toBe(1)
    const kd = await liturgicsKeyDates({ ...f.ana.ctx, church }, 2027)
    expect(kd!.data[0]).toMatchObject({ key: 'ash_wednesday', date: '2027-02-10' })
  })
})

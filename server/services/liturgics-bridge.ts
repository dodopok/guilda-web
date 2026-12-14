import { and, asc, eq, gte, ne } from 'drizzle-orm'
import { z } from 'zod'
import { getConfig } from '../config'
import type { Db } from '../db/client'
import { assignments, churches, duties, ministries, people, qualifications, scheduleMonths, services, slots } from '../db/schema'
import {
  LITURGICS_KEY_PATTERN,
  LiturgicsClient,
  LiturgicsError,
  type LiturgicsExplanation,
  type LiturgicsItem,
  type LiturgicsPart,
  type LiturgicsSummary,
} from '../integrations/liturgics'
import { decryptSecret, encryptSecret } from '../lib/crypto'
import { AppError, badRequest, notFound } from '../lib/errors'
import { nameKey } from '../lib/text'
import { localParts } from '../lib/time'
import { audit } from './audit'
import { type ChurchContext, type ChurchRow, isCoordinator, requireCoordinator } from './context'

// Ponte com o Liturgics. A Guilda guarda QUEM serve; o Liturgics guarda O QUE se diz. Cada
// função da escala diz quais partes do culto faz (`duties.part_keys`), e a pessoa escalada
// vê o texto exato da sua parte, tirado do culto que a liturgia preparou no Liturgics.

// Os testes trocam o fetch para não sair da máquina.
export const liturgicsTesting: { fetch?: typeof fetch } = {}

export function liturgicsClient(church: Pick<ChurchRow, 'liturgicsKey'>): LiturgicsClient | null {
  if (!church.liturgicsKey) return null
  const cfg = getConfig().liturgics
  return new LiturgicsClient({ url: cfg.url, key: decryptSecret(church.liturgicsKey), timeoutMs: cfg.timeoutMs, fetchImpl: liturgicsTesting.fetch })
}

function clientWithKey(key: string) {
  const cfg = getConfig().liturgics
  return new LiturgicsClient({ url: cfg.url, key, timeoutMs: cfg.timeoutMs, fetchImpl: liturgicsTesting.fetch })
}

// Falha do Liturgics vira um erro que a tela sabe explicar.
export function liturgicsFailure(err: unknown): AppError {
  if (err instanceof LiturgicsError) {
    if (err.kind === 'unauthorized') return new AppError(409, 'liturgics_unlinked', 'O código do Liturgics foi desligado. Peça um novo ao dono da paróquia no Liturgics e cole em Configurações.')
    if (err.kind === 'not_found') return notFound('Culto')
    return new AppError(502, 'liturgics_unavailable', err.message)
  }
  throw err
}

// ---------------------------------------------------------------------------
// Ligação
// ---------------------------------------------------------------------------

export const liturgicsLinkSchema = z.object({
  key: z.string().trim().regex(LITURGICS_KEY_PATTERN, 'Cole o código inteiro, que começa com lgi_.'),
})

export function linkStatus(church: ChurchRow) {
  return { linked: Boolean(church.liturgicsKey), hint: church.liturgicsKeyHint ?? null, linkedAt: church.liturgicsLinkedAt ?? null }
}

export async function linkLiturgics(db: Db, ctx: ChurchContext, input: z.infer<typeof liturgicsLinkSchema>) {
  requireCoordinator(ctx)
  let parts: LiturgicsPart[]
  try {
    parts = await clientWithKey(input.key).parts()
  } catch (err) {
    if (err instanceof LiturgicsError && err.kind === 'unauthorized') {
      throw badRequest('liturgics_key_invalid', 'O Liturgics não aceitou este código. Confira se copiou inteiro ou crie outro no Liturgics.')
    }
    throw liturgicsFailure(err)
  }
  const now = new Date()
  const result = await db.transaction(async (tx) => {
    const [church] = await tx.update(churches).set({ liturgicsKey: encryptSecret(input.key), liturgicsKeyHint: input.key.slice(-4), liturgicsLinkedAt: now })
      .where(eq(churches.id, ctx.church.id)).returning()
    await audit(tx as unknown as Db, { churchId: ctx.church.id, actorAccountId: ctx.accountId, action: 'liturgics.linked', entityType: 'church', entityId: ctx.church.id })
    const created = await ensurePastorDuties(tx as unknown as Db, ctx.church.id)
    const mapped = await autoMapDuties(tx as unknown as Db, ctx.church.id, parts)
    return { church: church!, created, mapped }
  })
  return { status: linkStatus(result.church), parts, createdDuties: result.created, mappedDuties: result.mapped }
}

export async function unlinkLiturgics(db: Db, ctx: ChurchContext) {
  requireCoordinator(ctx)
  const [church] = await db.update(churches).set({ liturgicsKey: null, liturgicsKeyHint: null, liturgicsLinkedAt: null })
    .where(eq(churches.id, ctx.church.id)).returning()
  await audit(db, { churchId: ctx.church.id, actorAccountId: ctx.accountId, action: 'liturgics.unlinked', entityType: 'church', entityId: ctx.church.id })
  return { status: linkStatus(church!) }
}

// Partes que a paróquia usa no Liturgics, para a coordenação dizer o que cada função faz.
export async function liturgicsParts(ctx: ChurchContext) {
  requireCoordinator(ctx)
  const client = liturgicsClient(ctx.church)
  if (!client) return { linked: false, parts: [] as LiturgicsPart[] }
  try {
    return { linked: true, parts: await client.parts() }
  } catch (err) {
    throw liturgicsFailure(err)
  }
}

// Datas-chave do ano (Quarta de Cinzas, Semana Santa…), para sugerir cultos extras.
export async function liturgicsKeyDates(ctx: ChurchContext, year: number) {
  const client = liturgicsClient(ctx.church)
  if (!client) return null
  try {
    return await client.keyDates(year)
  } catch (err) {
    throw liturgicsFailure(err)
  }
}

// ---------------------------------------------------------------------------
// Funções ↔ partes
// ---------------------------------------------------------------------------

export const fold = (s: string) => nameKey(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const titleOf = (key: string) => (key.startsWith('title:') ? key.slice(6) : '')

// Que partes uma função faz, pelo nome dela. Regras da Porto: o Kyrie vai com a confissão,
// a coleta pela pureza e a do dia com a abertura, o evangelho com quem prega, as músicas com
// o louvor; quem serve a eucaristia não tem fala própria.
export function suggestPartKeys(duty: { name: string, kind: string }, parts: LiturgicsPart[]): string[] {
  const d = fold(duty.name)
  const has = (re: RegExp) => re.test(d)
  const byTitle = (re: RegExp) => parts.filter((p) => re.test(titleOf(p.key))).map((p) => p.key)
  const slotKeys = (...names: string[]) => names.map((n) => `slot:${n}`).filter((k) => parts.some((p) => p.key === k))
  let keys: string[] = []
  if (has(/eucarist/) && has(/serv/)) keys = []
  else if (has(/eucarist|presid/)) keys = byTitle(/eucarist|consagr/)
  else if (has(/absolv/)) keys = byTitle(/absolv/)
  else if (has(/abert|aclama|acolhi/)) keys = byTitle(/aclama|acolhi|abertura|saudacao inicial|coleta pela pureza|coleta do dia|^coleta$/)
  else if (has(/confiss/)) keys = byTitle(/confiss|kyrie|tende piedade/).filter((k) => !/absolv/.test(titleOf(k)))
  else if (has(/leitur|leitor/) || duty.kind === 'reading') keys = slotKeys('first_reading', 'psalm', 'second_reading')
  else if (has(/serm|prega/) || duty.kind === 'sermon') keys = [...byTitle(/serm|prega/), ...slotKeys('gospel')]
  else if (has(/credo/)) keys = byTitle(/credo/)
  else if (has(/aviso/)) keys = byTitle(/aviso/)
  else if (has(/ofert/)) keys = byTitle(/ofert/)
  else if (has(/benc|despedid|envio/)) keys = byTitle(/benc|despedid|envio/)
  else if (has(/louvor|music|cant/) || duty.kind === 'music') keys = parts.filter((p) => p.kind === 'song').map((p) => p.key)
  return [...new Set(keys)]
}

// Preenche as partes das funções que ainda não têm nenhuma. Nunca mexe no que a coordenação já
// escolheu.
export async function autoMapDuties(db: Db, churchId: string, parts: LiturgicsPart[]) {
  const rows = await db.select().from(duties).where(and(eq(duties.churchId, churchId), eq(duties.active, true)))
  const mapped: { dutyId: string, name: string, partKeys: string[] }[] = []
  for (const duty of rows) {
    if (duty.partKeys.length) continue
    const keys = suggestPartKeys(duty, parts)
    if (!keys.length) continue
    await db.update(duties).set({ partKeys: keys }).where(and(eq(duties.churchId, churchId), eq(duties.id, duty.id)))
    mapped.push({ dutyId: duty.id, name: duty.name, partKeys: keys })
  }
  return mapped
}

// Funções que só os pastores fazem e que a escala da Porto não tinha: revezam entre os
// pastores a cada domingo. Habilita quem tem papel de pastor.
const PASTOR_DUTIES = [
  { name: 'Absolvição', match: (d: string) => /absolv/.test(d), instructions: 'Pronuncia a absolvição depois da confissão.' },
  { name: 'Eucaristia: preside', match: (d: string) => /eucarist/.test(d) && !/serv/.test(d), instructions: 'Preside a eucaristia.' },
  { name: 'Eucaristia: serve', match: (d: string) => /eucarist/.test(d) && /serv/.test(d), instructions: 'Serve a eucaristia ao lado de quem preside.' },
  { name: 'Bênção e despedida', match: (d: string) => /benc|despedid|envio/.test(d), instructions: 'Dá a bênção e a despedida. Ministro leigo usa outra bênção.' },
]

export async function ensurePastorDuties(db: Db, churchId: string) {
  const existing = await db.select({ name: duties.name }).from(duties).where(eq(duties.churchId, churchId))
  const missing = PASTOR_DUTIES.filter((p) => !existing.some((e) => p.match(fold(e.name))))
  if (!missing.length) return []
  let ministry = (await db.select().from(ministries).where(eq(ministries.churchId, churchId))).find((m) => fold(m.name) === 'liturgia')
  if (!ministry) [ministry] = await db.insert(ministries).values({ churchId, name: 'Liturgia' }).returning()
  const pastors = await db.select({ id: people.id, roles: people.roles }).from(people).where(and(eq(people.churchId, churchId), eq(people.status, 'active')))
  const created: { dutyId: string, name: string }[] = []
  for (const p of missing) {
    const [duty] = await db.insert(duties).values({
      churchId, ministryId: ministry!.id, name: p.name, instructions: p.instructions, kind: 'presiding', arrivalMinutesBefore: 30, includeByDefault: true, coordinationOnly: true, position: 90,
    }).returning()
    const pastorIds = pastors.filter((x) => x.roles.includes('pastor')).map((x) => x.id)
    if (pastorIds.length) {
      await db.insert(qualifications).values(pastorIds.map((personId) => ({ churchId, personId, dutyId: duty!.id }))).onConflictDoNothing()
    }
    created.push({ dutyId: duty!.id, name: duty!.name })
  }
  return created
}

// ---------------------------------------------------------------------------
// Culto da Guilda ↔ culto do Liturgics
// ---------------------------------------------------------------------------

interface GuildaService { id: string, localDate: string, startsAt: Date, liturgicsServiceId: string | null }

export type ServiceMatch
  = | { status: 'matched', id: string, manual: boolean }
    | { status: 'not_prepared' }
    | { status: 'ambiguous', candidates: LiturgicsSummary[] }

// Escolhido à mão; senão o do mesmo dia e mesma hora; senão o único do dia.
export function matchService(service: GuildaService, timezone: string, candidates: LiturgicsSummary[]): ServiceMatch {
  if (service.liturgicsServiceId) return { status: 'matched', id: service.liturgicsServiceId, manual: true }
  const sameDay = candidates.filter((c) => c.date === service.localDate)
  if (!sameDay.length) return { status: 'not_prepared' }
  const time = localParts(service.startsAt, timezone).time
  const sameTime = sameDay.filter((c) => c.time === time)
  if (sameTime.length === 1) return { status: 'matched', id: sameTime[0]!.id, manual: false }
  if (sameDay.length === 1) return { status: 'matched', id: sameDay[0]!.id, manual: false }
  return { status: 'ambiguous', candidates: sameTime.length ? sameTime : sameDay }
}

export const liturgicsMatchSchema = z.object({ liturgicsServiceId: z.string().trim().min(1).max(200).nullable() })

export async function setServiceMatch(db: Db, ctx: ChurchContext, serviceId: string, input: z.infer<typeof liturgicsMatchSchema>) {
  requireCoordinator(ctx)
  const [row] = await db.update(services).set({ liturgicsServiceId: input.liturgicsServiceId })
    .where(and(eq(services.churchId, ctx.church.id), eq(services.id, serviceId))).returning()
  if (!row) throw notFound('Culto')
  return { liturgicsServiceId: row.liturgicsServiceId }
}

// Cor do Liturgics (`comum` é o verde do tempo comum) no vocabulário da Guilda.
export function colorOf(season?: string | null) {
  if (!season) return null
  return season === 'comum' ? 'verde' : season
}

// Cor e nome do dia dos cultos de uma lista, numa só consulta ao Liturgics (2 minutos de cache
// por igreja e período). Sem ligação ou com o Liturgics fora do ar, volta vazio: é enfeite.
const summaryCache = new Map<string, { at: number, data: LiturgicsSummary[] }>()

export async function liturgyByService(church: ChurchRow, rows: GuildaService[]) {
  const out = new Map<string, { color: string | null, season: string | null, sundayName: string | null }>()
  const client = liturgicsClient(church)
  if (!client || !rows.length) return out
  const dates = rows.map((r) => r.localDate).sort()
  const from = dates[0]!
  const to = dates[dates.length - 1]!
  const cacheKey = `${church.id}|${church.liturgicsKeyHint}|${from}|${to}`
  let data = summaryCache.get(cacheKey)?.at && Date.now() - summaryCache.get(cacheKey)!.at < 120_000 ? summaryCache.get(cacheKey)!.data : null
  if (!data) {
    try {
      data = await client.services(from, to)
    } catch {
      return out
    }
    if (summaryCache.size > 500) summaryCache.clear()
    summaryCache.set(cacheKey, { at: Date.now(), data })
  }
  for (const r of rows) {
    const m = matchService(r, church.timezone, data)
    const s = m.status === 'matched' ? data.find((c) => c.id === m.id) : undefined
    if (s) out.set(r.id, { color: colorOf(s.season), season: null, sundayName: s.day || null })
  }
  return out
}

export function clearLiturgicsCache() {
  summaryCache.clear()
}

// ---------------------------------------------------------------------------
// O culto com as pessoas de cada parte
// ---------------------------------------------------------------------------

export interface RosterPerson { personId: string, name: string, dutyId: string, dutyName: string, status: string, pastor: boolean }
export interface RosterDuty { dutyId: string, dutyName: string, partKeys: string[], slotIds: string[], required: number, musicNotice: boolean, people: RosterPerson[] }

export async function rosterOf(db: Db, churchId: string, serviceId: string) {
  const rows = await db.select({
    slotId: slots.id, required: slots.requiredCount, position: slots.position,
    dutyId: duties.id, dutyName: duties.name, partKeys: duties.partKeys, musicNotice: duties.receivesMusicNotice,
    personId: assignments.personId, status: assignments.status, assignedAt: assignments.createdAt, name: people.displayName, roles: people.roles,
  }).from(slots)
    .innerJoin(duties, and(eq(duties.churchId, slots.churchId), eq(duties.id, slots.dutyId)))
    .leftJoin(assignments, and(eq(assignments.churchId, slots.churchId), eq(assignments.slotId, slots.id), ne(assignments.status, 'declined')))
    .leftJoin(people, and(eq(people.churchId, assignments.churchId), eq(people.id, assignments.personId)))
    .where(and(eq(slots.churchId, churchId), eq(slots.serviceId, serviceId)))
    .orderBy(asc(slots.position), asc(slots.createdAt), asc(assignments.createdAt))
  const byDuty = new Map<string, RosterDuty>()
  for (const r of rows) {
    let d = byDuty.get(r.dutyId)
    if (!d) {
      d = { dutyId: r.dutyId, dutyName: r.dutyName, partKeys: r.partKeys, slotIds: [], required: 0, musicNotice: r.musicNotice, people: [] }
      byDuty.set(r.dutyId, d)
    }
    if (!d.slotIds.includes(r.slotId)) {
      d.slotIds.push(r.slotId)
      d.required += r.required
    }
    if (r.personId && r.name) d.people.push({ personId: r.personId, name: r.name, dutyId: r.dutyId, dutyName: r.dutyName, status: r.status ?? 'pending', pastor: (r.roles ?? []).includes('pastor') })
  }
  return [...byDuty.values()]
}

// Quem faz cada parte. Uma pessoa na função: faz todas as partes dela. Mais de uma: a 1ª parte
// presente no culto vai para a 1ª pessoa escalada, a 2ª para a 2ª… Parte sem pessoa é falta.
export function assignParts(items: Pick<LiturgicsItem, 'key'>[], roster: RosterDuty[]) {
  const presentKeys = [...new Set(items.map((i) => i.key))]
  const byKey = new Map<string, RosterPerson[]>()
  const gaps: { dutyId: string, dutyName: string, slotId: string | null, required: number, needed: number, missingKeys: string[] }[] = []
  for (const duty of roster) {
    const keys = presentKeys.filter((k) => duty.partKeys.includes(k))
    if (!keys.length) continue
    if (duty.people.length <= 1) {
      for (const k of keys) byKey.set(k, [...(byKey.get(k) ?? []), ...duty.people])
      if (!duty.people.length) gaps.push({ dutyId: duty.dutyId, dutyName: duty.dutyName, slotId: duty.slotIds[0] ?? null, required: duty.required, needed: 1, missingKeys: keys })
      continue
    }
    keys.forEach((k, i) => {
      const p = duty.people[i]
      if (p) byKey.set(k, [...(byKey.get(k) ?? []), p])
    })
    if (keys.length > duty.people.length) {
      gaps.push({ dutyId: duty.dutyId, dutyName: duty.dutyName, slotId: duty.slotIds[0] ?? null, required: duty.required, needed: keys.length, missingKeys: keys.slice(duty.people.length) })
    }
  }
  return { byKey, gaps }
}

async function findService(db: Db, ctx: ChurchContext, serviceId: string) {
  const service = await db.query.services.findFirst({ where: and(eq(services.churchId, ctx.church.id), eq(services.id, serviceId)) })
  if (!service) throw notFound('Culto')
  return service
}

export async function serviceLiturgy(db: Db, ctx: ChurchContext, serviceId: string) {
  const service = await findService(db, ctx, serviceId)
  const base = { service: { id: service.id, title: service.title, startsAt: service.startsAt, localDate: service.localDate, status: service.status } }
  const client = liturgicsClient(ctx.church)
  if (!client) return { ...base, status: 'not_linked' as const }
  let match: ServiceMatch
  let explanation: LiturgicsExplanation | null
  try {
    const [candidates, expl] = await Promise.all([
      service.liturgicsServiceId ? Promise.resolve([] as LiturgicsSummary[]) : client.services(service.localDate, service.localDate),
      client.explanation(service.localDate).catch(() => null),
    ])
    explanation = expl
    match = matchService(service, ctx.church.timezone, candidates)
  } catch (err) {
    throw liturgicsFailure(err)
  }
  if (match.status === 'not_prepared') return { ...base, status: 'not_prepared' as const, explanation }
  if (match.status === 'ambiguous') {
    return { ...base, status: 'ambiguous' as const, explanation, candidates: isCoordinator(ctx) ? match.candidates : [] }
  }
  let full
  try {
    full = await client.service(match.id)
  } catch (err) {
    if (err instanceof LiturgicsError && err.kind === 'not_found') return { ...base, status: 'not_prepared' as const, explanation }
    throw liturgicsFailure(err)
  }
  const roster = await rosterOf(db, ctx.church.id, service.id)
  const { byKey, gaps } = assignParts(full.items, roster)
  // Nomes só depois de a escala do mês ser publicada (a coordenação vê sempre).
  const month = await db.query.scheduleMonths.findFirst({ where: and(eq(scheduleMonths.churchId, ctx.church.id), eq(scheduleMonths.month, service.month)) })
  const showNames = isCoordinator(ctx) || month?.status === 'published'
  const items = full.items.map((item) => {
    const who = showNames ? (byKey.get(item.key) ?? []) : (byKey.get(item.key) ?? []).filter((p) => p.personId === ctx.personId)
    return {
      ...item,
      people: who.map((p) => ({ name: p.name, duty: p.dutyName, status: p.status, me: p.personId === ctx.personId })),
    }
  })
  const myItemIds = items.filter((i) => i.people.some((p) => p.me)).map((i) => i.id)
  const myDuties = roster.filter((d) => d.people.some((p) => p.personId === ctx.personId)).map((d) => d.dutyName)
  return {
    ...base,
    status: 'ready' as const,
    manualMatch: match.manual,
    liturgics: { id: full.id, title: full.title, day: full.day, color: colorOf(full.season), date: full.date, time: full.time ?? null, revision: full.revision, updatedAt: full.updatedAt },
    explanation,
    items,
    myItemIds,
    myDuties,
    gaps: isCoordinator(ctx) ? gaps : [],
  }
}

// "Uma vaga por leitura": deixa as vagas da função do tamanho das partes que o culto tem.
export async function fitSlotsToParts(db: Db, ctx: ChurchContext, serviceId: string) {
  requireCoordinator(ctx)
  const result = await serviceLiturgy(db, ctx, serviceId)
  if (result.status !== 'ready') throw badRequest('liturgics_not_ready', 'O culto ainda não está preparado no Liturgics.')
  const changed: { slotId: string, dutyName: string, requiredCount: number }[] = []
  for (const gap of result.gaps) {
    if (!gap.slotId || gap.needed <= gap.required) continue
    const slot = await db.query.slots.findFirst({ where: and(eq(slots.churchId, ctx.church.id), eq(slots.id, gap.slotId)) })
    if (!slot) continue
    const requiredCount = Math.min(50, slot.requiredCount + (gap.needed - gap.required))
    await db.update(slots).set({ requiredCount }).where(and(eq(slots.churchId, ctx.church.id), eq(slots.id, slot.id)))
    changed.push({ slotId: slot.id, dutyName: gap.dutyName, requiredCount })
  }
  if (changed.length) await audit(db, { churchId: ctx.church.id, actorAccountId: ctx.accountId, action: 'liturgics.slots_fitted', entityType: 'service', entityId: serviceId, data: { changed } })
  return { changed }
}

// Próximo culto (a partir de 3 horas atrás) para a página "Liturgia".
export async function nextServiceId(db: Db, ctx: ChurchContext, now = new Date()) {
  const upcoming = await db.query.services.findFirst({
    where: and(eq(services.churchId, ctx.church.id), eq(services.status, 'scheduled'), gte(services.startsAt, new Date(now.getTime() - 3 * 3600_000))),
    orderBy: asc(services.startsAt),
  })
  return upcoming?.id ?? null
}

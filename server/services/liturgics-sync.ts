import { and, asc, eq, gte, isNotNull, lt } from 'drizzle-orm'
import { getConfig } from '../config'
import type { Db } from '../db/client'
import { churches, scheduleMonths, services } from '../db/schema'
import {
  type LiturgicsClient,
  type LiturgicsItem,
  type LiturgicsRoster,
  type LiturgicsService,
  type LiturgicsSummary,
  ROSTER_ROLE_KEYS,
} from '../integrations/liturgics'
import { sha256 } from '../lib/crypto'
import { firstName } from '../lib/text'
import { formatServiceDate, localParts } from '../lib/time'
import type { ChurchRow } from './context'
import { assignParts, fold, liturgicsClient, matchService, type RosterDuty, type RosterPerson, rosterOf } from './liturgics-bridge'
import { enqueueMessage } from './messaging/outbox'

// A Guilda manda ao Liturgics quem faz cada parte (a escala vai para o Preparar e para o
// documento da equipe do PC da igreja) e, a partir do culto preparado lá, avisa pelo WhatsApp
// quem lê (com a passagem) e quem toca (com as músicas). Roda no ciclo do trabalhador: o que
// mudou de um lado ou do outro chega em segundos, e uma falha tenta de novo no ciclo seguinte.

// Cultos dos próximos dias que entram (a escala sai assim que o mês existe).
export const ROSTER_DAYS_AHEAD = 42
// Os avisos de leitura e de músicas saem na semana do culto…
export const NOTICE_DAYS_AHEAD = 7
// …e só quando o culto ficou um tempo sem mexer no Liturgics (a liturgia termina de preparar
// antes; não manda um aviso a cada música escolhida).
export const NOTICE_SETTLE_MINUTES = 30
// …e só entre 8h e 21h no fuso da igreja; o que ficar pronto fora disso sai às 8h.
export const NOTICE_HOURS = { from: 8, to: 21 } as const

export function inNoticeHours(now: Date, timeZone: string) {
  const hour = Number(localParts(now, timeZone).time.slice(0, 2))
  return hour >= NOTICE_HOURS.from && hour < NOTICE_HOURS.to
}

const READING_SLOTS = new Set(['first_reading', 'psalm', 'second_reading', 'gospel'])

export function isReadingItem(item: Pick<LiturgicsItem, 'kind' | 'slot'>) {
  return item.kind === 'reading' || item.kind === 'psalm' || READING_SLOTS.has(item.slot ?? '')
}

const toPerson = (p: RosterPerson) => ({ name: p.name, status: p.status === 'confirmed' ? 'confirmed' as const : 'pending' as const, pastor: p.pastor })

// Quem preside e quem serve a Eucaristia vêm das funções de mesmo nome (não têm parte própria
// no Liturgics: lá aparecem em cima da Oração Eucarística).
function eucharistRole(duty: Pick<RosterDuty, 'dutyName'>): keyof typeof ROSTER_ROLE_KEYS | null {
  const name = fold(duty.dutyName)
  if (!/eucarist/.test(name)) return null
  return /serv/.test(name) ? 'eucharistServing' : 'eucharistPresiding'
}

// A escala de um culto no formato do Liturgics: só as partes que o culto tem, cada uma com as
// pessoas na ordem da Guilda, mais as chaves fixas da Eucaristia.
export function buildRoster(items: Pick<LiturgicsItem, 'key'>[], roster: RosterDuty[], published: boolean): LiturgicsRoster {
  const { byKey } = assignParts(items, roster)
  const parts: LiturgicsRoster['parts'] = []
  for (const [key, people] of byKey) {
    const unique = [...new Map(people.map((p) => [p.personId, p])).values()]
    if (unique.length) parts.push({ key, people: unique.map(toPerson) })
  }
  for (const duty of roster) {
    const role = eucharistRole(duty)
    if (!role || !duty.people.length) continue
    const key = ROSTER_ROLE_KEYS[role]
    const existing = parts.find((p) => p.key === key)
    const people = duty.people.map(toPerson)
    if (existing) existing.people.push(...people)
    else parts.push({ key, people })
  }
  return { parts, published }
}

function appLink(church: ChurchRow, path: string) {
  return `${getConfig().appBaseUrl}/i/${church.slug}${path}`
}

// "a Primeira Leitura", "o Salmo", "o Evangelho".
export function readingLabel(title: string) {
  const t = title.trim()
  return `${/^(salmo|evangelho)/i.test(t) ? 'o' : 'a'} ${t}`
}

interface NoticeContext {
  church: ChurchRow
  service: { id: string, startsAt: Date }
  full: LiturgicsService
  roster: RosterDuty[]
}

// Um aviso por pessoa, parte e passagem: a passagem mudou, sai outro.
async function readingNotices(db: Db, { church, service, full, roster }: NoticeContext) {
  const { byKey } = assignParts(full.items, roster)
  let queued = 0
  for (const item of full.items) {
    if (!isReadingItem(item) || !item.reference) continue
    for (const p of byKey.get(item.key) ?? []) {
      await enqueueMessage(db, {
        churchId: church.id,
        personId: p.personId,
        kind: 'reading_notice',
        idempotencyKey: `reading:${service.id}:${p.personId}:${item.key}:${sha256(item.reference).slice(0, 16)}`,
        params: [
          firstName(p.name),
          readingLabel(item.title),
          formatServiceDate(service.startsAt, church.timezone),
          church.name,
          item.reference,
          appLink(church, `/roteiros/${service.id}`),
        ],
      })
      queued++
    }
  }
  return queued
}

// As músicas do culto, quando todas foram escolhidas, para quem está nas funções que recebem o
// aviso de músicas. A lista mudou, sai outro.
async function musicNotices(db: Db, { church, service, full, roster }: NoticeContext) {
  const songs = full.items.filter((i) => i.kind === 'song')
  if (!songs.length || songs.some((s) => !s.songTitle?.trim())) return 0
  const list = songs.map((s) => s.songTitle!.trim()).join(', ')
  const musicians = new Map<string, RosterPerson>()
  for (const duty of roster) {
    if (!duty.musicNotice) continue
    for (const p of duty.people) musicians.set(p.personId, p)
  }
  for (const p of musicians.values()) {
    await enqueueMessage(db, {
      churchId: church.id,
      personId: p.personId,
      kind: 'music_notice',
      idempotencyKey: `music:${service.id}:${p.personId}:${sha256(list).slice(0, 16)}`,
      params: [firstName(p.name), formatServiceDate(service.startsAt, church.timezone), church.name, list, appLink(church, `/roteiros/${service.id}`)],
    })
  }
  return musicians.size
}

export interface LiturgicsSyncSummary { rosters: number, notices: number, errors: number }

// Um ciclo para uma igreja ligada: uma consulta ao Liturgics (a lista dos cultos do período) e,
// só nos cultos em que algo mudou, a leitura do culto e a gravação da escala.
export async function syncLiturgicsChurch(db: Db, church: ChurchRow, now = new Date(), client: LiturgicsClient | null = liturgicsClient(church)): Promise<LiturgicsSyncSummary> {
  const summary: LiturgicsSyncSummary = { rosters: 0, notices: 0, errors: 0 }
  if (!client) return summary
  const rows = await db.select().from(services).where(and(
    eq(services.churchId, church.id),
    eq(services.status, 'scheduled'),
    gte(services.startsAt, now),
    lt(services.startsAt, new Date(now.getTime() + ROSTER_DAYS_AHEAD * 86_400_000)),
  )).orderBy(asc(services.startsAt))
  if (!rows.length) return summary
  const dates = rows.map((r) => r.localDate).sort()
  const candidates: LiturgicsSummary[] = await client.services(dates[0]!, dates[dates.length - 1]!)
  const months = await db.select().from(scheduleMonths).where(eq(scheduleMonths.churchId, church.id))
  const published = new Set(months.filter((m) => m.status === 'published').map((m) => m.month))
  const awake = inNoticeHours(now, church.timezone)

  for (const service of rows) {
    try {
      const match = matchService(service, church.timezone, candidates)
      const target = match.status === 'matched' ? match.id : null
      const summaryRow = target ? candidates.find((c) => c.id === target) : undefined
      const roster = await rosterOf(db, church.id, service.id)
      const isPublished = published.has(service.month)
      const settled = summaryRow ? now.getTime() - Date.parse(summaryRow.updatedAt) >= NOTICE_SETTLE_MINUTES * 60_000 : false
      const noticeWindow = awake && isPublished && settled && service.startsAt.getTime() - now.getTime() <= NOTICE_DAYS_AHEAD * 86_400_000
      // O que decide se há algo a fazer: o culto de lá e a revisão dele, a escala daqui, e se
      // já é hora dos avisos. Igual ao último ciclo: nada a fazer.
      const hash = sha256(JSON.stringify({
        target,
        revision: summaryRow?.revision ?? (target ? 'manual' : null),
        roster: roster.map((d) => [d.dutyId, d.partKeys, d.people.map((p) => [p.personId, p.status, p.pastor, p.name])]),
        published: isPublished,
        noticeWindow,
      }))
      if (hash === service.liturgicsSyncHash && target === service.liturgicsRosterTarget) continue

      // Mudou o culto de lá (escolhido à mão, ou outro no dia): a escala sai do antigo.
      if (service.liturgicsRosterTarget && service.liturgicsRosterTarget !== target) {
        await client.writeRoster(service.liturgicsRosterTarget, { parts: [], published: false }).catch(() => null)
      }
      if (target) {
        const full = await client.service(target)
        await client.writeRoster(target, buildRoster(full.items, roster, isPublished))
        summary.rosters++
        if (noticeWindow) {
          const ctx = { church, service, full, roster }
          summary.notices += await readingNotices(db, ctx)
          summary.notices += await musicNotices(db, ctx)
        }
      }
      await db.update(services).set({ liturgicsSyncHash: hash, liturgicsRosterTarget: target })
        .where(and(eq(services.churchId, church.id), eq(services.id, service.id)))
    } catch (err) {
      summary.errors++
      console.warn(`[liturgics] culto ${service.id}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return summary
}

export async function syncLiturgics(db: Db, now = new Date()): Promise<LiturgicsSyncSummary> {
  const total: LiturgicsSyncSummary = { rosters: 0, notices: 0, errors: 0 }
  const linked = await db.select().from(churches).where(and(eq(churches.status, 'active'), isNotNull(churches.liturgicsKey)))
  for (const church of linked) {
    try {
      const s = await syncLiturgicsChurch(db, church, now)
      total.rosters += s.rosters
      total.notices += s.notices
      total.errors += s.errors
    } catch (err) {
      total.errors++
      console.warn(`[liturgics] igreja ${church.slug}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return total
}

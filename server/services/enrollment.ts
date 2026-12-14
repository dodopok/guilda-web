import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { getConfig } from '../config'
import type { Db, DbOrTx } from '../db/client'
import {
  availabilityRequests,
  availabilityResponses,
  churchLogos,
  churches,
  consents,
  duties,
  enrollmentRequests,
  enrollments,
  ministries,
  people,
  qualifications,
  services,
  unavailabilities,
} from '../db/schema'
import { randomToken } from '../lib/crypto'
import { AppError, badRequest, notFound } from '../lib/errors'
import { maskPhone, normalizePhone } from '../lib/phone'
import { nameKey } from '../lib/text'
import { localParts, monthName } from '../lib/time'
import { createInvite } from './auth'
import { audit } from './audit'
import { type ChurchContext, requireCoordinator } from './context'

// Inscrição de voluntários: a coordenação abre um link com prazo; a pessoa informa nome,
// WhatsApp, as áreas (ministérios) em que quer servir e, se a inscrição pedir, os cultos do
// mês em que não pode. Quem coordena aprova ajustando as funções; a aprovação cria (ou
// completa) a pessoa, registra o consentimento e as indisponibilidades e manda o convite.

const monthField = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)

export const enrollmentInputSchema = z.object({
  title: z.string().trim().min(3).max(120).default('Inscrição de voluntários'),
  message: z.string().trim().max(1000).nullable().optional(),
  month: monthField.nullable().optional(),
  closesAt: z.coerce.date(),
})

export const enrollmentUpdateSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  message: z.string().trim().max(1000).nullable().optional(),
  month: monthField.nullable().optional(),
  closesAt: z.coerce.date().optional(),
  // true encerra agora; false reabre (exige prazo no futuro).
  closed: z.boolean().optional(),
})

export const enrollmentSubmitSchema = z.object({
  displayName: z.string().trim().min(2, 'Escreva seu nome.').max(120),
  phone: z.string().trim().max(30).transform((v, c) => {
    const phone = normalizePhone(v)
    if (!phone) {
      c.addIssue({ code: 'custom', message: 'Confira o número do WhatsApp, com DDD.' })
      return z.NEVER
    }
    return phone
  }),
  ministryIds: z.array(z.string().uuid()).min(1, 'Escolha pelo menos uma área.').max(50),
  unavailableServiceIds: z.array(z.string().uuid()).max(100).default([]),
  note: z.string().trim().max(500).nullable().optional(),
  consent: z.literal(true, { error: 'Precisamos da sua autorização para mandar a escala pelo WhatsApp.' }),
  // Campo escondido na página: robôs preenchem, pessoas não.
  website: z.string().max(200).optional(),
})

export const approveSchema = z.object({
  dutyIds: z.array(z.string().uuid()).max(100),
  sendInvite: z.boolean().default(true),
})

type EnrollmentRow = typeof enrollments.$inferSelect

function isOpen(e: EnrollmentRow, now = new Date()) {
  return !e.closedAt && e.closesAt > now
}

export function enrollmentLink(code: string) {
  return `${getConfig().appBaseUrl}/inscricao/${code}`
}

function present(e: EnrollmentRow, now = new Date()) {
  return {
    id: e.id,
    code: e.code,
    link: enrollmentLink(e.code),
    title: e.title,
    message: e.message,
    month: e.month,
    monthLabel: e.month ? monthName(e.month) : null,
    closesAt: e.closesAt,
    closedAt: e.closedAt,
    open: isOpen(e, now),
    createdAt: e.createdAt,
  }
}

async function getEnrollment(db: DbOrTx, churchId: string, id: string) {
  const row = await db.query.enrollments.findFirst({ where: and(eq(enrollments.churchId, churchId), eq(enrollments.id, id)) })
  if (!row) throw notFound('Inscrição')
  return row
}

// ---------------------------------------------------------------------------
// Coordenação
// ---------------------------------------------------------------------------

export async function createEnrollment(db: Db, ctx: ChurchContext, raw: z.input<typeof enrollmentInputSchema>, now = new Date()) {
  requireCoordinator(ctx)
  const input = enrollmentInputSchema.parse(raw)
  if (input.closesAt <= now) throw badRequest('closes_in_past', 'O prazo precisa ser no futuro.')
  const [row] = await db.insert(enrollments).values({
    churchId: ctx.church.id,
    code: randomToken(6),
    title: input.title,
    message: input.message ?? null,
    month: input.month ?? null,
    closesAt: input.closesAt,
    createdByAccountId: ctx.accountId,
  }).returning()
  await audit(db, { churchId: ctx.church.id, actorAccountId: ctx.accountId, action: 'enrollment.created', entityType: 'enrollment', entityId: row!.id, data: { closesAt: input.closesAt, month: input.month ?? null } })
  return present(row!, now)
}

export async function updateEnrollment(db: Db, ctx: ChurchContext, id: string, raw: z.input<typeof enrollmentUpdateSchema>, now = new Date()) {
  requireCoordinator(ctx)
  const input = enrollmentUpdateSchema.parse(raw)
  const current = await getEnrollment(db, ctx.church.id, id)
  const closesAt = input.closesAt ?? current.closesAt
  let closedAt = current.closedAt
  if (input.closed === true) closedAt = now
  if (input.closed === false) {
    closedAt = null
    if (closesAt <= now) throw badRequest('closes_in_past', 'Para reabrir, escolha um novo prazo no futuro.')
  }
  // Estender o prazo de uma inscrição que já venceu (sem ter sido encerrada à mão) reabre.
  if (input.closesAt && input.closesAt <= now && input.closed !== true) throw badRequest('closes_in_past', 'O prazo precisa ser no futuro.')
  const [row] = await db.update(enrollments).set({
    ...(input.title ? { title: input.title } : {}),
    ...(input.message !== undefined ? { message: input.message } : {}),
    ...(input.month !== undefined ? { month: input.month } : {}),
    closesAt,
    closedAt,
    updatedAt: now,
  }).where(and(eq(enrollments.churchId, ctx.church.id), eq(enrollments.id, id))).returning()
  const action = input.closed === true ? 'enrollment.closed' : input.closed === false ? 'enrollment.reopened' : input.closesAt ? 'enrollment.extended' : 'enrollment.updated'
  await audit(db, { churchId: ctx.church.id, actorAccountId: ctx.accountId, action, entityType: 'enrollment', entityId: id, data: { closesAt } })
  return present(row!, now)
}

// Inscrições da igreja, da mais recente para a mais antiga, com a contagem de pedidos.
export async function listEnrollments(db: Db, ctx: ChurchContext, now = new Date()) {
  requireCoordinator(ctx)
  const rows = await db.select().from(enrollments).where(eq(enrollments.churchId, ctx.church.id)).orderBy(desc(enrollments.createdAt))
  const counts = rows.length
    ? await db.select({ enrollmentId: enrollmentRequests.enrollmentId, status: enrollmentRequests.status, n: sql<number>`count(*)::int` })
        .from(enrollmentRequests)
        .where(and(eq(enrollmentRequests.churchId, ctx.church.id), inArray(enrollmentRequests.enrollmentId, rows.map((r) => r.id))))
        .groupBy(enrollmentRequests.enrollmentId, enrollmentRequests.status)
    : []
  return rows.map((r) => {
    const mine = counts.filter((c) => c.enrollmentId === r.id)
    const n = (status: string) => mine.find((c) => c.status === status)?.n ?? 0
    return { ...present(r, now), counts: { pending: n('pending'), approved: n('approved'), rejected: n('rejected') } }
  })
}

export async function pendingEnrollmentCount(db: DbOrTx, churchId: string) {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(enrollmentRequests)
    .where(and(eq(enrollmentRequests.churchId, churchId), eq(enrollmentRequests.status, 'pending')))
  return row?.n ?? 0
}

// Funções sugeridas a partir das áreas escolhidas: todas as funções ativas do ministério,
// menos as que só a coordenação atribui (pregar, presidir, abençoar...).
function suggestedDuties(ministryIds: string[], ds: { id: string, ministryId: string, coordinationOnly: boolean, active: boolean }[]) {
  const wanted = new Set(ministryIds)
  return ds.filter((d) => d.active && wanted.has(d.ministryId) && !d.coordinationOnly).map((d) => d.id)
}

export async function listEnrollmentRequests(db: Db, ctx: ChurchContext, enrollmentId: string) {
  requireCoordinator(ctx)
  const enrollment = await getEnrollment(db, ctx.church.id, enrollmentId)
  const rows = await db.select().from(enrollmentRequests)
    .where(and(eq(enrollmentRequests.churchId, ctx.church.id), eq(enrollmentRequests.enrollmentId, enrollmentId)))
    .orderBy(asc(enrollmentRequests.createdAt))
  const ds = await db.select({ id: duties.id, ministryId: duties.ministryId, coordinationOnly: duties.coordinationOnly, active: duties.active }).from(duties).where(eq(duties.churchId, ctx.church.id))
  const phones = [...new Set(rows.map((r) => r.phoneE164))]
  const existing = phones.length
    ? await db.select({ id: people.id, phoneE164: people.phoneE164, displayName: people.displayName, accountId: people.accountId, status: people.status }).from(people)
        .where(and(eq(people.churchId, ctx.church.id), inArray(people.phoneE164, phones)))
    : []
  const existingQuals = existing.length
    ? await db.select({ personId: qualifications.personId, dutyId: qualifications.dutyId }).from(qualifications)
        .where(and(eq(qualifications.churchId, ctx.church.id), inArray(qualifications.personId, existing.map((p) => p.id))))
    : []
  const svc = enrollment.month
    ? await db.select({ id: services.id, startsAt: services.startsAt }).from(services)
        .where(and(eq(services.churchId, ctx.church.id), eq(services.month, enrollment.month), eq(services.status, 'scheduled')))
        .orderBy(asc(services.startsAt))
    : []
  return {
    enrollment: present(enrollment),
    requests: rows.map((r) => {
      const person = existing.find((p) => p.phoneE164 === r.phoneE164) ?? null
      const current = existingQuals.filter((q) => q.personId === person?.id).map((q) => q.dutyId)
      return {
        id: r.id,
        displayName: r.displayName,
        phone: r.phoneE164,
        ministryIds: r.ministryIds,
        unavailableServiceIds: r.unavailableServiceIds.filter((id) => svc.some((s) => s.id === id)),
        servicesInMonth: svc.length,
        note: r.note,
        status: r.status,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        decidedAt: r.decidedAt,
        // Já existe alguém com este WhatsApp na igreja: aprovar completa o cadastro dessa pessoa.
        existingPerson: person ? { id: person.id, displayName: person.displayName, hasAccount: Boolean(person.accountId), dutyIds: current } : null,
        // Renovação: sugere as funções abertas das áreas escolhidas; das atuais, só mantém
        // marcadas as da coordenação (as demais saem se não forem marcadas de novo).
        suggestedDutyIds: [...new Set([...current.filter((id) => ds.find((d) => d.id === id)?.coordinationOnly), ...suggestedDuties(r.ministryIds, ds)])],
      }
    }),
  }
}

export async function approveEnrollmentRequest(db: Db, ctx: ChurchContext, requestId: string, raw: z.input<typeof approveSchema>) {
  requireCoordinator(ctx)
  const input = approveSchema.parse(raw)
  const result = await db.transaction(async (tx) => {
    const [req] = await tx.select().from(enrollmentRequests)
      .where(and(eq(enrollmentRequests.churchId, ctx.church.id), eq(enrollmentRequests.id, requestId))).for('update')
    if (!req) throw notFound('Pedido')
    if (req.status === 'approved') throw new AppError(409, 'already_decided', 'Este pedido já foi aprovado.')
    const enrollment = await getEnrollment(tx, ctx.church.id, req.enrollmentId)
    const dutyIds = [...new Set(input.dutyIds)]
    if (dutyIds.length) {
      const found = await tx.select({ id: duties.id }).from(duties).where(and(eq(duties.churchId, ctx.church.id), inArray(duties.id, dutyIds)))
      if (found.length !== dutyIds.length) throw badRequest('invalid_duty', 'Função inexistente nesta igreja.')
    }

    // Mesmo WhatsApp de alguém já cadastrado: completa essa pessoa em vez de duplicar.
    let person = await tx.query.people.findFirst({ where: and(eq(people.churchId, ctx.church.id), eq(people.phoneE164, req.phoneE164)) })
    const created = !person
    if (!person) {
      const [row] = await tx.insert(people).values({
        churchId: ctx.church.id,
        displayName: req.displayName,
        nameKey: nameKey(req.displayName),
        phoneE164: req.phoneE164,
        roles: ['participant'],
      }).returning()
      person = row!
    } else if (person.status !== 'active') {
      await tx.update(people).set({ status: 'active' }).where(and(eq(people.churchId, ctx.church.id), eq(people.id, person.id)))
    }
    const personId = person.id

    if (dutyIds.length) {
      await tx.insert(qualifications).values(dutyIds.map((dutyId) => ({ churchId: ctx.church.id, personId, dutyId }))).onConflictDoNothing()
    }
    // A inscrição é a renovação do ano: quem já servia fica só com o que foi marcado agora.
    // Funções só da coordenação (sermão, bênção, credo e avisos de ministro leigo, as de
    // pastor) não vêm da inscrição e ficam como estão.
    let removedDutyIds: string[] = []
    if (!created) {
      const current = await tx.select({ dutyId: qualifications.dutyId, coordinationOnly: duties.coordinationOnly }).from(qualifications)
        .innerJoin(duties, and(eq(duties.churchId, qualifications.churchId), eq(duties.id, qualifications.dutyId)))
        .where(and(eq(qualifications.churchId, ctx.church.id), eq(qualifications.personId, personId)))
      removedDutyIds = current.filter((q) => !q.coordinationOnly && !dutyIds.includes(q.dutyId)).map((q) => q.dutyId)
      if (removedDutyIds.length) {
        await tx.delete(qualifications).where(and(
          eq(qualifications.churchId, ctx.church.id), eq(qualifications.personId, personId), inArray(qualifications.dutyId, removedDutyIds),
        ))
      }
    }

    const now = new Date()
    if (req.consentGranted) {
      await tx.insert(consents).values({
        churchId: ctx.church.id,
        personId,
        status: 'granted',
        grantedAt: req.createdAt,
        source: 'formulario',
        evidenceNote: `Autorizou na inscrição "${enrollment.title}" em ${req.createdAt.toISOString()}`,
        recordedByAccountId: ctx.accountId,
        updatedAt: now,
      }).onConflictDoUpdate({
        target: [consents.churchId, consents.personId, consents.channel, consents.purpose],
        set: { status: 'granted', grantedAt: req.createdAt, revokedAt: null, source: 'formulario', evidenceNote: `Autorizou na inscrição "${enrollment.title}"`, recordedByAccountId: ctx.accountId, updatedAt: now },
      })
    }

    // Indisponibilidades do mês da inscrição, só de cultos que ainda existem nesse mês.
    let unavailableCount = 0
    if (enrollment.month && req.unavailableServiceIds.length) {
      const valid = await tx.select({ id: services.id }).from(services).where(and(
        eq(services.churchId, ctx.church.id), eq(services.month, enrollment.month), inArray(services.id, req.unavailableServiceIds),
      ))
      if (valid.length) {
        await tx.insert(unavailabilities).values(valid.map((s) => ({
          churchId: ctx.church.id, personId, serviceId: s.id, source: 'app', recordedByAccountId: ctx.accountId,
        }))).onConflictDoNothing()
        unavailableCount = valid.length
      }
    }
    // Se a coleta do mês já existe, a inscrição conta como resposta (a pessoa não recebe o pedido de novo).
    if (enrollment.month) {
      const avail = await tx.query.availabilityRequests.findFirst({ where: and(eq(availabilityRequests.churchId, ctx.church.id), eq(availabilityRequests.month, enrollment.month)) })
      if (avail && avail.status !== 'cancelled') {
        await tx.insert(availabilityResponses).values({
          churchId: ctx.church.id, requestId: avail.id, personId, source: 'app', note: req.note, recordedByAccountId: ctx.accountId, submittedAt: req.updatedAt, updatedAt: now,
        }).onConflictDoNothing()
      }
    }

    await tx.update(enrollmentRequests).set({ status: 'approved', personId, decidedByAccountId: ctx.accountId, decidedAt: now, updatedAt: now })
      .where(eq(enrollmentRequests.id, req.id))
    await audit(tx, {
      churchId: ctx.church.id, actorAccountId: ctx.accountId, action: 'enrollment.approved', entityType: 'person', entityId: personId,
      data: { requestId: req.id, created, dutyIds, removedDutyIds, unavailable: unavailableCount },
    })
    return { personId, created, hasAccount: Boolean(person.accountId), removedDutyIds }
  })

  let invite: { sent: boolean, blockedReason: string | null } = { sent: false, blockedReason: null }
  if (input.sendInvite && !result.hasAccount) {
    const sent = await createInvite(db, ctx, result.personId)
    invite = { sent: !sent.blockedReason, blockedReason: sent.blockedReason ?? null }
  }
  return { personId: result.personId, created: result.created, removedDutyIds: result.removedDutyIds, invite }
}

export async function rejectEnrollmentRequest(db: Db, ctx: ChurchContext, requestId: string) {
  requireCoordinator(ctx)
  const now = new Date()
  const [row] = await db.update(enrollmentRequests).set({ status: 'rejected', decidedByAccountId: ctx.accountId, decidedAt: now, updatedAt: now })
    .where(and(eq(enrollmentRequests.churchId, ctx.church.id), eq(enrollmentRequests.id, requestId), eq(enrollmentRequests.status, 'pending')))
    .returning()
  if (!row) throw notFound('Pedido')
  await audit(db, { churchId: ctx.church.id, actorAccountId: ctx.accountId, action: 'enrollment.rejected', entityType: 'enrollment_request', entityId: requestId })
  return { ok: true }
}

// Volta um pedido recusado para a fila (recusa por engano).
export async function reopenEnrollmentRequest(db: Db, ctx: ChurchContext, requestId: string) {
  requireCoordinator(ctx)
  const now = new Date()
  const [row] = await db.update(enrollmentRequests).set({ status: 'pending', decidedByAccountId: null, decidedAt: null, updatedAt: now })
    .where(and(eq(enrollmentRequests.churchId, ctx.church.id), eq(enrollmentRequests.id, requestId), eq(enrollmentRequests.status, 'rejected')))
    .returning()
  if (!row) throw notFound('Pedido')
  await audit(db, { churchId: ctx.church.id, actorAccountId: ctx.accountId, action: 'enrollment.request_reopened', entityType: 'enrollment_request', entityId: requestId })
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Página pública
// ---------------------------------------------------------------------------

async function findByCode(db: DbOrTx, code: string) {
  if (!/^[A-Za-z0-9_-]{4,40}$/.test(code)) throw notFound('Inscrição')
  const row = await db.query.enrollments.findFirst({ where: eq(enrollments.code, code) })
  if (!row) throw notFound('Inscrição')
  const church = await db.query.churches.findFirst({ where: eq(churches.id, row.churchId) })
  if (!church || church.status !== 'active') throw notFound('Inscrição')
  return { enrollment: row, church }
}

export async function enrollmentChurchId(db: Db, code: string) {
  return (await findByCode(db, code)).church.id
}

// O que a página pública mostra: igreja, prazo, áreas com o texto de cada uma e, se a
// inscrição pedir, os cultos do mês. Nada sobre outras pessoas.
export async function describeEnrollment(db: Db, code: string, now = new Date()) {
  const { enrollment, church } = await findByCode(db, code)
  const ms = await db.select().from(ministries).where(eq(ministries.churchId, church.id)).orderBy(asc(ministries.position), asc(ministries.name))
  const ds = await db.select({ ministryId: duties.ministryId, name: duties.name, coordinationOnly: duties.coordinationOnly, active: duties.active })
    .from(duties).where(eq(duties.churchId, church.id)).orderBy(asc(duties.position), asc(duties.name))
  const svc = enrollment.month
    ? await db.select().from(services)
        .where(and(eq(services.churchId, church.id), eq(services.month, enrollment.month), eq(services.status, 'scheduled')))
        .orderBy(asc(services.startsAt))
    : []
  return {
    church: {
      name: church.name,
      accentColor: church.accentColor,
      hasLogo: Boolean(await db.query.churchLogos.findFirst({ where: eq(churchLogos.churchId, church.id), columns: { churchId: true } })),
      timezone: church.timezone,
    },
    title: enrollment.title,
    message: enrollment.message,
    closesAt: enrollment.closesAt,
    open: isOpen(enrollment, now),
    month: enrollment.month,
    monthLabel: enrollment.month ? monthName(enrollment.month) : null,
    // Ministérios com alguma função que um voluntário pode assumir.
    areas: ms
      .map((m) => {
        const own = ds.filter((d) => d.ministryId === m.id && d.active)
        const open = own.filter((d) => !d.coordinationOnly)
        return { id: m.id, name: m.name, description: m.description, duties: open.map((d) => d.name), hasOpenDuties: open.length > 0 }
      })
      .filter((a) => a.hasOpenDuties)
      .map(({ hasOpenDuties: _, ...a }) => a),
    services: svc.map((s) => ({
      id: s.id,
      title: s.title,
      startsAt: s.startsAt,
      localDate: s.localDate,
      time: localParts(s.startsAt, church.timezone).time,
      location: s.location,
      kind: s.kind,
    })),
  }
}

export async function submitEnrollment(db: Db, code: string, raw: unknown, now = new Date()) {
  const input = enrollmentSubmitSchema.parse(raw)
  const { enrollment, church } = await findByCode(db, code)
  if (!isOpen(enrollment, now)) throw new AppError(410, 'enrollment_closed', 'As inscrições estão encerradas. Fale com a coordenação da igreja.')
  // Robô: responde como se tivesse dado certo, sem gravar.
  if (input.website) return { ok: true, phoneMasked: maskPhone(input.phone), updated: false }

  const ms = await db.select({ id: ministries.id }).from(ministries).where(and(eq(ministries.churchId, church.id), inArray(ministries.id, input.ministryIds)))
  if (ms.length !== new Set(input.ministryIds).size) throw badRequest('invalid_area', 'Uma das áreas escolhidas não existe mais. Recarregue a página.')
  let unavailable: string[] = []
  if (enrollment.month && input.unavailableServiceIds.length) {
    const svc = await db.select({ id: services.id }).from(services).where(and(
      eq(services.churchId, church.id), eq(services.month, enrollment.month), inArray(services.id, input.unavailableServiceIds),
    ))
    unavailable = svc.map((s) => s.id)
  }

  const existing = await db.query.enrollmentRequests.findFirst({ where: and(eq(enrollmentRequests.enrollmentId, enrollment.id), eq(enrollmentRequests.phoneE164, input.phone)) })
  const values = {
    displayName: input.displayName,
    ministryIds: [...new Set(input.ministryIds)],
    unavailableServiceIds: unavailable,
    note: input.note ?? null,
    consentGranted: true,
    updatedAt: now,
  }
  if (existing && existing.status !== 'pending') {
    // Já decidido: um novo envio volta para a fila com as novas escolhas.
    await db.update(enrollmentRequests).set({ ...values, status: 'pending', decidedAt: null, decidedByAccountId: null }).where(eq(enrollmentRequests.id, existing.id))
  } else if (existing) {
    await db.update(enrollmentRequests).set(values).where(eq(enrollmentRequests.id, existing.id))
  } else {
    await db.insert(enrollmentRequests).values({ churchId: church.id, enrollmentId: enrollment.id, phoneE164: input.phone, ...values, createdAt: now })
  }
  await audit(db, {
    churchId: church.id, actorAccountId: null, action: existing ? 'enrollment.resubmitted' : 'enrollment.submitted', entityType: 'enrollment', entityId: enrollment.id,
    data: { phoneLast4: input.phone.slice(-4), areas: values.ministryIds.length },
  })
  return { ok: true, phoneMasked: maskPhone(input.phone), updated: Boolean(existing) }
}

import { eq, like } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { churches, duties, outboundMessages } from '../../server/db/schema'
import { getLogo, parseLogo, removeLogo, setLogo } from '../../server/services/brand'
import { publicChurch, updateChurch } from '../../server/services/churches'
import { applySetupDuties, completeSetup, setupState } from '../../server/services/setup'
import { remindSilent, scheduleRequest, sendRequestNow, submitAvailability } from '../../server/services/availability'
import { makeChurch, makeService, useDb } from '../helpers'

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

describe('identidade visual da igreja', () => {
  const db = useDb()

  it('aceita só PNG/JPEG/WebP conferidos pelos bytes; recusa SVG, tipo trocado e excesso de tamanho', () => {
    expect(parseLogo(PNG_1PX).mime).toBe('image/png')
    const svg = `data:image/png;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64')}`
    expect(() => parseLogo(svg)).toThrow(/não parece/)
    expect(() => parseLogo('data:image/svg+xml;base64,PHN2Zz4=')).toThrow(/PNG, JPG ou WebP/)
    const big = `data:image/png;base64,${Buffer.alloc(301 * 1024, 1).toString('base64')}`
    expect(() => parseLogo(big)).toThrow(/300 KB/)
  })

  it('logo e cor: só a coordenação altera; a cor é validada e fica na igreja', async () => {
    const f = await makeChurch(db(), 'porto')
    await expect(setLogo(db(), f.ana.ctx, { dataUrl: PNG_1PX })).rejects.toMatchObject({ status: 403 })
    await setLogo(db(), f.coord.ctx, { dataUrl: PNG_1PX })
    expect((await getLogo(db(), f.church.id))?.mime).toBe('image/png')
    await removeLogo(db(), f.coord.ctx)
    expect(await getLogo(db(), f.church.id)).toBeNull()
    const updated = await updateChurch(db(), f.coord.ctx, { accentColor: '#7a4bd6' })
    expect(publicChurch(updated).accentColor).toBe('#7a4bd6')
    await expect(db().update(churches).set({ accentColor: 'red' }).where(eq(churches.id, f.church.id))).rejects.toThrow()
  })
})

describe('configuração inicial', () => {
  const db = useDb()

  it('cria só as funções escolhidas que faltam, sem duplicar nem apagar, e marca como concluída', async () => {
    const f = await makeChurch(db(), 'nova')
    await db().update(churches).set({ setupCompletedAt: null }).where(eq(churches.id, f.church.id))
    const ctx = { ...f.coord.ctx, church: { ...f.coord.ctx.church, setupCompletedAt: null } }
    const before = await setupState(db(), ctx)
    expect(before.completed).toBe(false)
    expect(before.catalog.find((c) => c.key === 'leitura')?.exists).toBe(true)
    const first = await applySetupDuties(db(), ctx, { keys: ['leitura', 'confissao', 'recepcao'] })
    expect(first.created).toBe(2)
    const again = await applySetupDuties(db(), ctx, { keys: ['leitura', 'confissao', 'recepcao'] })
    expect(again.created).toBe(0)
    const names = (await db().select({ name: duties.name }).from(duties).where(eq(duties.churchId, f.church.id))).map((d) => d.name)
    expect(names).toContain('Recepção')
    expect(names.filter((n) => n === 'Leitura')).toHaveLength(1)
    await expect(applySetupDuties(db(), f.ana.ctx, { keys: ['som'] })).rejects.toMatchObject({ status: 403 })
    await completeSetup(db(), ctx)
    const row = await db().query.churches.findFirst({ where: eq(churches.id, f.church.id) })
    expect(row?.setupCompletedAt).toBeInstanceOf(Date)
  })
})

describe('lembrete a quem está em silêncio', () => {
  const db = useDb()

  it('só para quem não respondeu, no máximo um por pessoa por dia', async () => {
    const f = await makeChurch(db(), 'porto')
    await makeService(db(), f, '2026-11-08')
    await scheduleRequest(db(), f.coord.ctx, '2026-11', { sendAt: new Date(Date.now() + 3600_000), deadlineAt: new Date(Date.now() + 5 * 86400_000) })
    await expect(remindSilent(db(), f.coord.ctx, '2026-11')).rejects.toMatchObject({ code: 'not_sent' })
    await sendRequestNow(db(), f.coord.ctx, '2026-11')
    await submitAvailability(db(), f.ana.ctx, '2026-11', { unavailableServiceIds: [] })
    const first = await remindSilent(db(), f.coord.ctx, '2026-11')
    const again = await remindSilent(db(), f.coord.ctx, '2026-11')
    const reminders = await db().select().from(outboundMessages).where(like(outboundMessages.idempotencyKey, 'availability-remind:%'))
    expect(reminders.length).toBe(first.queued + first.blocked)
    expect(again.queued + again.blocked).toBe(first.queued + first.blocked)
    expect(reminders.some((m) => m.personId === f.ana.id)).toBe(false)
  })
})

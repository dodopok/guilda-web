import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { assignments, slots } from '../../server/db/schema'
import { bulkAssign, bulkUnassign, publishMonth } from '../../server/services/schedule'
import { makeChurch, makeService, slotOf, useDb } from '../helpers'

describe('sugestões do mês de uma vez', () => {
  const db = useDb()

  it('aceita várias no rascunho, pula a vaga que mudou e desfaz tudo de uma vez', async () => {
    const f = await makeChurch(db(), 'porto')
    const svc = await makeService(db(), f, '2027-01-10')
    const s = await db().select().from(slots).where(eq(slots.serviceId, svc.id))
    const leitura = slotOf(s, f.duties.leitura!)
    const cafe = slotOf(s, f.duties.cafe!)
    const res = await bulkAssign(db(), f.coord.ctx, '2027-01', { items: [
      { slotId: leitura, personId: f.ana.id },
      { slotId: leitura, personId: f.bruno.id },
      { slotId: cafe, personId: f.ana.id },
      // Carla não é habilitada no Café: fica de fora sem derrubar as outras.
      { slotId: cafe, personId: f.carla.id },
    ] })
    expect(res.assignmentIds).toHaveLength(3)
    expect(res.skipped).toHaveLength(1)
    const undo = await bulkUnassign(db(), f.coord.ctx, '2027-01', { assignmentIds: res.assignmentIds })
    expect(undo.removed).toBe(3)
    expect(await db().select().from(assignments)).toHaveLength(0)
  })

  it('não vale para mês publicado nem para vaga de outro mês, e só a coordenação usa', async () => {
    const f = await makeChurch(db(), 'porto')
    const svc = await makeService(db(), f, '2027-01-10')
    const s = await db().select().from(slots).where(eq(slots.serviceId, svc.id))
    const item = { slotId: slotOf(s, f.duties.leitura!), personId: f.ana.id }
    await expect(bulkAssign(db(), f.ana.ctx, '2027-01', { items: [item] })).rejects.toMatchObject({ status: 403 })
    await expect(bulkAssign(db(), f.coord.ctx, '2027-02', { items: [item] })).rejects.toMatchObject({ code: 'invalid_slot' })
    await publishMonth(db(), f.coord.ctx, '2027-01', { notifyNow: false })
    await expect(bulkAssign(db(), f.coord.ctx, '2027-01', { items: [item] })).rejects.toMatchObject({ code: 'month_published' })
  })
})

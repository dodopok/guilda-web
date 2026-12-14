import { enrollmentUpdateSchema, updateEnrollment } from '~~/server/services/enrollment'

// Estender o prazo, encerrar agora (closed=true) ou reabrir (closed=false).
export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  const input = await body(event, enrollmentUpdateSchema)
  return { enrollment: await updateEnrollment(db(), ctx, param(event, 'id'), input) }
})

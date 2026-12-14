import { describeEnrollment } from '~~/server/services/enrollment'

// Página pública da inscrição: igreja, prazo, áreas e cultos do mês. Sem login.
export default defineApiHandler(async (event) => {
  rateLimit(event, 'enrollment-view', 60, 60_000)
  return describeEnrollment(db(), getRouterParam(event, 'code') ?? '')
})

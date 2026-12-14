import { submitEnrollment } from '~~/server/services/enrollment'

// Envio da inscrição. Sem login; limitado por IP. Reenviar com o mesmo WhatsApp atualiza o pedido.
export default defineApiHandler(async (event) => {
  rateLimit(event, 'enrollment-submit', 10, 15 * 60_000)
  const raw = await readBody(event).catch(() => undefined)
  return submitEnrollment(db(), getRouterParam(event, 'code') ?? '', raw ?? {})
})

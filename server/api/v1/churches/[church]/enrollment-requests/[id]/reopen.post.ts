import { reopenEnrollmentRequest } from '~~/server/services/enrollment'

// Desfaz uma recusa: o pedido volta para a fila.
export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  return reopenEnrollmentRequest(db(), ctx, param(event, 'id'))
})

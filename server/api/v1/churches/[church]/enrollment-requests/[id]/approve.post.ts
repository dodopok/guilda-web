import { approveEnrollmentRequest, approveSchema } from '~~/server/services/enrollment'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  const input = await body(event, approveSchema)
  return approveEnrollmentRequest(db(), ctx, param(event, 'id'), input)
})

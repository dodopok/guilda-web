import { rejectEnrollmentRequest } from '~~/server/services/enrollment'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  return rejectEnrollmentRequest(db(), ctx, param(event, 'id'))
})

import { listEnrollmentRequests } from '~~/server/services/enrollment'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  return listEnrollmentRequests(db(), ctx, param(event, 'id'))
})

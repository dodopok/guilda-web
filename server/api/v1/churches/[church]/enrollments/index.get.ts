import { listEnrollments } from '~~/server/services/enrollment'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  return { enrollments: await listEnrollments(db(), ctx) }
})

import { createEnrollment, enrollmentInputSchema } from '~~/server/services/enrollment'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  const input = await body(event, enrollmentInputSchema)
  setResponseStatus(event, 201)
  return { enrollment: await createEnrollment(db(), ctx, input) }
})

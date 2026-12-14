import { getLogo } from '~~/server/services/brand'
import { enrollmentChurchId } from '~~/server/services/enrollment'
import { notFound } from '~~/server/lib/errors'

// Logo da igreja na página pública da inscrição.
export default defineApiHandler(async (event) => {
  rateLimit(event, 'enrollment-view', 60, 60_000)
  const churchId = await enrollmentChurchId(db(), getRouterParam(event, 'code') ?? '')
  const logo = await getLogo(db(), churchId)
  if (!logo) throw notFound('Logo')
  sendLogo(event, logo)
  return logo.bytes
})

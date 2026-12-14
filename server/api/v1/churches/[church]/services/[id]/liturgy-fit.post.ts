import { fitSlotsToParts } from '~~/server/services/liturgics-bridge'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  return fitSlotsToParts(db(), ctx, param(event, 'id'))
})

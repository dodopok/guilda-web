import { z } from 'zod'
import { liturgicsKeyDates } from '~~/server/services/liturgics-bridge'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  const year = z.coerce.number().int().min(2000).max(2100).parse(getRouterParam(event, 'year'))
  return { keyDates: await liturgicsKeyDates(ctx, year) }
})

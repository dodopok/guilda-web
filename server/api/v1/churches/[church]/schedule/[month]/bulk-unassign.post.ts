import { bulkUnassign, bulkUnassignSchema } from '~~/server/services/schedule'
import { monthField } from '~~/server/services/worship'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  const input = await body(event, bulkUnassignSchema)
  return bulkUnassign(db(), ctx, monthField.parse(getRouterParam(event, 'month')), input)
})

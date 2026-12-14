import { bulkAssign, bulkAssignSchema } from '~~/server/services/schedule'
import { monthField } from '~~/server/services/worship'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  const input = await body(event, bulkAssignSchema)
  return bulkAssign(db(), ctx, monthField.parse(getRouterParam(event, 'month')), input)
})

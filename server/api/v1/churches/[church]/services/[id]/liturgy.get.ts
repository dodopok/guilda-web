import { serviceLiturgy } from '~~/server/services/liturgics-bridge'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  return serviceLiturgy(db(), ctx, param(event, 'id'))
})

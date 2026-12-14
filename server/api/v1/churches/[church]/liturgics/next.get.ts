import { nextServiceId } from '~~/server/services/liturgics-bridge'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  return { serviceId: await nextServiceId(db(), ctx) }
})

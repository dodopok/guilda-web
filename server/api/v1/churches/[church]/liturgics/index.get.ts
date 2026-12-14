import { linkStatus } from '~~/server/services/liturgics-bridge'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  return { status: linkStatus(ctx.church) }
})

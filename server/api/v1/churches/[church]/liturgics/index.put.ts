import { linkLiturgics, liturgicsLinkSchema } from '~~/server/services/liturgics-bridge'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  const input = await body(event, liturgicsLinkSchema)
  return linkLiturgics(db(), ctx, input)
})

import { unlinkLiturgics } from '~~/server/services/liturgics-bridge'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  return unlinkLiturgics(db(), ctx)
})

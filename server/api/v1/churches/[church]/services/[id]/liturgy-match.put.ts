import { liturgicsMatchSchema, setServiceMatch } from '~~/server/services/liturgics-bridge'

export default defineApiHandler(async (event) => {
  const ctx = await churchContext(event)
  const input = await body(event, liturgicsMatchSchema)
  return setServiceMatch(db(), ctx, param(event, 'id'), input)
})

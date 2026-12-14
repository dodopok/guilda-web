// Servidor local que imita a integração do Liturgics (GET /v1/integration/…) com dados
// FICTÍCIOS: todo dia tem um culto às 10:00.
//   pnpm liturgics:mock   e no .env: LITURGICS_API_URL=http://localhost:4011
// Aceita qualquer código lgi_ (o seed liga a igreja "porto" com um código de exemplo).
import { createServer } from 'node:http'
import { fixtureResponse } from './liturgics-fixture'

const PORT = Number(process.env.LITURGICS_MOCK_PORT ?? 4011)

createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`)
  const { status, body } = fixtureResponse(url.pathname, url.searchParams, req.headers.authorization ?? null)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}).listen(PORT, () => console.log(`Liturgics simulado em http://localhost:${PORT}`))

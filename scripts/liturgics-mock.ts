// Servidor local que imita a integração do Liturgics (/v1/integration/…) com dados
// FICTÍCIOS: todo dia tem um culto às 10:00.
//   pnpm liturgics:mock   e no .env: LITURGICS_API_URL=http://localhost:4011
// Aceita qualquer código lgi_ (o seed liga a igreja "porto" com um código de exemplo).
import { createServer } from 'node:http'
import { fixtureResponse } from './liturgics-fixture'

const PORT = Number(process.env.LITURGICS_MOCK_PORT ?? 4011)

const rosters = new Map<string, number>()

createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`)
  res.setHeader('Content-Type', 'application/json')
  const roster = url.pathname.match(/^\/v1\/integration\/services\/(.+)\/roster$/)
  if (roster && req.method === 'PUT') {
    // A escala gravada só aparece no log (o Liturgics de verdade a manda ao PC da igreja).
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const id = decodeURIComponent(roster[1]!)
      const revision = (rosters.get(id) ?? 0) + 1
      rosters.set(id, revision)
      console.log(`escala de ${id}: ${raw}`)
      res.end(JSON.stringify({ revision, changed: true }))
    })
    return
  }
  const { status, body } = fixtureResponse(url.pathname, url.searchParams, req.headers.authorization ?? null)
  res.statusCode = status
  res.end(JSON.stringify(body))
}).listen(PORT, () => console.log(`Liturgics simulado em http://localhost:${PORT}`))

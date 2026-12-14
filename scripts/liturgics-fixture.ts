// Culto FICTÍCIO no formato da integração do Liturgics (GET /v1/integration/…), usado pelo
// Liturgics simulado (`pnpm liturgics:mock`) e pelos testes. Textos inventados: nenhum texto
// de Livro de Oração é copiado aqui.
import type { LiturgicsExplanation, LiturgicsItem, LiturgicsPart, LiturgicsService } from '../server/integrations/liturgics'

const say = (voice: 'leader' | 'people', ...lines: string[]) => ({ kind: 'say' as const, voice, lines })

export function fixtureItems(readings: 2 | 3 | 4 = 3): LiturgicsItem[] {
  const items: LiturgicsItem[] = [
    { id: 'i-acolhida', key: 'title:acolhida', title: 'Acolhida', kind: 'rite_part', paragraphs: [say('leader', 'Texto de exemplo da acolhida.'), say('people', 'Resposta de exemplo.')] },
    { id: 'i-pureza', key: 'title:coleta pela pureza', title: 'Coleta pela pureza', kind: 'rite_part', paragraphs: [say('leader', 'Oração de exemplo.')] },
    { id: 'i-canto1', key: 'title:cantico de entrada', title: 'Cântico de entrada', kind: 'song', songTitle: 'Cântico de exemplo A', paragraphs: [] },
    { id: 'i-confissao', key: 'title:confissao', title: 'Confissão', kind: 'rite_part', paragraphs: [{ kind: 'rubric', text: 'Todos de joelhos, se puderem.' }, say('leader', 'Convite de exemplo.'), say('people', 'Confissão de exemplo.')] },
    { id: 'i-kyrie', key: 'title:kyrie', title: 'Kyrie', kind: 'rite_part', paragraphs: [say('leader', 'Senhor, exemplo.'), say('people', 'Cristo, exemplo.')] },
    { id: 'i-absolvicao', key: 'title:absolvicao', title: 'Absolvição', kind: 'rite_part', paragraphs: [say('leader', 'Absolvição de exemplo.')] },
    { id: 'i-coleta', key: 'title:coleta do dia', title: 'Coleta do dia', kind: 'collect', slot: 'collect', paragraphs: [say('leader', 'Coleta de exemplo.'), say('people', 'Amém.')] },
    { id: 'i-l1', key: 'slot:first_reading', title: 'Primeira leitura', kind: 'reading', slot: 'first_reading', reference: 'Isaías 1.1-3', paragraphs: [say('leader', '1 Versículo de exemplo.', '2 Outro versículo.')] },
  ]
  if (readings >= 3) items.push({ id: 'i-sl', key: 'slot:psalm', title: 'Salmo', kind: 'psalm', slot: 'psalm', reference: 'Salmo 1', paragraphs: [say('leader', 'Verso de exemplo.'), say('people', 'Resposta de exemplo.')] })
  if (readings >= 4) items.push({ id: 'i-l2', key: 'slot:second_reading', title: 'Segunda leitura', kind: 'reading', slot: 'second_reading', reference: 'Romanos 1.1-2', paragraphs: [say('leader', '1 Versículo de exemplo.')] })
  items.push(
    { id: 'i-ev', key: 'slot:gospel', title: 'Evangelho', kind: 'reading', slot: 'gospel', reference: 'Lucas 1.1-4', paragraphs: [say('leader', '1 Versículo de exemplo.')] },
    { id: 'i-sermao', key: 'title:sermao', title: 'Sermão', kind: 'sermon', preacher: 'Pastor Exemplo', paragraphs: [] },
    { id: 'i-credo', key: 'title:credo apostolico', title: 'Credo Apostólico', kind: 'rite_part', paragraphs: [say('people', 'Credo de exemplo.')] },
    { id: 'i-ofertorio', key: 'title:ofertorio', title: 'Ofertório', kind: 'offering', paragraphs: [] },
    { id: 'i-euc', key: 'title:oracao eucaristica', title: 'Oração Eucarística', kind: 'rite_part', paragraphs: [say('leader', 'Oração de exemplo.'), say('people', 'Amém.')] },
    { id: 'i-canto2', key: 'title:cantico de comunhao', title: 'Cântico de comunhão', kind: 'song', songTitle: 'Cântico de exemplo B', paragraphs: [] },
    { id: 'i-avisos', key: 'title:avisos', title: 'Avisos', kind: 'text', paragraphs: [say('leader', 'Aviso de exemplo.')] },
    { id: 'i-bencao', key: 'title:bencao e despedida', title: 'Bênção e despedida', kind: 'rite_part', paragraphs: [say('leader', 'Bênção de exemplo.'), say('people', 'Graças a Deus.')] },
  )
  return items
}

export function fixtureService(date: string, opts: { id?: string, time?: string, readings?: 2 | 3 | 4 } = {}): LiturgicsService {
  return {
    id: opts.id ?? `svc-${date}`,
    date,
    time: opts.time ?? '10:00',
    title: 'Culto de exemplo',
    day: 'Domingo de exemplo do Tempo Comum',
    season: 'comum',
    revision: '1',
    updatedAt: `${date}T00:00:00.000Z`,
    items: fixtureItems(opts.readings ?? 3),
  }
}

export function fixtureParts(): LiturgicsPart[] {
  return fixtureItems(4).map(({ key, title, kind }) => ({ key, title, kind }))
}

export function fixtureExplanation(date: string): LiturgicsExplanation {
  return { date, title: 'Domingo de exemplo', summary: 'Resumo de exemplo sobre o sentido deste domingo.', season: 'Tempo Comum', color: 'verde', colorSummary: 'O verde fala de crescimento.' }
}

export function fixtureKeyDates(year: number) {
  return { year, data: [{ key: 'ash_wednesday', date: `${year}-02-10`, name: 'Quarta-feira de Cinzas' }, { key: 'easter', date: `${year}-03-28`, name: 'Páscoa' }] }
}

// Responde como o Liturgics a partir de um caminho e da consulta. Datas sem culto: lista vazia.
export function fixtureResponse(pathname: string, query: URLSearchParams, auth: string | null, services: (date: string) => LiturgicsService[] = (d) => [fixtureService(d)]): { status: number, body: unknown } {
  if (!auth || !/^Bearer lgi_[A-Za-z0-9_-]{43}$/.test(auth) || auth.includes('revogado')) return { status: 401, body: { error: { code: 'unauthorized' } } }
  if (pathname === '/v1/integration/parts') return { status: 200, body: { data: fixtureParts() } }
  if (pathname === '/v1/integration/services') {
    const from = query.get('from') ?? ''
    const to = query.get('to') ?? from
    const out: LiturgicsService[] = []
    for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d = new Date(d.getTime() + 86400_000)) {
      out.push(...services(d.toISOString().slice(0, 10)))
    }
    return { status: 200, body: { data: out.map(({ items: _items, ...summary }) => summary) } }
  }
  let m = pathname.match(/^\/v1\/integration\/services\/(.+)$/)
  if (m) {
    const id = decodeURIComponent(m[1]!)
    const date = id.match(/(\d{4}-\d{2}-\d{2})/)?.[1]
    const svc = date ? services(date).find((s) => s.id === id) : undefined
    return svc ? { status: 200, body: svc } : { status: 404, body: { error: { code: 'not_found' } } }
  }
  m = pathname.match(/^\/v1\/integration\/explanation\/(\d{4}-\d{2}-\d{2})$/)
  if (m) return { status: 200, body: fixtureExplanation(m[1]!) }
  m = pathname.match(/^\/v1\/integration\/key-dates\/(\d{4})$/)
  if (m) return { status: 200, body: fixtureKeyDates(Number(m[1])) }
  return { status: 404, body: { error: { code: 'not_found' } } }
}

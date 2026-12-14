import { z } from 'zod'

// Cliente da nuvem do Liturgics (Liturgics+), pelo código de ligação que o dono da paróquia cria
// em Configurações › Conta e plano › Guilda (`lgi_…`). A Guilda guarda QUEM serve; o Liturgics
// guarda O QUE se diz. Tudo de liturgia vem daqui: o texto de cada parte do culto preparado, as
// partes que a paróquia usa, o "Sobre este domingo" e as datas-chave do ano (estes dois o
// Liturgics busca no Estêvão). Contrato: `services/api/README.md` do Liturgics, "Integração com a
// Guilda".

export interface LiturgicsConfig {
  url: string
  key: string
  timeoutMs: number
  fetchImpl?: typeof fetch
}

export class LiturgicsError extends Error {
  constructor(message: string, public readonly kind: 'not_linked' | 'network' | 'unauthorized' | 'not_found' | 'http' | 'invalid_response', public readonly status?: number) {
    super(message)
    this.name = 'LiturgicsError'
  }
}

export const LITURGICS_KEY_PATTERN = /^lgi_[A-Za-z0-9_-]{43}$/

const para = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sub'), text: z.string() }),
  z.object({ kind: z.literal('rubric'), text: z.string() }),
  z.object({ kind: z.literal('say'), voice: z.enum(['leader', 'people']), lines: z.array(z.string()) }),
])

export const liturgicsPartSchema = z.object({ key: z.string(), title: z.string(), kind: z.string() })

export const liturgicsItemSchema = liturgicsPartSchema.extend({
  id: z.string(),
  subtitle: z.string().optional(),
  section: z.string().optional(),
  slot: z.string().optional(),
  reference: z.string().optional(),
  preacher: z.string().optional(),
  songTitle: z.string().optional(),
  paragraphs: z.array(para),
})

export const liturgicsSummarySchema = z.object({
  id: z.string(),
  date: z.string(),
  time: z.string().optional(),
  title: z.string(),
  day: z.string(),
  season: z.string().optional(),
  revision: z.string(),
  updatedAt: z.string(),
  // Marcado no Preparar do Liturgics como pronto para a equipe: libera os avisos de leitura e músicas.
  readyForTeamAt: z.string().optional(),
})

export const liturgicsServiceSchema = liturgicsSummarySchema.extend({ items: z.array(liturgicsItemSchema) })

export const liturgicsExplanationSchema = z.object({
  date: z.string(),
  title: z.string(),
  summary: z.string(),
  season: z.string().optional(),
  seasonMeaning: z.string().optional(),
  color: z.string().optional(),
  colorSummary: z.string().optional(),
  celebrationSummary: z.string().optional(),
})

export const liturgicsKeyDatesSchema = z.object({
  year: z.number(),
  data: z.array(z.object({ key: z.string(), date: z.string(), name: z.string().optional() })),
})

export interface LiturgicsRosterPerson { name: string, status: 'pending' | 'confirmed', pastor?: boolean }
export interface LiturgicsRoster { parts: { key: string, people: LiturgicsRosterPerson[] }[], published: boolean }

// Chaves fixas da escala para as partes da Eucaristia (o Liturgics mostra "Preside" e "Serve").
export const ROSTER_ROLE_KEYS = { eucharistPresiding: 'role:eucharist_presiding', eucharistServing: 'role:eucharist_serving' } as const

export type LiturgicsPara = z.infer<typeof para>
export type LiturgicsPart = z.infer<typeof liturgicsPartSchema>
export type LiturgicsItem = z.infer<typeof liturgicsItemSchema>
export type LiturgicsSummary = z.infer<typeof liturgicsSummarySchema>
export type LiturgicsService = z.infer<typeof liturgicsServiceSchema>
export type LiturgicsExplanation = z.infer<typeof liturgicsExplanationSchema>
export type LiturgicsKeyDates = z.infer<typeof liturgicsKeyDatesSchema>

export class LiturgicsClient {
  constructor(private readonly config: LiturgicsConfig) {}

  private async get<T>(path: string, schema: z.ZodType<T>, query: Record<string, string> = {}): Promise<T> {
    return this.request('GET', path, schema, query)
  }

  private async request<T>(method: 'GET' | 'PUT', path: string, schema: z.ZodType<T>, query: Record<string, string> = {}, body?: unknown): Promise<T> {
    if (!this.config.url || !this.config.key) throw new LiturgicsError('A igreja não está ligada ao Liturgics.', 'not_linked')
    const url = new URL(`${this.config.url}/v1${path}`)
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v)
    const doFetch = this.config.fetchImpl ?? fetch
    let res: Response
    try {
      res = await doFetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.config.key}`,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.config.timeoutMs),
      })
    } catch {
      throw new LiturgicsError('O Liturgics não respondeu. Tente de novo em instantes.', 'network')
    }
    if (res.status === 401) throw new LiturgicsError('O código de ligação do Liturgics foi desligado ou não vale mais.', 'unauthorized', 401)
    if (res.status === 404) throw new LiturgicsError('Não encontrado no Liturgics.', 'not_found', 404)
    if (!res.ok) throw new LiturgicsError(`O Liturgics respondeu com erro (${res.status}).`, 'http', res.status)
    const parsed = schema.safeParse(await res.json().catch(() => null))
    if (!parsed.success) throw new LiturgicsError('Resposta inesperada do Liturgics.', 'invalid_response', res.status)
    return parsed.data
  }

  services(from: string, to: string) {
    return this.get('/integration/services', z.object({ data: z.array(liturgicsSummarySchema) }), { from, to }).then((r) => r.data)
  }

  service(id: string) {
    return this.get(`/integration/services/${encodeURIComponent(id)}`, liturgicsServiceSchema)
  }

  parts() {
    return this.get('/integration/parts', z.object({ data: z.array(liturgicsPartSchema) })).then((r) => r.data)
  }

  explanation(date: string) {
    return this.get(`/integration/explanation/${encodeURIComponent(date)}`, liturgicsExplanationSchema)
  }

  keyDates(year: number) {
    return this.get(`/integration/key-dates/${year}`, liturgicsKeyDatesSchema)
  }

  // A escala do culto (quem faz cada parte) vai para o Preparar e o documento da equipe do
  // Liturgics. Escala sem ninguém apaga a de lá.
  writeRoster(id: string, roster: LiturgicsRoster) {
    return this.request('PUT', `/integration/services/${encodeURIComponent(id)}/roster`, z.object({ revision: z.number(), changed: z.boolean() }), {}, roster)
  }
}

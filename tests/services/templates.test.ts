import { describe, expect, it } from 'vitest'
import { TEMPLATES } from '../../server/services/messaging/templates'

describe('modelos de mensagem', () => {
  const textual = Object.values(TEMPLATES).filter((t) => t.category !== 'AUTHENTICATION')

  it('nenhum começa ou termina em variável (a Meta recusa)', () => {
    for (const t of textual) {
      expect(t.body.trim(), t.defaultName).not.toMatch(/^\{\{/)
      expect(t.body.trim(), t.defaultName).not.toMatch(/\}\}[.!]?$/)
    }
  })

  it('o corpo usa exatamente as variáveis cadastradas, cada uma uma vez', () => {
    for (const t of textual) {
      const used = [...t.body.matchAll(/\{\{([a-z0-9_]+)\}\}/g)].map((m) => m[1])
      expect(used.sort(), t.defaultName).toEqual(t.vars.map((x) => x.name).sort())
    }
  })

  it('os substitutos dos modelos que a Meta pôs em marketing são de utilidade e mantêm as variáveis', () => {
    const v2: Record<string, string[]> = {
      invite: ['nome', 'igreja', 'link'],
      reading_notice: ['primeiro_nome', 'leitura', 'culto', 'igreja', 'referencia', 'link'],
      schedule_change: ['primeiro_nome', 'mes', 'igreja', 'tarefas', 'link'],
      coordination_alert: ['nome', 'igreja', 'ocorrido', 'link'],
    }
    for (const [kind, vars] of Object.entries(v2)) {
      const t = TEMPLATES[kind as keyof typeof TEMPLATES]
      expect(t.category).toBe('UTILITY')
      expect(t.vars.map((x) => x.name)).toEqual(vars)
    }
  })
})

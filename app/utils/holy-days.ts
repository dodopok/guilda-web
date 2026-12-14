// Dias que pedem culto extra além dos domingos: Quarta-feira de Cinzas e o Tríduo.
// A fonte é o Liturgics (datas-chave do ano, quando a igreja está ligada); sem ele, a
// Páscoa sai do cálculo gregoriano, que é o que define todas essas datas.

export interface HolyDay { key: string, date: string, title: string }

const EXTRA: Record<string, { title: string, offset: number }> = {
  ash_wednesday: { title: 'Quarta-feira de Cinzas', offset: -46 },
  maundy_thursday: { title: 'Quinta-feira Santa', offset: -3 },
  good_friday: { title: 'Sexta-feira da Paixão', offset: -2 },
  holy_saturday: { title: 'Vigília Pascal', offset: -1 },
}

// Algoritmo de Meeus/Jones/Butcher.
export function easterDate(year: number) {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function addDays(date: string, n: number) {
  const t = new Date(`${date}T12:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

export function holyDays(year: number, fromLiturgics?: { key: string, date: string }[] | null): HolyDay[] {
  const easter = easterDate(year)
  return Object.entries(EXTRA).map(([key, def]) => ({
    key,
    title: def.title,
    date: fromLiturgics?.find((d) => d.key === key)?.date ?? addDays(easter, def.offset),
  }))
}

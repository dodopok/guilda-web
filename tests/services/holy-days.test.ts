import { describe, expect, it } from 'vitest'
import { easterDate, holyDays } from '../../app/utils/holy-days'

describe('dias de culto extra', () => {
  it('Páscoa e Semana Santa de 2027 e 2028', () => {
    expect(easterDate(2027)).toBe('2027-03-28')
    expect(easterDate(2028)).toBe('2028-04-16')
    const d = Object.fromEntries(holyDays(2027).map((x) => [x.key, x.date]))
    expect(d).toEqual({ ash_wednesday: '2027-02-10', maundy_thursday: '2027-03-25', good_friday: '2027-03-26', holy_saturday: '2027-03-27' })
  })

  it('usa a data do Liturgics quando vem', () => {
    const d = holyDays(2027, [{ key: 'ash_wednesday', date: '2027-02-10' }, { key: 'good_friday', date: '2027-03-26' }])
    expect(d.find((x) => x.key === 'good_friday')!.date).toBe('2027-03-26')
  })
})

import { expect, it } from 'vitest'
import { brazilStamp } from './dates.js'

it('marca o log com a data e a hora de Brasília', () => {
  expect(brazilStamp(new Date('2026-12-23T14:19:05.000Z'))).toBe('2026-12-23 11:19:05')
})

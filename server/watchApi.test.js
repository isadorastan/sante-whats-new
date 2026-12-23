import { expect, it } from 'vitest'
import { nextWatchAlert } from './watchApi.js'

it('avisa só quando a API cai ou volta', () => {
  expect(nextWatchAlert('up', false)).toBe('API caiu')
  expect(nextWatchAlert('down', false)).toBeNull()
  expect(nextWatchAlert('down', true)).toBe('API voltou')
  expect(nextWatchAlert('up', true)).toBeNull()
})

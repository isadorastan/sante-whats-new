import { expect, it } from 'vitest'
import { DisconnectReason } from '@whiskeysockets/baileys'
import { nextAfterClose } from './whatsappSessions.js'

it('tenta de novo poucas vezes e depois para', () => {
  expect(nextAfterClose(DisconnectReason.connectionClosed, 1)).toBe('retry')
  expect(nextAfterClose(DisconnectReason.timedOut, 3)).toBe('retry')
  expect(nextAfterClose(DisconnectReason.connectionClosed, 4)).toBe('stop')
})

it('não fica reconectando quando o WhatsApp recusa o cliente', () => {
  expect(nextAfterClose(405, 1)).toBe('bundled')
  expect(nextAfterClose(405, 2)).toBe('stop')
  expect(nextAfterClose(DisconnectReason.forbidden, 1)).toBe('stop')
  expect(nextAfterClose(DisconnectReason.connectionReplaced, 1)).toBe('stop')
})

it('apaga a sessão inválida uma vez e encerra no logout', () => {
  expect(nextAfterClose(DisconnectReason.badSession, 1)).toBe('reset')
  expect(nextAfterClose(DisconnectReason.badSession, 2)).toBe('stop')
  expect(nextAfterClose(DisconnectReason.loggedOut, 1)).toBe('logout')
})

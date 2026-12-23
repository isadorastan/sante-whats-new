import { expect, it } from 'vitest'
import { DisconnectReason } from '@whiskeysockets/baileys'
import { detachCurrentSocket, nextAfterClose, qrWindowClosed, shouldAlertWhatsApp } from './whatsappSessions.js'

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

it('reconecta quando o WhatsApp recusa uma confirmação', () => {
  expect(nextAfterClose(DisconnectReason.badSession, 1, 'Stream Errored (ack)')).toBe('retry')
  expect(nextAfterClose(DisconnectReason.badSession, 4, 'Stream Errored (ack)')).toBe('stop')
})

it('encerra o QR quando a lista acaba ou passam 2 minutos', () => {
  expect(qrWindowClosed('QR refs attempts ended', 1_000)).toBe(true)
  expect(qrWindowClosed('Connection was lost', 119_999)).toBe(false)
  expect(qrWindowClosed('Connection was lost', 120_000)).toBe(true)
})

it('avisa no Telegram só o status importante do WhatsApp', () => {
  expect(shouldAlertWhatsApp('conectado')).toBe(true)
  expect(shouldAlertWhatsApp('caiu')).toBe(true)
  expect(shouldAlertWhatsApp('parado')).toBe(true)
  expect(shouldAlertWhatsApp('desconectado')).toBe(true)
  expect(shouldAlertWhatsApp('credenciais')).toBe(true)
  expect(shouldAlertWhatsApp('qr')).toBe(true)
  expect(shouldAlertWhatsApp('logout')).toBe(true)
  expect(shouldAlertWhatsApp('reconectando')).toBe(false)
  expect(shouldAlertWhatsApp('abrindo')).toBe(false)
  expect(shouldAlertWhatsApp('evento')).toBe(false)
})

it('troca o socket encerrando o anterior', () => {
  const ended = []
  const session = {
    sock: { end: () => ended.push('primeiro') },
    generation: 4,
  }
  const generation = detachCurrentSocket(session)
  expect(generation).toBe(5)
  expect(session.sock).toBeNull()
  expect(ended).toEqual(['primeiro'])
  detachCurrentSocket(session)
  expect(session.generation).toBe(6)
})

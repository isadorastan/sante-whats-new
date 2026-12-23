import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { commandName, handleTelegramMessage, replyForCommand, whatsappStatusText } from './telegramBot.js'

const originalToken = process.env.TELEGRAM_BOT_TOKEN
const originalChat = process.env.TELEGRAM_CHAT_ID

beforeEach(() => {
  process.env.TELEGRAM_BOT_TOKEN = 'token-teste'
  process.env.TELEGRAM_CHAT_ID = '123'
})

afterEach(() => {
  vi.unstubAllGlobals()
  if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN
  else process.env.TELEGRAM_BOT_TOKEN = originalToken
  if (originalChat === undefined) delete process.env.TELEGRAM_CHAT_ID
  else process.env.TELEGRAM_CHAT_ID = originalChat
})

it('lê o comando mesmo com o nome do bot', () => {
  expect(commandName('/health')).toBe('health')
  expect(commandName('/whatsapp@ctfsante_bot')).toBe('whatsapp')
  expect(replyForCommand('/health')).toBe('API ok')
  expect(replyForCommand('/start')).toBe('Comandos: /health /whatsapp')
  expect(replyForCommand('oi')).toBeNull()
})

it('resume o status das sessões do WhatsApp', () => {
  expect(whatsappStatusText([])).toBe('WhatsApp: nenhuma sessão aberta')
  expect(
    whatsappStatusText([
      { userId: 'abc', status: 'connected', error: null },
      { userId: 'def', status: 'disconnected', error: 'O QR code expirou. Gere outro para conectar.' },
    ]),
  ).toBe(
    'WhatsApp user=abc status=conectado\nWhatsApp user=def status=desconectado motivo="O QR code expirou. Gere outro para conectar."',
  )
})

it('responde só o chat configurado', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)

  expect(await handleTelegramMessage({ chatId: '999', text: '/health' })).toBe(false)
  expect(fetchMock).not.toHaveBeenCalled()

  expect(await handleTelegramMessage({ chatId: '123', text: '/health' })).toBe(true)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const body = JSON.parse(String(fetchMock.mock.calls[0][1].body))
  expect(body.chat_id).toBe('123')
  expect(body.text).toMatch(/API ok$/)
})

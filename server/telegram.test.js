import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { notify, resetTelegramDedupe, telegramConfigured } from './telegram.js'

const originalToken = process.env.TELEGRAM_BOT_TOKEN
const originalChat = process.env.TELEGRAM_CHAT_ID

beforeEach(() => {
  resetTelegramDedupe()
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

it('não envia quando o Telegram não está configurado', async () => {
  delete process.env.TELEGRAM_BOT_TOKEN
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)

  expect(telegramConfigured()).toBe(false)
  expect(await notify('API no ar')).toBe(false)
  expect(fetchMock).not.toHaveBeenCalled()
})

it('envia a mensagem com a data de Brasília', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)

  expect(await notify('API no ar')).toBe(true)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const [url, init] = fetchMock.mock.calls[0]
  expect(String(url)).toBe('https://api.telegram.org/bottoken-teste/sendMessage')
  const body = JSON.parse(String(init.body))
  expect(body.chat_id).toBe('123')
  expect(body.text).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} API no ar$/)
})

it('não repete a mesma mensagem em menos de 2 minutos', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)

  expect(await notify('API caiu', 1_000)).toBe(true)
  expect(await notify('API caiu', 60_000)).toBe(false)
  expect(await notify('API caiu', 121_000)).toBe(true)
  expect(fetchMock).toHaveBeenCalledTimes(2)
})

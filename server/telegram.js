import { brazilStamp } from './dates.js'

const REPEAT_MS = 120_000
/** @type {Map<string, number>} */
const recent = new Map()

export function telegramConfigured() {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID)
}

/**
 * @param {string} text
 */
export async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) return false

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: `${brazilStamp()} ${text}`,
      }),
    })
    if (!res.ok) {
      console.error(`Telegram falhou status=${res.status}`)
      return false
    }
    return true
  } catch (err) {
    console.error('Telegram falhou', err)
    return false
  }
}

/**
 * @param {string} text
 * @param {number} [now]
 */
export async function notify(text, now = Date.now()) {
  if (!telegramConfigured()) return false

  const last = recent.get(text)
  if (last && now - last < REPEAT_MS) return false
  recent.set(text, now)

  const sent = await sendTelegram(text)
  if (!sent) recent.delete(text)
  return sent
}

export function resetTelegramDedupe() {
  recent.clear()
}

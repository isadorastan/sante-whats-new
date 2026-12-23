import { sendTelegram, telegramConfigured } from './telegram.js'
import { listWhatsAppSessions } from './whatsappSessions.js'

const STATUS_LABEL = {
  connected: 'conectado',
  qr: 'aguardando QR',
  initializing: 'conectando',
  disconnected: 'desconectado',
}

/** @param {string} text */
export function commandName(text) {
  const first = String(text ?? '')
    .trim()
    .split(/\s+/)[0]
    .toLowerCase()
  if (!first.startsWith('/')) return ''
  return first.slice(1).split('@')[0]
}

export function whatsappStatusText(sessions = listWhatsAppSessions()) {
  if (sessions.length === 0) return 'WhatsApp: nenhuma sessão aberta'
  return sessions
    .map((session) => {
      const label = STATUS_LABEL[session.status] ?? session.status
      const error = session.error ? ` motivo="${session.error}"` : ''
      return `WhatsApp user=${session.userId} status=${label}${error}`
    })
    .join('\n')
}

/** @param {string} text */
export function replyForCommand(text) {
  const command = commandName(text)
  if (command === 'health') return 'API ok'
  if (command === 'whatsapp') return whatsappStatusText()
  if (command === 'start' || command === 'help') return 'Comandos: /health /whatsapp'
  return null
}

/**
 * @param {{ chatId?: string | number, text?: string }} message
 */
export async function handleTelegramMessage(message) {
  if (String(message.chatId ?? '') !== String(process.env.TELEGRAM_CHAT_ID ?? '')) return false
  const reply = replyForCommand(message.text ?? '')
  if (!reply) return false
  return sendTelegram(reply)
}

async function telegramApi(method, params = {}) {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const url = new URL(`https://api.telegram.org/bot${token}/${method}`)
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value))
  }
  const res = await fetch(url)
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.ok) {
    throw new Error(`Telegram ${method} falhou`)
  }
  return data.result
}

export async function startTelegramBot() {
  if (!telegramConfigured()) return

  let offset = 0
  try {
    const pending = await telegramApi('getUpdates', { offset: -1, timeout: 0 })
    const last = pending?.at(-1)
    if (last?.update_id != null) offset = last.update_id + 1
  } catch (err) {
    console.error('Telegram comandos', err)
  }

  const loop = async () => {
    while (telegramConfigured()) {
      try {
        const updates = await telegramApi('getUpdates', { offset, timeout: 25 })
        for (const update of updates ?? []) {
          offset = update.update_id + 1
          const message = update.message
          if (!message) continue
          await handleTelegramMessage({
            chatId: message.chat?.id,
            text: message.text,
          })
        }
      } catch (err) {
        console.error('Telegram comandos', err)
        await new Promise((resolve) => setTimeout(resolve, 3_000))
      }
    }
  }

  void loop()
}

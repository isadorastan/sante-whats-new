import './loadEnv.js'

const token = process.env.TELEGRAM_BOT_TOKEN
if (!token) {
  console.error('Defina TELEGRAM_BOT_TOKEN em server/.env')
  process.exit(1)
}

const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`)
const data = await res.json()
if (!res.ok || !data.ok) {
  console.error('Não foi possível ler as mensagens do bot')
  process.exit(1)
}

const chatIds = []
for (const update of data.result ?? []) {
  const chat = update.message?.chat ?? update.my_chat_member?.chat
  if (chat?.id != null && !chatIds.includes(chat.id)) chatIds.push(chat.id)
}

if (chatIds.length === 0) {
  console.error('Nenhuma conversa encontrada. Abra t.me/ctfsante_bot e envie /start.')
  process.exit(1)
}

console.log(`TELEGRAM_CHAT_ID=${chatIds[chatIds.length - 1]}`)

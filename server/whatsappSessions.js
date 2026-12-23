import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pino from 'pino'
import qrcode from 'qrcode'
import { brazilStamp } from './dates.js'
import { toWhatsAppDigits } from './phone.js'
import { notify } from './telegram.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const AUTH_ROOT = path.join(__dirname, '.baileys')
const MIN_SEND_GAP_MS = 3_000
const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const logger = pino({ level: 'warn' })
const VERSION_WAIT_MS = 4_000
const QR_WAIT_MS = 25_000
const PAIRING_MS = 120_000
const MAX_RECONNECTS = 4
const QR_EXPIRED = 'O QR code expirou. Gere outro para conectar.'
/** @type {Map<string, Session>} */
const sessions = new Map()
/** @type {Promise<number[] | undefined> | null} */
let versionPromise = null
let useBundledVersion = false

/**
 * @typedef {object} Session
 * @property {string} userId
 * @property {string} dir
 * @property {'disconnected' | 'qr' | 'connected' | 'initializing'} status
 * @property {string | null} qr
 * @property {import('@whiskeysockets/baileys').WASocket | null} sock
 * @property {boolean} starting
 * @property {boolean} closing
 * @property {boolean} qrRequested
 * @property {Promise<void>} sendChain
 * @property {number} lastSentAt
 * @property {string | null} lastError
 * @property {number} attempts
 * @property {number} generation
 * @property {number} startedAt
 * @property {ReturnType<typeof setTimeout> | null} qrTimer
 * @property {ReturnType<typeof setTimeout> | null} reconnectTimer
 * @property {ReturnType<typeof setTimeout> | null} pairingTimer
 * @property {number} pairingStartedAt
 */

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function errorText(err) {
  const message = err instanceof Error ? err.message : String(err?.message || err || '')
  return message.replace(/\s+/g, ' ').slice(0, 200)
}

function stampLine(line) {
  return `${brazilStamp()} ${line}`
}

const WHATSAPP_ALERTS = new Set([
  'conectado',
  'caiu',
  'parado',
  'desconectado',
  'credenciais',
  'qr',
  'logout',
])

/** @param {string} event */
export function shouldAlertWhatsApp(event) {
  return WHATSAPP_ALERTS.has(event)
}

function waLog(userId, event, detail = '') {
  const line = stampLine(`WhatsApp ${event} user=${userId}${detail ? ` ${detail}` : ''}`)
  if (event === 'erro' || event === 'parado') console.error(line)
  else console.log(line)
  if (shouldAlertWhatsApp(event)) {
    void notify(`WhatsApp ${event} user=${userId}${detail ? ` ${detail}` : ''}`)
  }
}

function disconnectDetail(lastDisconnect) {
  const error = lastDisconnect?.error
  const code = error?.output?.statusCode
  const message = errorText(error)
  return `code=${code ?? 'sem-codigo'}${message ? ` motivo="${message}"` : ''}`
}

function credsAreRegistered(dir) {
  try {
    const raw = fs.readFileSync(path.join(dir, 'creds.json'), 'utf8')
    return JSON.parse(raw).registered === true
  } catch {
    return false
  }
}

function sessionDir(userId) {
  if (!USER_ID.test(userId)) {
    const error = new Error('Usuário inválido')
    error.status = 400
    throw error
  }
  return path.join(AUTH_ROOT, userId)
}

let loggedBundledVersion = false

function waVersion() {
  if (useBundledVersion) {
    if (!loggedBundledVersion) {
      loggedBundledVersion = true
      console.log(stampLine('WhatsApp versao source=embutida'))
    }
    return Promise.resolve(undefined)
  }
  if (!versionPromise) {
    const started = Date.now()
    let settled = false
    const fetched = fetchLatestBaileysVersion()
      .then((result) => {
        settled = true
        const version = result.isLatest ? result.version : undefined
        console.log(
          stampLine(
            `WhatsApp versao source=${result.isLatest ? 'github' : 'embutida'} version=${version ? version.join('.') : 'padrao'} em=${Date.now() - started}ms`,
          ),
        )
        return version
      })
      .catch((err) => {
        settled = true
        console.error(stampLine(`WhatsApp versao source=erro motivo="${errorText(err)}"`))
        return undefined
      })
    const timeout = delay(VERSION_WAIT_MS).then(() => {
      if (!settled) console.error(stampLine(`WhatsApp versao source=timeout em=${VERSION_WAIT_MS}ms`))
      return undefined
    })
    versionPromise = Promise.race([fetched, timeout])
  }
  return versionPromise
}

/** @param {number | undefined} code @param {number} attempts @param {string} [reason] */
export function nextAfterClose(code, attempts, reason = '') {
  if (code === DisconnectReason.loggedOut) return 'logout'
  if (code === DisconnectReason.forbidden || code === DisconnectReason.connectionReplaced) return 'stop'
  if (code === 405) return attempts > 1 ? 'stop' : 'bundled'
  // O Baileys numera Stream Errored (ack) como 500. O login continua válido.
  if (code === DisconnectReason.badSession && !String(reason).includes('Stream Errored (ack)')) {
    return attempts > 1 ? 'stop' : 'reset'
  }
  if (attempts >= MAX_RECONNECTS) return 'stop'
  return 'retry'
}

/** O pareamento pede QR de novo enquanto esta janela estiver aberta. */
export function qrWindowClosed(reason, elapsedMs) {
  if (String(reason).includes('QR refs attempts ended')) return true
  return elapsedMs >= PAIRING_MS
}

function createSlot(userId, dir) {
  return {
    userId,
    dir,
    status: 'disconnected',
    qr: null,
    sock: null,
    starting: false,
    closing: false,
    qrRequested: false,
    sendChain: Promise.resolve(),
    lastSentAt: 0,
    offlineTimer: null,
    lastError: null,
    attempts: 0,
    generation: 0,
    startedAt: 0,
    qrTimer: null,
    reconnectTimer: null,
    pairingTimer: null,
    pairingStartedAt: 0,
  }
}

function endSocket(sock) {
  if (!sock) return
  try {
    sock.end(undefined)
  } catch {
    // a sessão já pode ter caído
  }
}

/** Encerra o socket atual e invalida os eventos dele antes de abrir outro. */
export function detachCurrentSocket(session) {
  const previous = session.sock
  session.generation += 1
  session.sock = null
  endSocket(previous)
  return session.generation
}

const OFFLINE_PULSE_MS = 20_000

function stopOfflinePulse(session) {
  if (!session.offlineTimer) return
  clearInterval(session.offlineTimer)
  session.offlineTimer = null
}

function clearSessionTimers(session) {
  stopOfflinePulse(session)
  if (session.qrTimer) clearTimeout(session.qrTimer)
  if (session.reconnectTimer) clearTimeout(session.reconnectTimer)
  session.qrTimer = null
  session.reconnectTimer = null
}

function clearPairingDeadline(session) {
  if (session.pairingTimer) clearTimeout(session.pairingTimer)
  session.pairingTimer = null
  session.pairingStartedAt = 0
}

function armPairingDeadline(session) {
  if (session.pairingTimer) return
  session.pairingStartedAt = Date.now()
  session.pairingTimer = setTimeout(() => {
    session.pairingTimer = null
    if (session.closing || session.status === 'connected') return
    giveUp(session, QR_EXPIRED)
  }, PAIRING_MS)
}

function armQrWatch(session, sock, generation) {
  if (session.qrTimer) clearTimeout(session.qrTimer)
  session.qrTimer = setTimeout(() => {
    if (session.closing || session.generation !== generation || session.sock !== sock) return
    if (session.status === 'connected' || session.status === 'qr') return
    giveUp(session, 'O WhatsApp não gerou o QR code. Tente de novo.')
  }, QR_WAIT_MS)
}

function giveUp(session, message) {
  if (session.closing) return
  if (
    session.status === 'disconnected' &&
    !session.sock &&
    !session.starting &&
    !session.reconnectTimer &&
    !session.pairingTimer
  ) {
    return
  }
  clearSessionTimers(session)
  clearPairingDeadline(session)
  detachCurrentSocket(session)
  session.status = 'disconnected'
  session.qr = null
  session.qrRequested = false
  session.lastError = message
  session.starting = false
  waLog(session.userId, 'parado', `motivo="${message}"`)
}

async function markOffline(session) {
  const sock = session.sock
  if (!sock || session.status !== 'connected') return
  try {
    await sock.sendPresenceUpdate('unavailable')
  } catch {
    // a sessão pode cair no meio do aviso
  }
}

function startOfflinePulse(session) {
  stopOfflinePulse(session)
  void markOffline(session)
  session.offlineTimer = setInterval(() => {
    void markOffline(session)
  }, OFFLINE_PULSE_MS)
}

function publicStatus(session) {
  if (!session) return { status: 'disconnected', qr: null, error: null }
  return {
    status: session.status,
    qr: session.status === 'qr' ? session.qr : null,
    error: session.status === 'disconnected' ? session.lastError : null,
  }
}

export function getWhatsAppStatus(userId) {
  if (!USER_ID.test(userId)) return { status: 'disconnected', qr: null, error: null }
  return publicStatus(sessions.get(userId))
}

export function listWhatsAppSessions() {
  return [...sessions.values()].map((session) => ({
    userId: session.userId,
    status: session.status,
    error: session.status === 'disconnected' ? session.lastError : null,
  }))
}

export function isUserConnected(userId) {
  const session = sessions.get(userId)
  return Boolean(session && session.status === 'connected' && session.sock)
}

function enqueue(session, task) {
  const run = session.sendChain.then(
    () => paced(session, task),
    () => paced(session, task),
  )
  session.sendChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

async function paced(session, task) {
  const wait =
    session.lastSentAt === 0 ? 0 : MIN_SEND_GAP_MS - (Date.now() - session.lastSentAt)
  if (wait > 0) await delay(wait)
  try {
    return await task()
  } finally {
    session.lastSentAt = Date.now()
  }
}

function scheduleReconnect(session) {
  if (session.closing || session.reconnectTimer) return
  if (sessions.get(session.userId) !== session) return
  session.reconnectTimer = setTimeout(() => {
    session.reconnectTimer = null
    if (session.closing || sessions.get(session.userId) !== session) return
    void openSocket(session)
  }, 1500)
}

async function openSocket(session) {
  if (session.starting || session.closing) return
  session.starting = true
  clearSessionTimers(session)
  const generation = detachCurrentSocket(session)
  session.status = 'initializing'
  session.qr = null
  session.lastError = null
  session.startedAt = Date.now()
  const credFile = fs.existsSync(path.join(session.dir, 'creds.json'))
  waLog(session.userId, 'abrindo', `creds=${credFile ? 'sim' : 'nao'} tentativa=${session.attempts}`)
  try {
    fs.mkdirSync(session.dir, { recursive: true })
    const { state, saveCreds } = await useMultiFileAuthState(session.dir)
    const version = await waVersion()
    if (session.closing || session.generation !== generation) {
      waLog(session.userId, 'abertura', 'cancelada')
      return
    }
    waLog(
      session.userId,
      'socket',
      `version=${version ? version.join('.') : 'padrao'} registrada=${state.creds?.registered ? 'sim' : 'nao'}`,
    )
    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      logger,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      markOnlineOnConnect: false,
    })
    if (session.closing || session.generation !== generation) {
      waLog(session.userId, 'abertura', 'cancelada')
      try {
        sock.end(undefined)
      } catch {
        // a abertura foi substituída
      }
      return
    }
    session.sock = sock
    sock.ev.on('creds.update', saveCreds)
    sock.ev.on('connection.update', (update) => {
      if (session.sock !== sock || session.generation !== generation) return
      void onConnection(session, update)
    })
    armQrWatch(session, sock, generation)
  } catch (err) {
    waLog(session.userId, 'erro', `motivo="${errorText(err)}"`)
    if (session.generation !== generation) return
    session.status = 'disconnected'
    session.qr = null
    session.sock = null
    session.lastError = 'Não foi possível abrir o WhatsApp. Tente de novo.'
  } finally {
    session.starting = false
  }
}

async function onConnection(session, update) {
  if (session.closing) return
  const { connection, lastDisconnect, qr } = update
  if (session.qrRequested) {
    waLog(
      session.userId,
      'evento',
      `connection=${connection ?? '-'} qr=${qr ? 'sim' : 'nao'}${connection === 'close' ? ` ${disconnectDetail(lastDisconnect)}` : ''}`,
    )
  }
  if (qr && connection !== 'close') {
    const generation = session.generation
    session.attempts = 0
    if (session.qrTimer) clearTimeout(session.qrTimer)
    session.qrTimer = null
    session.status = 'qr'
    session.lastError = null
    armPairingDeadline(session)
    try {
      const image = await qrcode.toDataURL(qr)
      if (session.generation !== generation || session.closing) return
      session.qr = image
      waLog(session.userId, 'qr', 'pronto')
    } catch (err) {
      waLog(session.userId, 'erro', `qr motivo="${errorText(err)}"`)
      if (session.generation !== generation || session.closing) return
      giveUp(session, 'Não foi possível montar o QR code. Tente de novo.')
    }
    return
  }
  if (connection === 'open') {
    session.attempts = 0
    if (session.qrTimer) clearTimeout(session.qrTimer)
    session.qrTimer = null
    session.status = 'connected'
    session.qr = null
    session.qrRequested = false
    session.lastError = null
    clearPairingDeadline(session)
    waLog(session.userId, 'conectado')
    startOfflinePulse(session)
    return
  }
  if (connection !== 'close') return

  stopOfflinePulse(session)
  if (session.qrTimer) clearTimeout(session.qrTimer)
  session.qrTimer = null
  const code = lastDisconnect?.error?.output?.statusCode
  const reason = errorText(lastDisconnect?.error)
  const elapsed = session.pairingStartedAt ? Date.now() - session.pairingStartedAt : 0
  if (
    (session.status === 'qr' || session.pairingStartedAt) &&
    qrWindowClosed(reason, elapsed)
  ) {
    giveUp(session, QR_EXPIRED)
    return
  }
  const current = session.sock
  session.sock = null
  endSocket(current)
  session.qr = null
  if (session.closing || sessions.get(session.userId) !== session) {
    session.status = 'disconnected'
    return
  }

  session.attempts += 1
  const action = nextAfterClose(code, session.attempts, reason)
  waLog(session.userId, 'reconectando', `tentativa=${session.attempts} acao=${action} ${disconnectDetail(lastDisconnect)}`)
  if (action === 'logout') {
    clearSessionTimers(session)
    endSocket(session.sock)
    session.sock = null
    session.status = 'disconnected'
    session.lastError = null
    fs.rmSync(session.dir, { recursive: true, force: true })
    waLog(session.userId, 'desconectado', disconnectDetail(lastDisconnect))
    return
  }
  if (action === 'stop') {
    giveUp(session, 'O WhatsApp não gerou o QR code. Tente de novo.')
    return
  }
  if (action === 'reset') {
    waLog(session.userId, 'credenciais', 'apagadas')
    fs.rmSync(session.dir, { recursive: true, force: true })
    session.attempts = 0
  }

  if (action === 'bundled') {
    useBundledVersion = true
    versionPromise = null
  }
  session.status = 'initializing'
  scheduleReconnect(session)
}

export async function startWhatsApp(userId) {
  const dir = sessionDir(userId)
  let session = sessions.get(userId)
  if (session?.status === 'connected' && session.sock) {
    waLog(userId, 'inicio', 'ignorado=ja-conectado')
    return
  }
  if (session?.starting) {
    waLog(userId, 'inicio', 'ignorado=abrindo')
    return
  }
  if (session && (session.status === 'initializing' || session.status === 'qr')) {
    const stale =
      session.status === 'initializing' && Date.now() - session.startedAt > QR_WAIT_MS
    if (!stale) {
      waLog(userId, 'inicio', `ignorado=aguardando status=${session.status}`)
      return
    }
    waLog(userId, 'inicio', `substituindo status=${session.status}`)
  }
  if (!session) {
    session = createSlot(userId, dir)
    sessions.set(userId, session)
  }
  session.closing = false
  session.attempts = 0
  session.lastError = null
  session.qrRequested = true
  clearPairingDeadline(session)
  waLog(userId, 'inicio', 'pedido')
  await openSocket(session)
}

export async function logoutWhatsApp(userId) {
  const dir = sessionDir(userId)
  const session = sessions.get(userId)
  if (session) {
    session.closing = true
    session.generation += 1
    clearSessionTimers(session)
    clearPairingDeadline(session)
    session.status = 'disconnected'
    session.qr = null
    session.qrRequested = false
    try {
      await session.sock?.logout()
    } catch {
      // a sessão já pode ter caído
    }
    try {
      session.sock?.end(undefined)
    } catch {
      // ignore
    }
    session.sock = null
    sessions.delete(userId)
  }
  fs.rmSync(dir, { recursive: true, force: true })
  waLog(userId, 'logout', 'credenciais apagadas')
}

function logSend(userId, phone, ok, detail) {
  const line = stampLine(`envio ${ok ? 'ok' : 'erro'} user=${userId} phone=${phone}${detail ? ` — ${detail}` : ''}`)
  if (ok) console.log(line)
  else console.error(line)
}

export async function sendWhatsAppText(userId, phone, text) {
  const digits = toWhatsAppDigits(phone)
  const session = sessions.get(userId)
  if (!session || session.status !== 'connected' || !session.sock) {
    logSend(userId, digits, false, 'WhatsApp não conectado')
    const error = new Error('WhatsApp não conectado')
    error.status = 409
    throw error
  }

  return enqueue(session, async () => {
    const sock = session.sock
    if (!sock || session.status !== 'connected') {
      logSend(userId, digits, false, 'WhatsApp não conectado')
      const error = new Error('WhatsApp não conectado')
      error.status = 409
      throw error
    }

    let rows
    try {
      rows = await sock.onWhatsApp(digits)
    } catch (err) {
      throw logConnectionError(session, digits, err)
    }
    const hit = rows?.find((row) => row.exists && row.jid)
    if (!hit) {
      logSend(userId, digits, false, 'Número sem WhatsApp')
      const error = new Error('Número sem WhatsApp')
      error.status = 400
      throw error
    }

    try {
      await sock.sendMessage(hit.jid, { text })
      logSend(userId, digits, true)
      void markOffline(session)
    } catch (err) {
      throw logConnectionError(session, digits, err)
    }
  })
}

function logConnectionError(session, phone, err) {
  const wrapped = connectionError(session, err)
  const message = wrapped instanceof Error ? wrapped.message : 'Falha ao enviar mensagem'
  logSend(session.userId, phone, false, message)
  return wrapped
}

function connectionError(session, err) {
  const code = err?.output?.statusCode
  const dropped =
    code === DisconnectReason.connectionClosed ||
    code === DisconnectReason.connectionLost ||
    code === DisconnectReason.timedOut ||
    code === DisconnectReason.restartRequired
  if (!dropped) return err
  waLog(session.userId, 'caiu', `code=${code} motivo="${errorText(err)}"`)
  session.status = 'disconnected'
  session.qr = null
  if (!session.closing && sessions.get(session.userId) === session) {
    scheduleReconnect(session)
  }
  const error = new Error(
    'Conexão do WhatsApp caiu. Estamos reconectando — aguarde alguns segundos e tente de novo.',
  )
  error.status = 503
  return error
}

export async function restoreSavedSessions() {
  if (!fs.existsSync(AUTH_ROOT)) return
  const entries = fs.readdirSync(AUTH_ROOT, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory() || !USER_ID.test(entry.name)) continue
    const dir = path.join(AUTH_ROOT, entry.name)
    if (!fs.existsSync(path.join(dir, 'creds.json'))) continue
    if (!credsAreRegistered(dir)) {
      waLog(entry.name, 'restaurar', 'ignorado=sem-login')
      continue
    }
    if (sessions.has(entry.name)) continue
    const session = createSlot(entry.name, dir)
    sessions.set(entry.name, session)
    waLog(entry.name, 'restaurar', 'creds=sim')
    void openSocket(session)
  }
}

import './loadEnv.js'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { notify } from './telegram.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const STATE_PATH = path.join(__dirname, '.watch-api-state')
const HEALTH_URL =
  process.env.WATCH_HEALTH_URL || `http://127.0.0.1:${process.env.PORT || 3002}/health`

export function readWatchState(file = STATE_PATH) {
  try {
    const value = fs.readFileSync(file, 'utf8').trim()
    return value === 'down' ? 'down' : 'up'
  } catch {
    return 'up'
  }
}

export function writeWatchState(state, file = STATE_PATH) {
  fs.writeFileSync(file, state)
}

export async function probeHealth(url = HEALTH_URL) {
  try {
    const res = await fetch(url, { cache: 'no-store' })
    return res.ok
  } catch {
    return false
  }
}

/** @param {'up' | 'down'} previous @param {boolean} ok */
export function nextWatchAlert(previous, ok) {
  if (!ok && previous !== 'down') return 'API caiu'
  if (ok && previous === 'down') return 'API voltou'
  return null
}

export async function watchApi() {
  const ok = await probeHealth()
  const previous = readWatchState()
  const alert = nextWatchAlert(previous, ok)
  writeWatchState(ok ? 'up' : 'down')
  if (alert) await notify(alert)
  return { ok, alert }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectRun) {
  const result = await watchApi()
  if (!result.ok) process.exitCode = 1
}

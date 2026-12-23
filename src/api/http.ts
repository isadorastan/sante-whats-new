const TOKEN_KEY = 'sante-auth'
const REFRESH_KEY = 'sante-auth-refresh'

export function apiUrl(path: string) {
  const base = String(import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')
  return `${base}${path}`
}

type UnauthorizedHandler = () => void
type RefreshResult = 'ok' | 'invalid' | 'error'

let onUnauthorized: UnauthorizedHandler | null = null
let refreshInFlight: Promise<RefreshResult> | null = null

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_KEY)
}

export function hasSession() {
  return Boolean(getToken() || getRefreshToken())
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token)
}

export function setSession(token: string, refreshToken?: string | null) {
  setToken(token)
  if (refreshToken) localStorage.setItem(REFRESH_KEY, refreshToken)
  else localStorage.removeItem(REFRESH_KEY)
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(REFRESH_KEY)
}

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  onUnauthorized = handler
}

function send(input: string, init: RequestInit) {
  const headers = new Headers(init.headers)
  const token = getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  return fetch(apiUrl(input), {
    ...init,
    headers,
    cache: init.cache ?? 'no-store',
  })
}

async function refreshSession(): Promise<RefreshResult> {
  if (refreshInFlight) return refreshInFlight
  refreshInFlight = (async () => {
    const refreshToken = getRefreshToken()
    if (!refreshToken) return 'invalid'
    try {
      const res = await fetch(apiUrl('/api/auth/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
        cache: 'no-store',
      })
      const data = (await res.json().catch(() => null)) as {
        token?: string
        refreshToken?: string
      } | null
      if (!res.ok || !data?.token) return res.status >= 500 ? 'error' : 'invalid'
      setSession(data.token, data.refreshToken ?? refreshToken)
      return 'ok'
    } catch {
      return 'error'
    }
  })().finally(() => {
    refreshInFlight = null
  })
  return refreshInFlight
}

function endSession() {
  clearToken()
  onUnauthorized?.()
}

export async function apiFetch(input: string, init: RequestInit = {}) {
  const res = await send(input, init)
  if (res.status !== 401) return res

  const refreshed = await refreshSession()
  if (refreshed === 'ok') {
    const retry = await send(input, init)
    if (retry.status === 401) endSession()
    return retry
  }
  if (refreshed === 'invalid') endSession()
  return res
}

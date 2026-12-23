import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  apiFetch,
  clearToken,
  getRefreshToken,
  getToken,
  setSession,
  setUnauthorizedHandler,
} from './http'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  localStorage.clear()
  setUnauthorizedHandler(null)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('renova a sessão e repete o salvamento quando o token venceu', async () => {
  setSession('token-velho', 'refresh-velho')
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/api/auth/refresh')) {
      expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: 'refresh-velho' })
      return json({ token: 'token-novo', refreshToken: 'refresh-novo' })
    }
    const auth = new Headers(init?.headers).get('Authorization')
    if (auth === 'Bearer token-velho') return json({ error: 'Não autenticado' }, 401)
    if (auth === 'Bearer token-novo') return json({ ok: true })
    return json({ error: 'Não autenticado' }, 401)
  })
  vi.stubGlobal('fetch', fetchMock)

  const res = await apiFetch('/api/class/workouts', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: 'Agachamento 5x5' }),
  })

  expect(res.ok).toBe(true)
  expect(getToken()).toBe('token-novo')
  expect(getRefreshToken()).toBe('refresh-novo')
  expect(fetchMock).toHaveBeenCalledTimes(3)
})

it('pede login só quando a renovação também falha', async () => {
  setSession('token-velho', 'refresh-velho')
  const onUnauthorized = vi.fn()
  setUnauthorizedHandler(onUnauthorized)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/auth/refresh')) {
        return json({ error: 'Não autenticado' }, 401)
      }
      return json({ error: 'Não autenticado' }, 401)
    }),
  )

  const res = await apiFetch('/api/class/workouts')
  expect(res.status).toBe(401)
  expect(getToken()).toBeNull()
  expect(getRefreshToken()).toBeNull()
  expect(onUnauthorized).toHaveBeenCalledTimes(1)
})

it('mantém a sessão se a renovação cair por falha de rede', async () => {
  setSession('token-velho', 'refresh-velho')
  const onUnauthorized = vi.fn()
  setUnauthorizedHandler(onUnauthorized)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/auth/refresh')) throw new Error('offline')
      return json({ error: 'Não autenticado' }, 401)
    }),
  )

  const res = await apiFetch('/api/class/workouts')
  expect(res.status).toBe(401)
  expect(getToken()).toBe('token-velho')
  expect(getRefreshToken()).toBe('refresh-velho')
  expect(onUnauthorized).not.toHaveBeenCalled()
})

it('usa uma renovação só quando duas chamadas vencem juntas', async () => {
  setSession('token-velho', 'refresh-velho')
  let refreshCalls = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/auth/refresh')) {
        refreshCalls += 1
        await new Promise((resolve) => setTimeout(resolve, 20))
        return json({ token: 'token-novo', refreshToken: 'refresh-novo' })
      }
      const auth = new Headers(init?.headers).get('Authorization')
      if (auth === 'Bearer token-novo') return json({ ok: true })
      return json({ error: 'Não autenticado' }, 401)
    }),
  )

  const [first, second] = await Promise.all([
    apiFetch('/api/class/workouts'),
    apiFetch('/api/auth/me'),
  ])
  expect(first.ok).toBe(true)
  expect(second.ok).toBe(true)
  expect(refreshCalls).toBe(1)
})

it('apaga o refresh no logout', () => {
  setSession('token', 'refresh')
  clearToken()
  expect(getToken()).toBeNull()
  expect(getRefreshToken()).toBeNull()
})

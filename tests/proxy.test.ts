import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }))
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { getUser } }) }))
import { proxy } from '@/proxy'
describe('route protection', () => {
  beforeEach(() => {
    getUser.mockReset()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key'
  })
  it.each(['/accounts','/projects/private.name','/login-lookalike'])('protects %s anonymously', async (path) => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await proxy(new NextRequest('http://localhost'+path))).headers.get('location')).toBe('http://localhost/login')
  })
  it('fails closed if auth throws', async () => {
    getUser.mockRejectedValue(new Error('QA auth unavailable'))
    const response = await proxy(new NextRequest('http://localhost/accounts'))
    expect(response.headers.get('location')).toBe('http://localhost/login')
  })
  it.each([
    '/manifest.json',
    '/icon.svg',
    '/api/mcp',
    '/.well-known/oauth-protected-resource',
  ])(
    'allows %s without redirecting to login',
    async (publicPath) => {
      getUser.mockResolvedValue({ data: { user: null } })
      const response = await proxy(new NextRequest('http://localhost' + publicPath))
      expect(response.headers.get('location')).toBeNull()
    }
  )
  it('preserves next query param for oauth consent route when unauthenticated', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const response = await proxy(new NextRequest('http://localhost/auth/oauth/consent?authorization_id=req-123'))
    expect(response.headers.get('location')).toBe(
      'http://localhost/login?next=%2Fauth%2Foauth%2Fconsent%3Fauthorization_id%3Dreq-123'
    )
  })
  it('redirects authenticated visitor on /login to /today', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const response = await proxy(new NextRequest('http://localhost/login'))
    expect(response.headers.get('location')).toBe('http://localhost/today')
  })
})

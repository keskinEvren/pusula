import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

function buildLoginRedirectUrl(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  const url = request.nextUrl.clone()
  url.pathname = '/login'
  url.search = ''
  if (pathname.startsWith('/auth/oauth/')) {
    url.searchParams.set('next', `${pathname}${search}`)
  }
  return url
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Service worker, public assets, cron routes, MCP endpoint and OAuth discovery bypass cookie-based auth
  const isPublicFile = pathname === '/manifest.json' || pathname === '/icon.svg' || pathname === '/sw.js' || pathname.startsWith('/_next/')
  const isCronRoute = pathname.startsWith('/api/cron/')
  const isBearerMcpOrDiscovery = pathname === '/api/mcp' || pathname.startsWith('/.well-known/')

  if (isPublicFile || isCronRoute || isBearerMcpOrDiscovery) {
    return NextResponse.next({
      request,
    })
  }

  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!supabaseUrl || !supabaseKey) {
    console.error('Missing Supabase environment variables. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local.')
    return NextResponse.redirect(buildLoginRedirectUrl(request))
  }

  try {
    const supabase = createServerClient(supabaseUrl, supabaseKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options?: CookieOptions }>) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    })

    const {
      data: { user },
    } = await supabase.auth.getUser()

    // Protected routes check
    const isAuthRoute = pathname === '/login' || pathname === '/signup' || pathname === '/auth/callback'

    if (!user && !isAuthRoute) {
      const redirectResponse = NextResponse.redirect(buildLoginRedirectUrl(request))
      supabaseResponse.cookies.getAll().forEach((cookie) => {
        redirectResponse.cookies.set(cookie.name, cookie.value, cookie)
      })
      return redirectResponse
    }

    if (user && isAuthRoute && !pathname.startsWith('/auth/callback')) {
      const url = request.nextUrl.clone()
      url.pathname = '/'
      const redirectResponse = NextResponse.redirect(url)
      supabaseResponse.cookies.getAll().forEach((cookie) => {
        redirectResponse.cookies.set(cookie.name, cookie.value, cookie)
      })
      return redirectResponse
    }
  } catch (err) {
    console.error('Proxy auth error:', err)
    if (
      pathname !== '/login' &&
      pathname !== '/signup' &&
      pathname !== '/auth/callback' &&
      pathname !== '/manifest.json' &&
      pathname !== '/sw.js' &&
      !pathname.startsWith('/api/cron/') &&
      pathname !== '/api/mcp' &&
      !pathname.startsWith('/.well-known/')
    ) {
      const url = request.nextUrl.clone()
      url.pathname = '/login'
      url.search = ''
      return NextResponse.redirect(url)
    }
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}

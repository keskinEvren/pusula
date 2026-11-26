import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

function getAppBaseUrl(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  const url = new URL(request.url)
  return `${url.protocol}//${url.host}`
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}

export async function GET(request: Request) {
  const appUrl = getAppBaseUrl(request)
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '')

  if (!supabaseUrl) {
    return NextResponse.json(
      { error: 'NEXT_PUBLIC_SUPABASE_URL tanımlı değil.' },
      { status: 500, headers: CORS_HEADERS }
    )
  }

  return NextResponse.json(
    {
      resource: `${appUrl}/api/mcp`,
      authorization_servers: [`${supabaseUrl}/auth/v1`],
      bearer_methods_supported: ['header'],
      scopes_supported: ['read', 'write:life', 'write:finance'],
      resource_documentation: `${appUrl}/settings`,
    },
    { headers: CORS_HEADERS }
  )
}

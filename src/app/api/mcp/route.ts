import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { authenticateMcpRequest } from '@/lib/mcp/auth'
import { createPusulaMcpServer } from '@/lib/mcp/server'

export const dynamic = 'force-dynamic'

function getCorsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, Mcp-Session-Id, Last-Event-ID',
  }
}

function getAppBaseUrl(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  const url = new URL(request.url)
  return `${url.protocol}//${url.host}`
}

function buildAuthErrorResponse(request: Request, status: 401 | 403 | 429 | 500, message: string) {
  const headers: Record<string, string> = {
    ...getCorsHeaders(),
    'Content-Type': 'application/json',
  }

  if (status === 401) {
    const resourceMetadataUrl = `${getAppBaseUrl(request)}/.well-known/oauth-protected-resource`
    headers['WWW-Authenticate'] = `Bearer resource_metadata="${resourceMetadataUrl}"`
  }

  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: {
        code: status === 401 ? -32001 : -32000,
        message,
      },
      id: null,
    }),
    { status, headers }
  )
}

async function handleMcpRequest(request: Request) {
  const authResult = await authenticateMcpRequest(request)
  if (!authResult.ok) {
    return buildAuthErrorResponse(request, authResult.status, authResult.error)
  }

  const server = createPusulaMcpServer(authResult.ctx)
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })

  try {
    await server.connect(transport)
    const response = await transport.handleRequest(request)
    const mergedHeaders = new Headers(response.headers)
    for (const [k, v] of Object.entries(getCorsHeaders())) {
      mergedHeaders.set(k, v)
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: mergedHeaders,
    })
  } finally {
    await server.close().catch(() => undefined)
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: getCorsHeaders() })
}

export async function POST(request: Request) {
  return handleMcpRequest(request)
}

export async function GET(request: Request) {
  return handleMcpRequest(request)
}

export async function DELETE(request: Request) {
  return handleMcpRequest(request)
}

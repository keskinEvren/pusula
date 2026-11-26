import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { McpAuthContext } from './types'
import { registerReadTools } from './tools/read-tools'
import { registerLifeWriteTools } from './tools/life-write-tools'
import { registerFinanceTools } from './tools/finance-tools'

export function createPusulaMcpServer(ctx: McpAuthContext): McpServer {
  const server = new McpServer(
    {
      name: 'pusula-mcp',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
      instructions:
        'Pusula Kişisel Yönetim & Finans MCP Sunucusu. Şifre kasası (credentials) erişime tamamen kapalıdır. ' +
        'Finansal yazma işlemleri atomik veritabanı RPC kurallarıyla korunur; büyük veya belirsiz işlemlerde kullanıcıdan onay/netleştirme isteyin.',
    }
  )

  registerReadTools(server, ctx)
  registerLifeWriteTools(server, ctx)
  registerFinanceTools(server, ctx)

  return server
}

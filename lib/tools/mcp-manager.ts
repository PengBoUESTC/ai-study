import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse'
import { Client } from '@modelcontextprotocol/sdk/client'
import { tool, jsonSchema, type ToolSet } from 'ai'
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path'

interface McpStdioConfig {
  name: string;
  type: 'stdio';
  command: string;
  args: string[];
  env?: Record<string, string>;
}

interface McpHttpConfig {
  name: string;
  type: 'http';
  url: string;
  headers?: Record<string, string>;
}

interface McpSseConfig {
  name: string;
  type: 'sse';
  url: string;
  headers?: Record<string, string>;
}

export type McpServerConfig = McpStdioConfig | McpHttpConfig | McpSseConfig

/**
 * 旧格式兼容：无 type 但含 command 字段的配置归一化为 stdio 类型。
 * 新格式请显式携带 type: 'stdio' | 'http' | 'sse'。
 */
function normalizeConfig(config: McpServerConfig): McpServerConfig {
  const record = config as unknown as Record<string, unknown>
  if (!record.type && typeof record.command === 'string') {
    return { ...(config as McpStdioConfig), type: 'stdio' }
  }
  return config
}

export const getMcpBase = () => {
  const base = resolve(dirname(fileURLToPath(import.meta.url)), '../../packages/mcps/dist')
  console.log('mcp base url = ', base)
  return base
}
export class McpManager {
  private clients: Map<string, Client> = new Map();
  private connectStatus: Map<string, 'connecting' | 'connected' | 'disconnected' | 'error'> = new Map();
  private configs: Map<string, McpServerConfig> = new Map();

  allTools: ToolSet = {}

  private createClient() {
    return new Client(
      { name: 'my-agent-app', version: '1.0.0' },
      { capabilities: {} }
    )
  }

  async connect(rawConfig: McpServerConfig) {
    const config = normalizeConfig(rawConfig)
    // 缓存启动配置（同名重连时覆盖更新），断开后仍保留以便快速重连
    this.configs.set(config.name, config)

    this.connectStatus.set(config.name, 'connecting')

    try {
      if (config.type === 'stdio') {
        await this.connectStdio(config)
      } else if (config.type === 'http') {
        await this.connectHttp(config)
      } else {
        await this.connectSse(config)
      }
    } catch (err) {
      this.connectStatus.set(config.name, 'error')
      throw err
    }

    this.connectStatus.set(config.name, 'connected')
    console.log(`已连接 MCP Server: ${config.name}`);

    return this.clients.get(config.name)!
  }

  private async connectStdio(config: McpStdioConfig) {
    const client = this.createClient()
    const transport = new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: config.env
    })
    await client.connect(transport)
    this.clients.set(config.name, client)
  }

  private async connectHttp(config: McpHttpConfig) {
    try {
      const client = this.createClient()
      const transport = new StreamableHTTPClientTransport(
        new URL(config.url),
        config.headers ? { requestInit: { headers: config.headers } } : undefined
      )
      await client.connect(transport)
      this.clients.set(config.name, client)
    } catch (httpErr) {
      // http 连接失败时自动降级尝试 SSE（部分旧服务仅支持 SSE 传输）
      console.warn(`MCP Server ${config.name} Streamable HTTP 连接失败，尝试降级为 SSE:`, httpErr)
      try {
        await this.connectSse({ ...config, type: 'sse' })
        console.log(`MCP Server ${config.name} 已降级为 SSE 连接`)
      } catch (sseErr) {
        throw new Error(
          `Streamable HTTP 与 SSE 均连接失败：HTTP: ${httpErr instanceof Error ? httpErr.message : String(httpErr)}；SSE: ${sseErr instanceof Error ? sseErr.message : String(sseErr)}`
        )
      }
    }
  }

  private async connectSse(config: McpSseConfig) {
    const client = this.createClient()
    const transport = new SSEClientTransport(
      new URL(config.url),
      config.headers ? { requestInit: { headers: config.headers } } : undefined
    )
    await client.connect(transport)
    this.clients.set(config.name, client)
  }

  getConnectStatus() {
    return this.connectStatus
  }

  getConfigs() {
    return this.configs
  }

  disconnect(name: string) {
    const client = this.clients.get(name)
    if (!client) return
    client?.close()
    this.clients.delete(name)
    this.connectStatus.set(name, 'disconnected')
    // 保留 configs 中的启动配置，便于断开后快速重连
    console.log(`已断开 MCP Server: ${name}`); 
  }

  async getAllTools() {
    for(const [serverName, client] of this.clients) {
      if (this.connectStatus.get(serverName) !== 'connected') return

      const { tools: curTools } = await client.listTools()
      for(const curTool of curTools) {
        const toolsName = `${serverName}_${curTool.name}`
        
        this.allTools[toolsName] = tool({
          description: curTool.description || '',
          inputSchema: jsonSchema(curTool.inputSchema),
          execute: async (args) => {
            const result = await client.callTool({
              name: curTool.name,
              arguments: args
            })
            const content = (result.content ?? []) as Array<{ type: string; text?: string }> ;
            const textContent = content
              .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
              .map(c => c.text)
              .join('\n');
            return textContent
          }
        })
      }
    }

    return this.allTools
  }
}

export const callTool = async (client: Client, toolName: string, args: Record<string, unknown>) => {
  const result = await client.callTool({ name: toolName, arguments: args })

  return result
}

export const mcpManager = new McpManager()
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio'
import { Client } from '@modelcontextprotocol/sdk/client'
import { tool, jsonSchema, type ToolSet } from 'ai'
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path'

interface McpServerConfig {
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export const getMcpBase = () => {
  const base = resolve(dirname(fileURLToPath(import.meta.url)), '../../packages/mcps/dist')
  console.log('mcp base url = ', base)
  return base
}
export class McpManager {
  private clients: Map<string, Client> = new Map();
  allTools: ToolSet = {}

  async connect(config: McpServerConfig) {
    const client = new Client(
      { name: 'my-agent-app', version: '1.0.0' },
      { capabilities: {} }
    )

    const stdio = new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: config.env
    })
    await client.connect(stdio)

    this.clients.set(config.name, client)
    console.log(`已连接 MCP Server: ${config.name}`);

    return client
  }

  disconnect(name: string) {
    const client = this.clients.get(name)
    client?.close()
    this.clients.delete(name)
    console.log(`已断开 MCP Server: ${name}`);
  }

  async getAllTools() {
    for(const [serverName, client] of this.clients) {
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
            const content = (result.content ?? []) as Array<{ type: string; text?: string }>;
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
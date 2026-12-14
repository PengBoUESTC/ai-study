import { mcpManager } from "@/lib/tools/mcp-manager";
import z from "zod";

const McpAddSchema = z.object({
  name: z.string().describe('mcp 服务名'),
  command: z.string().describe('启动方式'),
  args: z.array(z.string())
})

export const POST = async (req: Request) => {
  const body = await req.json(); // 客户端 useChat 发来的是 UI 消息（含 parts）

  const { data, error, success } = McpAddSchema.safeParse(body)

  if (!success) {
    return  new Response(
      JSON.stringify({ error: "Invalid request", details: error }),
      { status: 400 }
    );
  }

  const { name, command, args } = data
  try {
    await mcpManager.connect({
      command,
      name,
      args
    })
  } catch (err) {
    console.error(`连接 MCP Server 失败: ${name}`, err);
    return Response.json(
      { success: false, error: err instanceof Error ? err.message : "连接 MCP 服务失败" },
      { status: 500 }
    );
  }

  return Response.json({ success: true });
}

export const GET = () => {
  const connectStatus = mcpManager.getConnectStatus()
  const configs = mcpManager.getConfigs()

  // Map 无法被 JSON.stringify 序列化（会得到 {}），需转为普通对象/数组
  return Response.json({
    servers: Object.fromEntries(connectStatus),
    configs: Array.from(configs.values()).map(({ name, command, args }) => ({ name, command, args }))
  })
}

export const DELETE = async (req: Request) => {
  const { serverId } = await req.json();

  mcpManager.disconnect(serverId)
  return Response.json({ success: true });
}
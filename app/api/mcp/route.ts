import { mcpManager, type McpServerConfig } from "@/lib/tools/mcp-manager";
import z from "zod";

const StdioSchema = z.object({
  type: z.literal("stdio").optional(),
  command: z.string({ message: "缺少启动命令 command" }).describe("启动方式"),
  args: z.array(z.string(), { message: "args 必须是字符串数组" }).describe("启动参数"),
  env: z.record(z.string(), z.string()).optional().describe("环境变量"),
});

const HttpSchema = z.object({
  type: z.literal("http"),
  url: z.string().url("url 必须是合法地址").describe("服务地址"),
  headers: z.record(z.string(), z.string()).optional().describe("请求头"),
});

const SseSchema = z.object({
  type: z.literal("sse"),
  url: z.string().url("url 必须是合法地址").describe("服务地址"),
  headers: z.record(z.string(), z.string()).optional().describe("请求头"),
});

// http / sse 必须显式携带 type；无 type 但含 command/args 的旧格式视为 stdio
const McpServerSchema = z.union([HttpSchema, SseSchema, StdioSchema]);

const McpAddSchema = z.object({
  mcpServers: z.record(z.string(), McpServerSchema).describe("MCP 服务配置集合"),
});

export const POST = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json(
      { success: false, error: "请求体不是合法 JSON" },
      { status: 400 }
    );
  }

  const { data, error, success } = McpAddSchema.safeParse(body);

  if (!success) {
    return new Response(
      JSON.stringify({ success: false, error: "请求格式不正确", details: error }),
      { status: 400 }
    );
  }

  // 逐个连接，部分失败时汇总返回具体哪个服务失败及原因
  const errors: Array<{ name: string; error: string }> = [];
  for (const [name, serverConfig] of Object.entries(data.mcpServers)) {
    try {
      let config: McpServerConfig;
      if (serverConfig.type === "http" || serverConfig.type === "sse") {
        config = { name, type: serverConfig.type, url: serverConfig.url, ...(serverConfig.headers !== undefined ? { headers: serverConfig.headers } : {}) };
      } else {
        // stdio：旧格式（无 type）也显式归一化为 'stdio'
        config = { name, type: "stdio", command: serverConfig.command, args: serverConfig.args, ...(serverConfig.env !== undefined ? { env: serverConfig.env } : {}) };
      }
      await mcpManager.connect(config);
    } catch (err) {
      console.error(`连接 MCP Server 失败: ${name}`, err);
      errors.push({
        name,
        error: err instanceof Error ? err.message : "连接 MCP 服务失败",
      });
    }
  }

  if (errors.length > 0) {
    const summary = errors.map((e) => `${e.name}: ${e.error}`).join("；");
    return Response.json(
      { success: false, errors, error: `部分服务连接失败：${summary}` },
      { status: 500 }
    );
  }

  return Response.json({ success: true });
};

export const GET = () => {
  const connectStatus = mcpManager.getConnectStatus();
  const configs = mcpManager.getConfigs();

  // Map 无法被 JSON.stringify 序列化（会得到 {}），需转为普通对象/数组。
  // 直接返回完整配置对象（含 type/url/headers），保证 http/sse 配置重连时信息完整
  return Response.json({
    servers: Object.fromEntries(connectStatus),
    configs: Array.from(configs.values()),
  });
};

export const DELETE = async (req: Request) => {
  const { serverId } = await req.json();

  mcpManager.disconnect(serverId);
  return Response.json({ success: true });
};
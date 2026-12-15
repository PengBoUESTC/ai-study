"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type McpServerStatus = "connecting" | "connected" | "disconnected" | "error";
type McpServerType = "stdio" | "http" | "sse";

interface McpServerInfo {
  name: string;
  status: McpServerStatus;
}

/** 与后端 McpStdioConfig | McpHttpConfig | McpSseConfig 联合类型对应（type 可选，兼容旧格式） */
interface McpServerConfig {
  name: string;
  type?: McpServerType;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

interface StdioEntry {
  type?: "stdio";
  command: string;
  args: string[];
  env?: Record<string, string>;
}

interface RemoteEntry {
  type: "http" | "sse";
  url: string;
  headers?: Record<string, string>;
}

type ServerEntry = StdioEntry | RemoteEntry;

interface ParsedServers {
  mcpServers: Record<string, ServerEntry>;
}

const STATUS_LABELS: Record<McpServerStatus, string> = {
  connecting: "连接中",
  connected: "已连接",
  disconnected: "已断开",
  error: "错误",
};

const STATUS_STYLES: Record<McpServerStatus, string> = {
  connecting: "text-yellow-600 bg-yellow-50 border-yellow-200",
  connected: "text-green-600 bg-green-50 border-green-200",
  disconnected: "text-gray-500 bg-gray-50 border-gray-200",
  error: "text-red-600 bg-red-50 border-red-200",
};

const STATUS_DOTS: Record<McpServerStatus, string> = {
  connecting: "bg-yellow-500 animate-pulse",
  connected: "bg-green-500",
  disconnected: "bg-gray-400",
  error: "bg-red-500",
};

const TYPE_LABELS: Record<McpServerType, string> = {
  stdio: "stdio",
  http: "HTTP",
  sse: "SSE",
};

const JSON_PLACEHOLDER = `{
  "mcpServers": {
    "weather": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-weather"],
      "env": { "API_KEY": "xxx" }
    },
    "remote-http": {
      "type": "http",
      "url": "http://localhost:3001/mcp",
      "headers": { "Authorization": "Bearer xxx" }
    },
    "remote-sse": {
      "type": "sse",
      "url": "http://localhost:3002/sse"
    }
  }
}`;

/** 获取服务的接入类型（无 type 视为 stdio，与后端归一化逻辑一致） */
function getEntryType(entry: Record<string, unknown>): McpServerType {
  return (entry.type as McpServerType | undefined) ?? "stdio";
}

/**
 * 校验单个服务配置对象的结构，返回中文错误提示或 null。
 * 支持 stdio（无 type 时兼容旧格式）/ http / sse 三种接入方式。
 */
function validateServerEntry(
  name: string,
  entry: unknown
): string | null {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return `服务 "${name}" 的配置必须是对象`;
  }
  const record = entry as Record<string, unknown>;

  if (record.type !== undefined && record.type !== null) {
    if (typeof record.type !== "string" || !["stdio", "http", "sse"].includes(record.type)) {
      return `服务 "${name}" 的 type 仅支持 stdio / http / sse`;
    }
  }

  const type = getEntryType(record);

  if (type === "http" || type === "sse") {
    if (typeof record.url !== "string" || !record.url.trim()) {
      return `服务 "${name}" 缺少服务地址 url（非空字符串）`;
    }
    if (!/^https?:\/\//.test(record.url.trim())) {
      return `服务 "${name}" 的 url 必须以 http:// 或 https:// 开头`;
    }
    if (isInvalidStringRecord(record.headers)) {
      return `服务 "${name}" 的 headers 必须是字符串键值对对象`;
    }
    return null;
  }

  // stdio（含无 type 的旧格式）
  if (typeof record.command !== "string" || !record.command.trim()) {
    return `服务 "${name}" 缺少启动命令 command（非空字符串）`;
  }
  if (!Array.isArray(record.args)) {
    return `服务 "${name}" 的 args 必须是字符串数组`;
  }
  if (record.args.some((arg) => typeof arg !== "string")) {
    return `服务 "${name}" 的 args 数组中存在非字符串元素`;
  }
  if (isInvalidStringRecord(record.env)) {
    return `服务 "${name}" 的 env 必须是字符串键值对对象`;
  }
  return null;
}

/** 判断 value 是否为"存在但不是字符串键值对对象" */
function isInvalidStringRecord(value: unknown): boolean {
  return (
    value !== undefined &&
    (typeof value !== "object" ||
      value === null ||
      Array.isArray(value) ||
      Object.values(value as Record<string, unknown>).some(
        (v) => typeof v !== "string"
      ))
  );
}

/**
 * 解析录入的 JSON 文本：
 * - 支持 { mcpServers: { ... } } 标准结构
 * - 兼容直接录入单个/多个服务对象 { "weather": { ... } }
 * 返回解析结果（成功时含服务集合）或中文错误信息。
 */
function parseMcpJson(text: string): { data?: ParsedServers; error?: string } {
  const trimmed = text.trim();
  if (!trimmed) {
    return { error: "请输入 JSON 配置" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      error: `JSON 语法错误：${err instanceof Error ? err.message : "无法解析"}`,
    };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { error: "JSON 顶层必须是对象，如 { \"mcpServers\": { ... } }" };
  }

  const root = parsed as Record<string, unknown>;
  let serversRecord: Record<string, unknown> | undefined;

  if ("mcpServers" in root) {
    const mcpServers = root.mcpServers;
    if (
      typeof mcpServers !== "object" ||
      mcpServers === null ||
      Array.isArray(mcpServers)
    ) {
      return { error: "mcpServers 必须是对象，如 { \"weather\": { ... } }" };
    }
    serversRecord = mcpServers as Record<string, unknown>;
  } else {
    // 兼容直接录入服务对象：所有顶层键的值都形如服务配置时视为服务集合
    serversRecord = root;
  }

  const entries = Object.entries(serversRecord);
  if (entries.length === 0) {
    return { error: "未识别到任何服务配置，请检查 JSON 结构" };
  }

  for (const [name, entry] of entries) {
    const entryError = validateServerEntry(name, entry);
    if (entryError) return { error: entryError };
  }

  const mcpServers: ParsedServers["mcpServers"] = {};
  for (const [name, entry] of entries) {
    const record = entry as Record<string, unknown>;
    if (getEntryType(record) === "http" || getEntryType(record) === "sse") {
      const remote = record as unknown as RemoteEntry;
      mcpServers[name] = {
        type: remote.type,
        url: remote.url,
        ...(remote.headers !== undefined ? { headers: remote.headers } : {}),
      };
    } else {
      const stdio = record as unknown as StdioEntry;
      mcpServers[name] = {
        type: "stdio",
        command: stdio.command,
        args: stdio.args,
        ...(stdio.env !== undefined ? { env: stdio.env } : {}),
      };
    }
  }

  return { data: { mcpServers } };
}

/** 根据缓存的完整配置构造重连 payload（与新后端格式保持一致） */
function buildReconnectPayload(config: McpServerConfig) {
  if (config.type === "http" || config.type === "sse") {
    return {
      type: config.type,
      url: config.url ?? "",
      ...(config.headers !== undefined ? { headers: config.headers } : {}),
    };
  }
  return {
    type: "stdio" as const,
    command: config.command ?? "",
    args: config.args ?? [],
    ...(config.env !== undefined ? { env: config.env } : {}),
  };
}

export function McpManager() {
  const [servers, setServers] = useState<McpServerInfo[]>([]);
  const [configs, setConfigs] = useState<McpServerConfig[]>([]);
  const [jsonText, setJsonText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connectingRef = useRef(false);

  // 录入时实时解析验证（仅在内容非空时校验）
  const parseResult = useMemo(() => {
    if (!jsonText.trim()) return null;
    return parseMcpJson(jsonText);
  }, [jsonText]);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/mcp");
      if (!res.ok) {
        throw new Error(`获取 MCP 状态失败（${res.status}）`);
      }
      const data: {
        servers: Record<string, McpServerStatus>;
        configs: McpServerConfig[];
      } = await res.json();
      setServers(
        Object.entries(data.servers ?? {}).map(([serverName, status]) => ({
          name: serverName,
          status,
        }))
      );
      setConfigs(Array.isArray(data.configs) ? data.configs : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "获取 MCP 状态失败");
    }
  }, []);

  // 挂载时延迟加载初始状态（避免 effect 中同步 setState）
  useEffect(() => {
    const initial = setTimeout(() => refresh(), 0);
    // 仅在有服务处于 connecting 状态时轮询刷新，捕捉 connecting -> connected 变化
    const timer = setInterval(() => {
      if (connectingRef.current) {
        refresh();
      }
    }, 3000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [refresh]);

  // 同步 ref：是否存在处于 connecting 状态的服务
  useEffect(() => {
    connectingRef.current = servers.some((s) => s.status === "connecting");
  }, [servers]);

  const triggerRefresh = useCallback(() => {
    refresh();
    // 立即 + 2s/5s 延迟刷新，connecting 期间由轮询接管
    setTimeout(() => refresh(), 2000);
    setTimeout(() => refresh(), 5000);
  }, [refresh]);

  const handleConnect = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = parseMcpJson(jsonText);
    if (result.error || !result.data) {
      setError(result.error ?? "JSON 配置解析失败");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      // POST /api/mcp 返回 JSON：失败时（4xx/5xx）读取错误信息展示给用户
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(result.data),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(
          data?.error ?? `连接 MCP 服务失败（${res.status}）`
        );
      }
      setJsonText("");
      triggerRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "连接 MCP 服务失败");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReconnect = async (config: McpServerConfig) => {
    setReconnecting(config.name);
    setError(null);
    try {
      // 与新后端格式保持一致：发送该服务完整的 mcpServers 配置对象（按类型构造）
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mcpServers: {
            [config.name]: buildReconnectPayload(config),
          },
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(
          data?.error ?? `重连 MCP 服务失败（${res.status}）`
        );
      }
      triggerRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重连 MCP 服务失败");
    } finally {
      setReconnecting(null);
    }
  };

  const handleDisconnect = async (serverName: string) => {
    setDisconnecting(serverName);
    setError(null);
    try {
      const res = await fetch("/api/mcp", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serverId: serverName }),
      });
      if (!res.ok) {
        throw new Error(`断开失败（${res.status}）`);
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "断开 MCP 服务失败");
    } finally {
      setDisconnecting(null);
    }
  };

  const recognizedNames = parseResult?.data
    ? Object.keys(parseResult.data.mcpServers)
    : [];
  // 已识别服务的类型描述（如 "weather(stdio)、remote-http(HTTP)"）
  const recognizedDesc = parseResult?.data
    ? Object.entries(parseResult.data.mcpServers)
        .map(([name, entry]) => `${name}(${TYPE_LABELS[entry.type ?? "stdio"]})`)
        .join("、")
    : "";

  return (
    <div className="border rounded-lg p-4 bg-white shadow-sm">
      <h2 className="text-sm font-semibold text-gray-700 mb-3">
        MCP 服务器管理
      </h2>

      {/* 服务器列表：底部宽面板下横向排布 */}
      <div className="flex flex-wrap gap-2 mb-4">
        {servers.length === 0 && (
          <p className="text-xs text-gray-400">暂无已配置的 MCP 服务</p>
        )}
        {servers.map((server) => (
          <div
            key={server.name}
            className="flex items-center gap-2 border rounded-lg px-3 py-2"
          >
            <span
              className={`inline-block w-2 h-2 rounded-full shrink-0 ${STATUS_DOTS[server.status]}`}
            />
            <span className="text-sm font-medium text-gray-700 truncate max-w-40">
              {server.name}
            </span>
            <span
              className={`text-xs px-2 py-0.5 rounded border shrink-0 ${STATUS_STYLES[server.status]}`}
            >
              {STATUS_LABELS[server.status]}
            </span>
            {(server.status === "disconnected" || server.status === "error") &&
              (() => {
                const cachedConfig = configs.find(
                  (config) => config.name === server.name
                );
                if (!cachedConfig) return null;
                return (
                  <button
                    type="button"
                    onClick={() => handleReconnect(cachedConfig)}
                    disabled={reconnecting === server.name}
                    className="text-xs px-2 py-1 rounded bg-green-500 text-white hover:bg-green-600 disabled:opacity-50 shrink-0"
                  >
                    {reconnecting === server.name ? "重连中..." : "重连"}
                  </button>
                );
              })()}
            <button
              type="button"
              onClick={() => handleDisconnect(server.name)}
              disabled={disconnecting === server.name}
              className="text-xs px-2 py-1 rounded bg-red-500 text-white hover:bg-red-600 disabled:opacity-50 shrink-0"
            >
              {disconnecting === server.name ? "断开中..." : "断开"}
            </button>
          </div>
        ))}
      </div>

      {/* 添加服务：JSON 录入 + 实时解析验证 */}
      <form onSubmit={handleConnect} className="flex flex-col gap-2">
        <textarea
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
          placeholder={JSON_PLACEHOLDER}
          rows={12}
          spellCheck={false}
          className={`w-full border rounded-lg px-3 py-2 text-sm font-mono resize-y ${
            parseResult?.error ? "border-red-300" : "border-gray-300"
          }`}
          disabled={submitting}
        />
        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={submitting || !!parseResult?.error || !jsonText.trim()}
            className="px-4 py-1.5 bg-blue-500 text-white rounded-lg text-sm hover:bg-blue-600 disabled:opacity-50 shrink-0"
          >
            {submitting ? "连接中..." : "添加并连接"}
          </button>
          <button
            type="button"
            onClick={() => setJsonText(JSON_PLACEHOLDER)}
            disabled={submitting}
            className="px-4 py-1.5 bg-gray-100 text-gray-600 rounded-lg text-sm hover:bg-gray-200 disabled:opacity-50 shrink-0"
          >
            填入示例
          </button>
        </div>

        {/* 实时解析验证反馈 */}
        {parseResult?.error && (
          <p className="text-xs text-red-600">{parseResult.error}</p>
        )}
        {parseResult?.data && (
          <p className="text-xs text-green-600">
            已识别 {recognizedNames.length} 个服务：{recognizedDesc}
          </p>
        )}
      </form>

      {/* 错误提示 */}
      {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
    </div>
  );
}
"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type McpServerStatus = "connecting" | "connected" | "disconnected" | "error";

interface McpServerInfo {
  name: string;
  status: McpServerStatus;
}

interface McpServerConfig {
  name: string;
  command: string;
  args: string[];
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

export function McpManager() {
  const [servers, setServers] = useState<McpServerInfo[]>([]);
  const [configs, setConfigs] = useState<McpServerConfig[]>([]);
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connectingRef = useRef(false);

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

  const handleConnect = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedCommand = command.trim();
    if (!trimmedName || !trimmedCommand) {
      setError("请填写服务名和启动命令");
      return;
    }
    const argsArray = args
      .split(",")
      .map((arg) => arg.trim())
      .filter(Boolean);

    setSubmitting(true);
    setError(null);
    try {
      // POST /api/mcp 返回 JSON：失败时（500）读取错误信息展示给用户
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          command: trimmedCommand,
          args: argsArray,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(
          data?.error ?? `连接 MCP 服务失败（${res.status}）`
        );
      }
      setName("");
      setCommand("");
      setArgs("");
      // 立即刷新一次展示 connecting 状态，延迟后再刷新捕捉状态变化
      await refresh();
      setTimeout(() => refresh(), 2000);
      setTimeout(() => refresh(), 5000);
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
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: config.name,
          command: config.command,
          args: config.args,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(
          data?.error ?? `重连 MCP 服务失败（${res.status}）`
        );
      }
      // 沿用既有刷新逻辑：立即 + 2s/5s 延迟刷新，connecting 期间由轮询接管
      await refresh();
      setTimeout(() => refresh(), 2000);
      setTimeout(() => refresh(), 5000);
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

      {/* 添加服务表单：底部宽面板下横向排布 */}
      <form onSubmit={handleConnect} className="flex flex-wrap items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="服务名，如 weather"
          className="flex-1 min-w-32 border rounded-lg px-3 py-1.5 text-sm"
          disabled={submitting}
        />
        <input
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="启动命令，如 npx"
          className="flex-1 min-w-32 border rounded-lg px-3 py-1.5 text-sm"
          disabled={submitting}
        />
        <input
          value={args}
          onChange={(e) => setArgs(e.target.value)}
          placeholder="参数（逗号分隔），如 -y,@modelcontextprotocol/server-weather"
          className="flex-[2] min-w-48 border rounded-lg px-3 py-1.5 text-sm"
          disabled={submitting}
        />
        <button
          type="submit"
          disabled={submitting}
          className="px-4 py-1.5 bg-blue-500 text-white rounded-lg text-sm hover:bg-blue-600 disabled:opacity-50 shrink-0"
        >
          {submitting ? "连接中..." : "添加并连接"}
        </button>
      </form>

      {/* 错误提示 */}
      {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
    </div>
  );
}
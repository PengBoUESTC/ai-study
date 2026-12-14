"use client";

import { useState, type SubmitEvent } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { TypingIndicator } from '@/app/components/TypingIndicator'
import { AgentPlanCard } from '@/app/components/AgentPlanCard'
import { McpManager } from '@/app/components/McpManager'

export default function ChatPage() {
  // v7 的 useChat 不再提供 input / handleInputChange，输入框自己用 useState 管理
  const [input, setInput] = useState("");
  // MCP 管理面板显隐（底部按钮控制）
  const [showMcpPanel, setShowMcpPanel] = useState(false);

  const {
    messages,    // 消息列表 UIMessage[]
    sendMessage, // 发送一条消息并触发生成（旧版的 handleSubmit + append）
    status,      // 'submitted' | 'streaming' | 'ready' | 'error'（旧版是 isLoading）
    stop,        // 停止生成
    // error,       // 错误信息
    // regenerate,  // 重新生成最后一条回复（旧版的 reload）
  } = useChat({
    transport: new DefaultChatTransport({ api: "/api/chat" }), // 旧版的 api 选项移到了 transport 里
    onFinish({ message }) {          // 一条消息完全生成后的回调（参数从 message 变成 { message }）
      console.log("生成完毕:", message);
    },
    onError(error) {             // 错误回调
      console.error("出错了:", error);
    },
  });

  // 旧版的 isLoading 由 status 推导：正在等待或正在流式输出都算"加载中"
  const isLoading = status === "submitted" || status === "streaming";

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = input.trim();
    if (!text || isLoading) return;
    sendMessage({ text }); // 发送并触发 AI 生成
    setInput("");
  };

  return (
    <div className="flex h-screen p-4">
      {/* 聊天区 */}
      <div className="flex flex-col flex-1 min-w-0 max-w-2xl mx-auto">
      {/* 消息列表 */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.map((message) => (
          <div
            key={message.id}
            className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-lg p-3 rounded-lg ${
                message.role === 'user' ? 'bg-blue-500 text-white' : 'bg-gray-100'
              }`}
            >
              {message.parts.map((part, i) => {
                console.log('message part', part)
                if (part.type === 'text') {
                  return <TypingIndicator key={i} content={part.text} isStreaming={true} />;
                }

                if (part.type === 'tool-agentPlan') {
                  return (
                    <AgentPlanCard
                      key={part.toolCallId}
                      part={part}
                      isStreaming={status === 'streaming' && message.id === messages.at(-1)?.id}
                    />
                  );
                }

                if (part.type === 'dynamic-tool') {
                  return (
                    <div key={i} className="text-sm text-blue-600 border-l-2 border-blue-200 pl-2 my-1">
                      <span className="font-medium">行动：</span>
                      <code className="bg-blue-50 px-1 rounded">{part.toolName}</code>
                      {' '}{JSON.stringify(part.input)}
                      {part.state === 'output-available' && (
                        <div className="text-green-600">结果：{JSON.stringify(part.output)}</div>
                      )}
                    </div>
                  );
                }
                // reasoning 仅在使用推理模型（如 deepseek-reasoner）时才会出现
                // if (part.type === 'reasoning' && showThoughts) {
                //   return (
                //     <div key={i} className="text-sm text-purple-600 border-l-2 border-purple-200 pl-2 my-1">
                //       <span className="font-medium">思考：</span>{part.text}
                //     </div>
                //   );
                // }
                return null;
              })}
            </div>
          </div>
        ))}
      </div>

      {/* 输入区域 */}
      <form onSubmit={handleSubmit} className="border-t p-4 flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入你的问题..."
          className="flex-1 border rounded-lg px-4 py-2"
          disabled={isLoading}
        />
        {isLoading ? (
          <button
            type="button"
            onClick={stop}
            className="px-4 py-2 bg-red-500 text-white rounded-lg"
          >
            停止
          </button>
        ) : (
          <button
            type="submit"
            className="px-4 py-2 bg-blue-500 text-white rounded-lg"
          >
            发送
          </button>
        )}
      </form>

      {/* MCP 管理面板：底部按钮控制显隐，展示时位于输入区下方 */}
      {showMcpPanel && (
        <div className="border-t p-4 max-h-72 overflow-y-auto">
          <McpManager />
        </div>
      )}

      {/* 底部 MCP 管理切换按钮 */}
      <div className="border-t p-3 flex justify-center">
        <button
          type="button"
          onClick={() => setShowMcpPanel((prev) => !prev)}
          className={`px-4 py-1.5 rounded-lg text-sm border ${
            showMcpPanel
              ? "bg-gray-100 text-gray-600 hover:bg-gray-200"
              : "bg-blue-500 text-white border-blue-500 hover:bg-blue-600"
          }`}
        >
          {showMcpPanel ? "收起 MCP 管理" : "MCP 管理"}
        </button>
      </div>
      </div>
    </div>
  );
}
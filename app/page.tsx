"use client";

import { useState, type SubmitEvent } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type ToolUIPart } from "ai";
import { TypingIndicator } from '@/app/components/TypingIndicator'

const todoStatuses = {
  pending: { label: '待办', color: 'bg-gray-100 text-gray-700' },
  in_progress: { label: '进行中', color: 'bg-blue-50 text-blue-700' },
  completed: { label: '已完成', color: 'bg-green-50 text-green-700' },
};

type TodoItem = { id: string; description: string; status: keyof typeof todoStatuses };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTodoItem(value: unknown): value is TodoItem {
  return isRecord(value) && typeof value.id === 'string' &&
    typeof value.description === 'string' &&
    (value.status === 'pending' || value.status === 'in_progress' || value.status === 'completed');
}

function todoActionLabel(value: unknown) {
  switch (value) {
    case 'create': return '创建任务清单';
    case 'update': return '更新任务清单';
    case 'list': return '查看任务清单';
    default: return '任务清单';
  }
}

function TodoListCard({ part, isStreaming }: { part: ToolUIPart; isStreaming: boolean }) {
  const output = part.state === 'output-available' && !part.preliminary ? part.output : undefined;
  const inputAction = part.state !== 'input-streaming' && isRecord(part.input) ? part.input.action : undefined;
  const title = todoActionLabel(isRecord(output) && output.success === true ? output.action : inputAction);
  let label = '未收到结果';
  let detail: string | undefined;
  let items: TodoItem[] | undefined;

  switch (part.state) {
    case 'input-streaming':
      if (isStreaming) label = '正在准备参数';
      break;
    case 'input-available':
      if (isStreaming) label = '正在执行';
      break;
    case 'approval-requested':
      label = '等待审批';
      break;
    case 'approval-responded':
      if (!part.approval.approved) label = '执行未获批准';
      else if (isStreaming) label = '正在执行';
      break;
    case 'output-denied':
      label = '执行未获批准';
      break;
    case 'output-error':
      label = '工具执行出错';
      detail = part.errorText || '未提供错误详情。';
      break;
    case 'output-available':
      if (part.preliminary) {
        if (isStreaming) label = '正在执行';
      } else if (isRecord(output) && output.success === false) {
        label = '操作失败';
        detail = typeof output.error === 'string' && output.error ? output.error : '未提供失败原因。';
      } else if (isRecord(output) && output.success === true && Array.isArray(output.items) && output.items.every(isTodoItem)) {
        label = '操作成功';
        items = output.items;
      } else {
        label = '无法读取任务清单';
        detail = '工具返回的任务清单格式不正确。';
      }
      break;
}

  return (
    <div className="my-1 min-w-0 rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-900">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-medium">{title}</span>
        <span role="status" className={detail ? 'text-red-700' : 'text-gray-600'}>{label}</span>
      </div>
      {detail && <p className="mt-2 wrap-anywhere text-red-700">{detail}</p>}
      {items && (items.length === 0 ? (
        <p className="mt-2 text-gray-600">当前任务清单为空。</p>
      ) : (
        <ul className="mt-2 space-y-2 border-t border-gray-100 pt-2">
          {items.map((item) => {
            const { label, color } = todoStatuses[item.status];
            return (
              <li key={item.id} className="flex items-start gap-2">
                <span className={`shrink-0 rounded px-2 py-0.5 text-xs ${color}`}>{label}</span>
                <span className="min-w-0 wrap-anywhere">{item.description}</span>
              </li>
            );
          })}
        </ul>
      ))}
    </div>
  );
}

export default function ChatPage() {
  // v7 的 useChat 不再提供 input / handleInputChange，输入框自己用 useState 管理
  const [input, setInput] = useState("");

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
    <div className="flex flex-col h-screen max-w-2xl mx-auto">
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

                if (part.type === 'tool-todoList') {
                  return (
                    <TodoListCard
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
    </div>
  );
}
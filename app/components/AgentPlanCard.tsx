import type { ToolUIPart } from 'ai'
import { AgentPlanResultSchema } from '@/lib/tools/agent-plan-schema'

const actionLabels = { save: '保存计划', update: '修订计划', updateProgress: '更新进度', read: '查看计划' }
const stepStatuses = {
  pending: { label: '待办', color: 'bg-gray-100 text-gray-700' },
  in_progress: { label: '进行中', color: 'bg-blue-50 text-blue-700' },
  completed: { label: '已完成', color: 'bg-green-50 text-green-700' },
}

export function AgentPlanCard({ part, isStreaming }: { part: ToolUIPart; isStreaming: boolean }) {
  let label = '未收到结果'
  let detail: string | undefined
  const result = part.state === 'output-available' && !part.preliminary
    ? AgentPlanResultSchema.safeParse(part.output).data
    : undefined
  const snapshot = result?.status === 'ok' ? result.snapshot : undefined

  switch (part.state) {
    case 'input-streaming':
      if (isStreaming) label = '正在准备计划参数'
      break
    case 'input-available':
      if (isStreaming) label = '正在处理计划'
      break
    case 'approval-requested':
      label = '等待审批'
      break
    case 'approval-responded':
      if (!part.approval.approved) label = '操作未获批准'
      else if (isStreaming) label = '正在处理计划'
      break
    case 'output-denied':
      label = '操作未获批准'
      break
    case 'output-error':
      label = '计划操作失败'
      detail = part.errorText || '工具未返回错误详情。'
      break
    case 'output-available':
      if (part.preliminary) {
        if (isStreaming) label = '正在处理计划'
      } else if (result?.status === 'ok') {
        label = result.action === 'read' ? '已读取' : result.action === 'save' ? '已保存' : '已更新'
      } else if (result?.status === 'empty') {
        label = '尚未创建计划'
      } else {
        label = '计划操作失败'
        detail = result?.status === 'error' ? result.error : '工具返回的计划格式不正确。'
      }
      break
  }

  return (
    <section aria-label="Agent Plan" className="my-2 min-w-0 rounded-lg border border-indigo-200 bg-white p-3 text-sm text-gray-900">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="font-semibold text-indigo-900">Agent Plan{result && 'action' in result ? ` · ${actionLabels[result.action]}` : ''}</h2>
        <span role="status" className={detail ? 'text-red-700' : 'text-gray-600'}>{label}</span>
      </div>
      {detail && <p className="mt-2 wrap-anywhere text-red-700">{detail}</p>}
      {snapshot && (
        <div className="mt-2 space-y-3 border-t border-indigo-100 pt-2 wrap-anywhere">
          <div>
            <h3 className="font-medium">目标</h3>
            <p className="whitespace-pre-wrap">{snapshot.plan.goal}</p>
          </div>
          <div>
            <h3 className="font-medium">实施步骤</h3>
            <p className="mb-2 text-gray-600">进度：{snapshot.plan.phases.filter(({ status }) => status === 'completed').length} / {snapshot.plan.phases.length} 项已完成</p>
            <ol className="list-decimal space-y-2 pl-5">
              {snapshot.plan.phases.map((step) => {
                const { label, color } = stepStatuses[step.status]
                return (
                  <li key={step.id}>
                    <span className={`mr-2 inline-block rounded px-2 py-0.5 text-xs ${color}`}>{label}</span>
                    <span className="whitespace-pre-wrap">{step.description}</span>
                  </li>
                )
              })}
            </ol>
          </div>
          <div>
            <h3 className="font-medium">关键依赖、风险或假设</h3>
            {snapshot.plan.considerations.length ? (
              <ul className="list-disc space-y-1 pl-5">{snapshot.plan.considerations.map((text, i) => <li key={i}>{text}</li>)}</ul>
            ) : <p className="text-gray-600">未列出</p>}
          </div>
          <div>
            <h3 className="font-medium">验收标准</h3>
            <ul className="list-disc space-y-1 pl-5">{snapshot.plan.acceptanceCriteria.map((text, i) => <li key={i}>{text}</li>)}</ul>
          </div>
        </div>
      )}
    </section>
  )
}
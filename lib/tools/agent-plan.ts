// 仅由 Node.js 聊天路由使用，不在客户端导入。
import { tool } from 'ai'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import {
  AgentPlanActionSchema, AgentPlanResultSchema, AgentPlanSchema, AgentPlanSnapshotSchema,
  PlanProgressSchema,
} from './agent-plan-schema'

const InputSchema = z.strictObject({
  action: AgentPlanActionSchema.describe('save：保存新任务；update：修订同一任务的完整方案；updateProgress：按 ID 批量更新步骤状态；read：查看当前计划'),
  plan: AgentPlanSchema.optional().describe('仅 save 和 update 必填；修订时为保留的步骤沿用原 ID 及状态'),
  progress: PlanProgressSchema.optional().describe('仅 updateProgress 必填；仅传变化的步骤 ID 和状态，可在一次提交中切换进行中步骤'),
  expectedRevision: z.uuid().optional().describe('仅 update 和 updateProgress 必填：最近一次读取或写入成功结果的 revision'),
})

type Snapshot = z.infer<typeof AgentPlanSnapshotSchema>
type Result = z.infer<typeof AgentPlanResultSchema>

const failure = (error: string): Result => ({ status: 'error', error })
const isMissing = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'

// 同一进程内串行提交，避免并发 update 都通过同一个版本检查。
let pendingWrite: Promise<unknown> = Promise.resolve()

export function agentPlanTool() {
  const dir = path.resolve(process.cwd(), '.ai-assistant')
  const file = path.join(dir, 'plan.json')

  async function checkDirectory(): Promise<boolean> {
    try {
      if (!(await lstat(dir)).isDirectory()) throw new Error('计划存储目录无效')
      return true
    } catch (error) {
      if (isMissing(error)) return false
      throw error
    }
  }

  async function readStoreFile(filename: string, maxBytes: number): Promise<string | undefined> {
    const handle = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      .catch((error: unknown) => {
        if (isMissing(error)) return undefined
        throw error
      })
    if (!handle) return undefined
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || stat.size > maxBytes) throw new Error('计划存储文件无效')
      const buffer = Buffer.alloc(maxBytes + 1)
      let size = 0
      while (size < buffer.length) {
        const { bytesRead } = await handle.read(buffer, size, buffer.length - size)
        if (!bytesRead) break
        size += bytesRead
      }
      if (size !== stat.size) throw new Error('读取期间计划存储文件发生变化')
      return buffer.toString('utf-8', 0, size)
    } finally {
      await handle.close()
    }
  }

  async function readPlan(): Promise<Snapshot | undefined> {
    if (!(await checkDirectory())) return undefined
    const rawPlan = await readStoreFile(file, 512 * 1024)
    if (rawPlan !== undefined) return AgentPlanSnapshotSchema.parse(JSON.parse(rawPlan))
  }

  async function writePlan(snapshot: Snapshot) {
    if (!(await checkDirectory())) {
      await mkdir(dir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error
      })
      if (!(await checkDirectory())) throw new Error('计划存储目录不存在')
    }
    const temp = path.join(dir, `.plan-${randomUUID()}.tmp`)
    const handle = await open(temp, 'wx', 0o600)
    try {
      try {
        await handle.writeFile(`${JSON.stringify(snapshot, null, 2)}\n`, 'utf-8')
      } finally {
        await handle.close()
      }
      await rename(temp, file)
    } catch (error) {
      await unlink(temp).catch(() => {})
      throw error
    }
  }

  return tool({
    description: '管理工作区唯一的当前 PLAN，包括方案和步骤进度。仅在查看或明确继续同一任务时读取并核对目标；新任务用 save，方案变更用 update，仅更新进度用 updateProgress。此工具不执行计划中的工作。',
    inputSchema: InputSchema,
    execute: async (input): Promise<Result> => {
      const parsed = InputSchema.safeParse(input)
      if (!parsed.success) return failure(parsed.error.issues[0]?.message ?? '计划参数无效。')
      const { action, plan, progress, expectedRevision } = parsed.data
      if (action === 'read') {
        if (plan || progress || expectedRevision) return failure('读取仅接受 action。')
        try {
          const snapshot = await readPlan()
          return snapshot ? { status: 'ok', action, snapshot } : { status: 'empty', action }
        } catch {
          return failure('无法读取计划：文件不可访问、损坏或格式不符合要求。')
        }
      }
      if (action === 'updateProgress' ? !progress || plan : !plan || progress) {
        return failure('保存或修订仅传完整方案；更新进度仅传步骤 ID 和状态。')
      }
      if (action === 'save' ? expectedRevision : !expectedRevision) {
        return failure(action === 'save' ? '保存新计划不接受版本参数。' : '更新前请获取当前计划版本。')
      }

      const write = pendingWrite.then(async (): Promise<Result> => {
        let nextPlan = plan
        if (action !== 'save') {
          const current = await readPlan()
          if (!current) return failure('尚未创建计划，请先保存。')
          if (current.revision !== expectedRevision) return failure('当前计划已变化，请重新读取并核对目标。')
          if (progress) {
            const statuses = new Map(progress.map(({ id, status }) => [id, status]))
            const phases = current.plan.phases.map((step) => {
              const status = statuses.get(step.id)
              statuses.delete(step.id)
              return status === undefined ? step : { ...step, status }
            })
            if (statuses.size) return failure('进度更新包含不存在的步骤 ID。')
            if (phases.filter(({ status }) => status === 'in_progress').length > 1) {
              return failure('最多一个步骤可以进行中；请在同一次更新中切换步骤状态。')
            }
            nextPlan = { ...current.plan, phases }
          }
        }
        if (!nextPlan) return failure('缺少计划数据。')
        const snapshot = { revision: randomUUID(), updatedAt: new Date().toISOString(), plan: nextPlan }
        await writePlan(snapshot)
        return { status: 'ok', action, snapshot }
      }).catch(() => failure('无法更新计划：请检查文件格式、存储状态或权限。'))
      pendingWrite = write
      return write
    },
  })
}
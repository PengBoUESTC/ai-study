import { z } from 'zod'

const planText = z.string().min(1).max(500).regex(/\S/)
const planList = z.array(planText).min(1).max(12)
const maxSteps = 100

export const PlanStepStatusSchema = z.enum(['pending', 'in_progress', 'completed'])
const stepId = z.string().min(1).describe('步骤的唯一稳定 ID；重排或修改同一步骤时保留 ID')
const progressStep = z.strictObject({
  id: stepId,
  status: PlanStepStatusSchema.describe('pending 待办、in_progress 进行中、completed 已完成'),
})
const planStep = progressStep.extend({
  id: stepId.max(200).regex(/\S/),
  description: planText.describe('可执行的步骤描述'),
})
const uniqueIds = (steps: { id: string }[]) => new Set(steps.map(({ id }) => id)).size === steps.length
const planSteps = (step: typeof planStep) => z.array(step).min(1).max(maxSteps)
  .refine(uniqueIds, '步骤 ID 不能重复')
  .refine((steps) => steps.filter(({ status }) => status === 'in_progress').length <= 1, '最多一个步骤可以进行中')

export const PlanProgressSchema = z.array(progressStep).min(1).max(maxSteps)
  .refine(uniqueIds, '不能重复更新同一个步骤')

const planFields = {
  goal: planText.describe('本次任务的具体目标和范围'),
  considerations: z.array(planText).max(12).describe('关键依赖、风险或假设；没有时传空数组'),
  acceptanceCriteria: planList.describe('可检查的验收标准'),
}

export const AgentPlanSchema = z.strictObject({
  ...planFields,
  phases: planSteps(planStep).describe('按顺序列出实施步骤及其状态；同时最多一个步骤进行中'),
})

// 同时支持磁盘上的旧方案和聊天中已有的旧 PLAN 卡片结果。
const legacyPlan = z.strictObject({ ...planFields, phases: planList })
  .transform((plan) => ({
    ...plan,
    phases: plan.phases.map((description, i) => ({ id: `phase-${i + 1}`, description, status: 'pending' as const })),
  }))

export const AgentPlanSnapshotSchema = z.strictObject({
  revision: z.uuid(),
  updatedAt: z.iso.datetime(),
  plan: z.union([AgentPlanSchema, legacyPlan]),
})

export const AgentPlanActionSchema = z.enum(['save', 'update', 'updateProgress', 'read'])

export const AgentPlanResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), action: AgentPlanActionSchema, snapshot: AgentPlanSnapshotSchema }),
  z.object({ status: z.literal('empty'), action: z.literal('read') }),
  z.object({ status: z.literal('error'), error: z.string().min(1) }),
])
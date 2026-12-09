import { z } from 'zod'
import {
  DEFAULT_2SOME_NEXT_ACTION_ID,
  isValidStarlwrHost,
  isValidStarlwrUid,
  isValidSukiSlug,
  isValidTwosomeSlug,
  SONG_MERGE_FIELDS
} from '../../importers/types'

export const starlwrConfigSchema = z
  .object({
    host: z
      .string()
      .trim()
      .transform(v => v.toLowerCase())
      .refine(isValidStarlwrHost, 'host 仅允许具体主播的 *.songlist.cc、*.starlwr.com 或 bot.starlwr.com'),
    uid: z.string().trim().optional().default('')
  })
  .superRefine((val, ctx) => {
    if (val.host === 'bot.starlwr.com' && !val.uid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['uid'],
        message: 'bot.starlwr.com 必须提供 uid 参数'
      })
      return
    }
    if (val.uid && !isValidStarlwrUid(val.uid)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['uid'],
        message: 'uid 必须为 1–20 位纯数字'
      })
    }
  })

export const twosomeConfigSchema = z.object({
  slug: z
    .string()
    .trim()
    .transform(v => v.toLowerCase())
    .refine(isValidTwosomeSlug, 'slug 仅允许 1–32 位小写字母、数字或连字符'),
  nextActionId: z
    .string()
    .trim()
    .min(1, 'nextActionId 不能为空')
    .max(128, 'nextActionId 过长')
    .default(DEFAULT_2SOME_NEXT_ACTION_ID)
})

export const sukiConfigSchema = z.object({
  slug: z
    .string()
    .trim()
    .transform(v => v.toLowerCase())
    .refine(isValidSukiSlug, 'suki.live 主播标识仅允许 1–32 位小写字母、数字或连字符')
})

export const sourceCreateSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('starlwr'),
    label: z.string().trim().min(1, '来源名称不能为空').max(64).default('songlist.cc'),
    config: starlwrConfigSchema,
    enabled: z.boolean().optional().default(true)
  }),
  z.object({
    type: z.literal('2some'),
    label: z.string().trim().min(1, '来源名称不能为空').max(64).default('2some.ren'),
    config: twosomeConfigSchema,
    enabled: z.boolean().optional().default(true)
  }),
  z.object({
    type: z.literal('suki'),
    label: z.string().trim().min(1, '来源名称不能为空').max(64).default('suki.live'),
    config: sukiConfigSchema,
    enabled: z.boolean().optional().default(true)
  })
])

export const sourcePatchSchema = z.object({
  label: z.string().trim().min(1, '来源名称不能为空').max(64).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().optional()
})

export const importFromSourceSchema = z.object({
  sourceType: z.enum(['starlwr', '2some', 'suki']),
  sourceId: z.coerce.number().int().positive(),
  mode: z.enum(['append', 'replace']).default('append'),
  syncConfig: z.boolean().optional().default(false)
})

export const importFromUrlSchema = z.object({
  url: z.string().trim().min(1, '请粘贴歌单网址').max(512, '歌单网址过长'),
  mode: z.enum(['append', 'replace']).default('append'),
  nextActionId: z.string().trim().max(128).optional()
})

export const importListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20)
})

export const importPreviewQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().trim().max(200).optional(),
  filter: z.enum(['conflicts', 'all']).default('conflicts')
})

export const importRowDecisionSchema = z.object({
  rowNo: z.number().int().positive(),
  decision: z.enum(['skip', 'add_anyway', 'reuse', 'force_new']),
  matchedSongId: z.number().int().positive().optional(),
  overrides: z.array(z.enum(SONG_MERGE_FIELDS)).optional()
})

export const oneToOneActionSchema = z.enum(['keep_existing', 'replace_existing', 'keep_both'])

export const importApplySchema = z.object({
  decisions: z.array(importRowDecisionSchema).optional().default([]),
  /** 未单独覆盖的 1 对 1 同名分组默认策略（默认保留已有、放弃本次新增） */
  defaultOneToOneAction: oneToOneActionSchema.optional().default('keep_existing'),
  /** 明确要求保留不改的已有歌曲 ID（适用于全部替换模式下保住已有歌曲，以及 1 对多勾选保留） */
  keepSongIds: z.array(z.number().int().positive()).optional().default([]),
  /** 明确要求移除（软删）的已有歌曲 ID（适用于 1 对 1 替换已有，以及 1 对多取消勾选） */
  removeSongIds: z.array(z.number().int().positive()).optional().default([]),
  syncConfig: z.boolean().optional().default(false)
})

export type OneToOneAction = z.infer<typeof oneToOneActionSchema>

export type SourceCreateInput = z.infer<typeof sourceCreateSchema>
export type SourcePatchInput = z.infer<typeof sourcePatchSchema>
export type ImportFromSourceInput = z.infer<typeof importFromSourceSchema>
export type ImportFromUrlInput = z.infer<typeof importFromUrlSchema>
export type ImportRowDecisionInput = z.infer<typeof importRowDecisionSchema>
export type ImportApplyInput = z.infer<typeof importApplySchema>

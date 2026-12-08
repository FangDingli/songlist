import { z } from 'zod'
import {
  DEFAULT_2SOME_NEXT_ACTION_ID,
  isValidStarlwrHost,
  isValidStarlwrUid,
  isValidTwosomeSlug,
  SONG_MERGE_FIELDS
} from '../../importers/types'

export const starlwrConfigSchema = z.object({
  host: z
    .string()
    .trim()
    .refine(isValidStarlwrHost, 'host 仅允许 *.songlist.cc、*.starlwr.com 或 bot.starlwr.com'),
  uid: z.string().trim().refine(isValidStarlwrUid, 'uid 必须为 1–20 位纯数字')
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

export const sourceCreateSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('starlwr'),
    label: z.string().trim().min(1, '来源名称不能为空').max(64).default('songlist.cc'),
    config: starlwrConfigSchema,
    enabled: z.boolean().optional().default(true)
  }),
  z.object({
    type: z.literal('2some'),
    label: z.string().trim().min(1, '来源名称不能为空').max(64).default('2some'),
    config: twosomeConfigSchema,
    enabled: z.boolean().optional().default(true)
  })
])

export const sourcePatchSchema = z.object({
  label: z.string().trim().min(1, '来源名称不能为空').max(64).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().optional()
})

export const importFromSourceSchema = z.object({
  sourceType: z.enum(['starlwr', '2some']),
  sourceId: z.coerce.number().int().positive(),
  mode: z.enum(['append', 'replace']).default('append'),
  syncConfig: z.boolean().optional().default(false)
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

export const importApplySchema = z.object({
  decisions: z.array(importRowDecisionSchema).optional().default([]),
  syncConfig: z.boolean().optional().default(false)
})

export type SourceCreateInput = z.infer<typeof sourceCreateSchema>
export type SourcePatchInput = z.infer<typeof sourcePatchSchema>
export type ImportFromSourceInput = z.infer<typeof importFromSourceSchema>
export type ImportRowDecisionInput = z.infer<typeof importRowDecisionSchema>
export type ImportApplyInput = z.infer<typeof importApplySchema>

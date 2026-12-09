import { afterEach, describe, expect, test } from 'bun:test'
import { formatExternalSourceUrl, parseExternalSonglistUrl } from '@songlist/shared'
import { eq } from 'drizzle-orm'
import ExcelJS from 'exceljs'
import { auditLogs, importBatches, importSources, importStaging, songs, streamers } from '../src/db/schema'
import { parseExcelBuffer } from '../src/importers/excel'
import { fetchStarlwrImport } from '../src/importers/starlwr'
import { fetchSukiImport } from '../src/importers/suki'
import { fetchTwosomeImport } from '../src/importers/twosome'
import { DEFAULT_2SOME_NEXT_ACTION_ID } from '../src/importers/types'
import { computeImportDecisions, mergeSongFields, type ActiveSongSnapshot } from '../src/modules/imports/decisions'
import { cleanupExpiredImports, createSourceImportBatch, createUrlImportBatch } from '../src/modules/imports/service'
import { createTestContext, seedDefaultAdmin, type TestContext } from './helpers'

let ctx: TestContext | null = null

afterEach(async () => {
  if (ctx) {
    await ctx.cleanup()
    ctx = null
  }
})

async function buildExcelBytes(
  rows: Array<[string, string, string, string, string?, string?, string?]>,
  configRows?: Array<[string, string]>
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('歌曲列表')
  ws.addRow(['歌名', '歌手', '语种', '类型', '付费', '歌切', '备注'])
  for (const r of rows) {
    ws.addRow([r[0], r[1], r[2], r[3], r[4] ?? '', r[5] ?? '', r[6] ?? ''])
  }
  if (configRows) {
    const cs = wb.addWorksheet('站点配置')
    cs.addRow(['字段', '填写内容'])
    for (const [k, v] of configRows) {
      cs.addRow([k, v])
    }
  }
  const out = await wb.xlsx.writeBuffer()
  return new Uint8Array(out as ArrayBuffer)
}

async function setupAdminAndStreamer(testCtx: TestContext) {
  const admin = await seedDefaultAdmin(testCtx)
  const adminLogin = await testCtx.login(admin.uid, admin.password)
  const adminSession = adminLogin.session!

  const createRes = await testCtx.req('/api/admin/streamers', {
    method: 'POST',
    session: adminSession,
    body: {
      id: 'shio',
      uid: '5986897',
      title: '测试歌单'
    }
  })
  expect(createRes.status).toBe(201)
  const createdBody = (await createRes.json()) as { initialPassword: string }

  const userLogin = await testCtx.login('5986897', createdBody.initialPassword)
  const userSession = userLogin.session!
  const pwdRes = await testCtx.req('/api/auth/password', {
    method: 'POST',
    session: userSession,
    body: { currentPassword: createdBody.initialPassword, newPassword: 'UserNewPass#456' }
  })
  expect(pwdRes.status).toBe(204)
  const freshUserLogin = await testCtx.login('shio', 'UserNewPass#456')

  return { adminSession, userSession: freshUserLogin.session! }
}

describe('P3-1 / P3-3 / P3-4 纯函数：推荐决策与字段 provenance 合并', () => {
  test('computeImportDecisions 准确区分全新、批内重复、1:1 与 1:N 场景', () => {
    const current: ActiveSongSnapshot[] = [
      {
        id: 10,
        title: '晴天',
        normalizedTitle: '晴天',
        singer: '周杰伦',
        lang: '国语',
        genre: '流行',
        sc: null,
        paid: null,
        remark: null,
        video: null,
        position: 10,
        source: 'manual',
        fieldProvenance: '{"singer":"manual"}'
      },
      {
        id: 20,
        title: 'Lemon',
        normalizedTitle: 'lemon',
        singer: '米津玄师',
        lang: '日语',
        genre: '日系',
        sc: null,
        paid: null,
        remark: null,
        video: null,
        position: 20,
        source: 'manual',
        fieldProvenance: '{}'
      },
      {
        id: 21,
        title: 'Lemon',
        normalizedTitle: 'lemon',
        singer: '翻唱版',
        lang: '日语',
        genre: '日系',
        sc: null,
        paid: null,
        remark: null,
        video: null,
        position: 30,
        source: 'manual',
        fieldProvenance: '{}'
      }
    ]

    const staged = [
      {
        rowNo: 1,
        normalizedTitle: '晴天',
        raw: {
          title: '晴天',
          singer: '周杰伦',
          lang: '国语',
          genre: '流行',
          sc: null,
          paid: null,
          remark: null,
          video: null
        }
      },
      {
        rowNo: 2,
        normalizedTitle: 'lemon',
        raw: {
          title: 'Lemon',
          singer: '米津玄师',
          lang: '日语',
          genre: '日系',
          sc: null,
          paid: null,
          remark: null,
          video: null
        }
      },
      {
        rowNo: 3,
        normalizedTitle: '新歌',
        raw: {
          title: '新歌',
          singer: 'A',
          lang: '国语',
          genre: '流行',
          sc: null,
          paid: null,
          remark: null,
          video: null
        }
      },
      {
        rowNo: 4,
        normalizedTitle: '批内重复',
        raw: {
          title: '批内重复',
          singer: 'B',
          lang: '国语',
          genre: '流行',
          sc: null,
          paid: null,
          remark: null,
          video: null
        }
      },
      {
        rowNo: 5,
        normalizedTitle: '批内重复',
        raw: {
          title: '批内重复',
          singer: 'B',
          lang: '国语',
          genre: '流行',
          sc: null,
          paid: null,
          remark: null,
          video: null
        }
      }
    ]

    const dec = computeImportDecisions(staged, current, 'append')
    // 1 对 1 默认推荐保留已有、放弃本次新增
    expect(dec.get(1)).toEqual({ decision: 'skip', matchedSongId: 10 })
    // 1:N 不允许自动处理，整组待人工勾选确认
    expect(dec.get(2)).toEqual({ decision: 'pending' })
    expect(dec.get(3)).toEqual({ decision: 'add_anyway' })
    expect(dec.get(4)).toEqual({ decision: 'add_anyway' })
    expect(dec.get(5)).toEqual({ decision: 'pending' })

    // 1 对多（库内 1 首 vs 本次 2 首）也应整组标 pending
    const oneToMany = computeImportDecisions(
      [
        {
          rowNo: 1,
          normalizedTitle: '晴天',
          raw: {
            title: '晴天',
            singer: 'A',
            lang: '国语',
            genre: '流行',
            sc: null,
            paid: null,
            remark: null,
            video: null
          }
        },
        {
          rowNo: 2,
          normalizedTitle: '晴天',
          raw: {
            title: '晴天',
            singer: 'B',
            lang: '国语',
            genre: '流行',
            sc: null,
            paid: null,
            remark: null,
            video: null
          }
        }
      ],
      current,
      'append'
    )
    expect(oneToMany.get(1)).toEqual({ decision: 'pending' })
    expect(oneToMany.get(2)).toEqual({ decision: 'pending' })
  })

  test('mergeSongFields 保护 manual 与跨来源字段，空值不清空旧值，overrides 可放行覆盖', () => {
    const current: ActiveSongSnapshot = {
      id: 1,
      title: '晴天',
      normalizedTitle: '晴天',
      singer: '手工改过的歌手',
      lang: '国语',
      genre: '原曲风',
      sc: null,
      paid: '30SC',
      remark: '旧备注',
      video: null,
      position: 10,
      source: 'starlwr',
      fieldProvenance: JSON.stringify({
        singer: 'manual',
        lang: 'import:starlwr',
        genre: 'import:excel',
        paid: 'import:excel'
      })
    }

    const incoming = {
      title: '晴天',
      singer: 'Excel歌手',
      lang: '日语',
      genre: '新曲风',
      sc: null,
      paid: null, // 空值不能清空旧值
      remark: '新备注',
      video: 'BV1xx411c7mD'
    }

    // 默认无 overrides：singer(manual) 与 lang(跨来源 starlwr) 均受保护；genre(同来源 excel) 与 remark(无 provenance) 可刷新
    const mergedDefault = mergeSongFields(current, incoming, 'excel', [])
    expect(mergedDefault.values.singer).toBeUndefined()
    expect(mergedDefault.values.lang).toBeUndefined()
    expect(mergedDefault.values.genre).toBe('新曲风')
    expect(mergedDefault.values.paid).toBeUndefined()
    expect(mergedDefault.values.remark).toBe('新备注')
    expect(mergedDefault.values.video).toBe('BV1xx411c7mD')

    // 显式 overrides 允许覆盖受保护字段
    const mergedOverride = mergeSongFields(current, incoming, 'excel', ['singer', 'lang'])
    expect(mergedOverride.values.singer).toBe('Excel歌手')
    expect(mergedOverride.values.lang).toBe('日语')
    expect(mergedOverride.provenance.singer).toBe('import:excel')
    expect(mergedOverride.provenance.lang).toBe('import:excel')
  })
})

describe('P3-2 / P3-5 / P3-6 导入适配器（Excel 单表 / starlwr / 2some）', () => {
  test('Excel adapter 仅解析第 1 个歌曲工作表，完全忽略「站点配置」工作表', async () => {
    const bytes = await buildExcelBytes(
      [['晴天', '周杰伦;方文山', '国语', '流行', '30SC', 'BV1xx411c7mD', '测试备注']],
      [
        ['歌单标题', '新标题'],
        ['主题色', '#1677FF'],
        ['手机端列数', '2'],
        ['主播UID', '999999'],
        ['背景图-宽屏', 'https://example.com/bg.jpg']
      ]
    )

    const parsed = await parseExcelBuffer(bytes.buffer as ArrayBuffer, { maxBytes: 5 * 1024 * 1024, maxRows: 1000 })
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.rows[0]!.singer).toBe('周杰伦、方文山')
    expect(parsed.configPatch).toBeUndefined()
    expect(parsed.warnings).toEqual([])
  })

  test('parseExternalSonglistUrl 识别三种 starlwr 地址、2some.ren、suki.live 并拦截缺失参数与不支持域名', () => {
    const botOk = parseExternalSonglistUrl('https://bot.starlwr.com/songlist?uid=514442152')
    expect(botOk).toMatchObject({ ok: true, type: 'starlwr', config: { host: 'bot.starlwr.com', uid: '514442152' } })

    const botNoUid = parseExternalSonglistUrl('https://bot.starlwr.com/songlist')
    expect(botNoUid.ok).toBe(false)
    if (!botNoUid.ok) expect(botNoUid.reason).toContain('uid')

    const ccOk = parseExternalSonglistUrl('https://shio.songlist.cc/')
    expect(ccOk).toMatchObject({ ok: true, type: 'starlwr', config: { host: 'shio.songlist.cc', uid: '' } })

    const starlwrOk = parseExternalSonglistUrl('shiro.starlwr.com')
    expect(starlwrOk).toMatchObject({ ok: true, type: 'starlwr', config: { host: 'shiro.starlwr.com', uid: '' } })

    const twoSomeOk = parseExternalSonglistUrl('https://2some.ren/moling/songs')
    expect(twoSomeOk).toMatchObject({ ok: true, type: '2some', config: { slug: 'moling' } })

    const twoSomeMissing = parseExternalSonglistUrl('https://2some.ren/')
    expect(twoSomeMissing.ok).toBe(false)

    const sukiSub = parseExternalSonglistUrl('xitang.suki.live')
    expect(sukiSub).toMatchObject({ ok: true, type: 'suki', config: { slug: 'xitang' } })

    const sukiPath = parseExternalSonglistUrl('https://suki.live/u/xitang/playlist.json?t=123')
    expect(sukiPath).toMatchObject({ ok: true, type: 'suki', config: { slug: 'xitang' } })

    const unsupported = parseExternalSonglistUrl('https://example.com/songs')
    expect(unsupported.ok).toBe(false)

    expect(formatExternalSourceUrl('starlwr', { host: 'bot.starlwr.com', uid: '514442152' })).toBe(
      'https://bot.starlwr.com/songlist?uid=514442152'
    )
    expect(formatExternalSourceUrl('starlwr', { host: 'shio.songlist.cc', uid: '' })).toBe('https://shio.songlist.cc/')
    expect(formatExternalSourceUrl('suki', { slug: 'xitang' })).toBe('https://xitang.suki.live/')
  })

  test('starlwr adapter 支持三种线上地址请求参数（bot 传字符串 uid，独立域名默认传 0）', async () => {
    await expect(fetchStarlwrImport({ host: 'evil.example.com', uid: '12345' })).rejects.toThrow(/白名单/)
    await expect(fetchStarlwrImport({ host: 'bot.starlwr.com', uid: '' })).rejects.toThrow(/uid/)

    const sentBodies: Array<Record<string, unknown>> = []
    const mockFetcher = async (_input: string, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            title: '彪的歌单',
            subTitle: '点歌测试',
            backColor: '#FFEBCD',
            command: '点歌',
            roomId: 123456,
            backImage: 'https://example.com/a.jpg',
            gifts: { '1': { name: '小花花' } },
            songs: [
              { name: '晴天', singer: '周杰伦', language: '国语', style: '流行', pay: 30, guard: 1, gift: 1 },
              { name: '   ', singer: '空歌名跳过' }
            ]
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }

    const parsed1 = await fetchStarlwrImport({ host: 'bot.starlwr.com', uid: '514442152' }, { fetcher: mockFetcher })
    await fetchStarlwrImport({ host: 'shio.songlist.cc' }, { fetcher: mockFetcher })
    await fetchStarlwrImport({ host: 'shiro.starlwr.com', uid: '' }, { fetcher: mockFetcher })

    expect(sentBodies).toEqual([
      { url: 'bot.starlwr.com', uid: '514442152' },
      { url: 'shio.songlist.cc', uid: 0 },
      { url: 'shiro.starlwr.com', uid: 0 }
    ])

    expect(parsed1.rows).toHaveLength(1)
    expect(parsed1.rows[0]!.paid).toBe('30SC、舰长、小花花')
    expect(parsed1.configPatch?.title).toBe('彪的歌单')
    expect(parsed1.configPatch?.theme).toBeUndefined()
    expect(parsed1.configPatch?.orderTemplate).toBe('点歌 {title} {singer}')
    expect(parsed1.configPatch?.liveroomId).toBe('123456')
    expect(parsed1.warnings.length).toBe(1)
  })

  test('suki adapter 正确拉取 playlist.json 并映射歌曲字段', async () => {
    await expect(fetchSukiImport({ slug: 'BAD_SLUG!' })).rejects.toThrow(/主播标识/)

    let requestedUrl = ''
    const parsed = await fetchSukiImport(
      { slug: 'xitang' },
      {
        fetcher: async input => {
          requestedUrl = input
          return new Response(
            JSON.stringify({
              title: '兮唐 精选歌单合集',
              items: [
                {
                  title: '阿拉斯加海湾',
                  artist: '菲道尔',
                  language: '中文',
                  genre: '流行',
                  access: '免费',
                  note: '',
                  added_at: '2026-03-02'
                },
                {
                  title: '大鱼',
                  artist: '周深',
                  language: '中文',
                  genre: '古风',
                  access: '舰长',
                  note: '高音预警',
                  added_at: '2026-03-03'
                }
              ]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
      }
    )

    expect(requestedUrl).toMatch(/^https:\/\/suki\.live\/u\/xitang\/playlist\.json\?t=\d+$/)
    expect(parsed.rows).toHaveLength(2)
    expect(parsed.rows[0]).toEqual({
      title: '阿拉斯加海湾',
      singer: '菲道尔',
      lang: '中文',
      genre: '流行',
      sc: null,
      paid: null,
      remark: null,
      video: null
    })
    expect(parsed.rows[1]).toEqual({
      title: '大鱼',
      singer: '周深',
      lang: '中文',
      genre: '古风',
      sc: null,
      paid: '舰长',
      remark: '高音预警',
      video: null
    })
  })

  test('2some adapter 校验 slug / nextActionId 并正确解析多页 RSC 响应', async () => {
    await expect(fetchTwosomeImport({ slug: 'BAD_SLUG!', nextActionId: DEFAULT_2SOME_NEXT_ACTION_ID })).rejects.toThrow(
      /slug/
    )
    await expect(fetchTwosomeImport({ slug: 'moling', nextActionId: '' })).rejects.toThrow(/nextActionId/)

    let pageCalls = 0
    const parsed = await fetchTwosomeImport(
      { slug: 'moling', nextActionId: DEFAULT_2SOME_NEXT_ACTION_ID },
      {
        delayMs: 0,
        fetcher: async () => {
          pageCalls++
          const items =
            pageCalls === 1
              ? [
                  {
                    id: 1,
                    songName: '大鱼',
                    singers: ['周深'],
                    language: '国语',
                    genre: '古风',
                    sc: 50,
                    guardLevel: 'captain',
                    memo: '无'
                  }
                ]
              : []
          return new Response(`0:["$@1"]\n1:${JSON.stringify({ items })}\n`, { status: 200 })
        }
      }
    )

    expect(pageCalls).toBe(1)
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.rows[0]).toMatchObject({
      title: '大鱼',
      singer: '周深',
      lang: '国语',
      genre: '古风',
      paid: '50SC、舰长',
      remark: null
    })
  })
})

describe('P3-7 / P3-8 / P3-9 导入完整闭环：来源 CRUD、预览、1:N、覆盖、过期、回滚与导出', () => {
  test('来源 CRUD、409 重复类型冲突、外部抓取记录状态与错误', async () => {
    ctx = await createTestContext()
    const { userSession } = await setupAdminAndStreamer(ctx)

    // 创建 starlwr 来源
    const c1 = await ctx.req('/api/streamers/shio/sources', {
      method: 'POST',
      session: userSession,
      body: { type: 'starlwr', label: 'songlist.cc', config: { host: 'shio.songlist.cc', uid: '5986897' } }
    })
    expect(c1.status).toBe(201)
    const src1 = (await c1.json()) as { id: number; type: string; config: { host: string } }
    expect(src1.config.host).toBe('shio.songlist.cc')

    // 同主播同类型再建报 409
    const dup = await ctx.req('/api/streamers/shio/sources', {
      method: 'POST',
      session: userSession,
      body: { type: 'starlwr', label: 'dup', config: { host: 'shio.songlist.cc', uid: '5986897' } }
    })
    expect(dup.status).toBe(409)

    // 创建 2some 来源（默认填充 nextActionId）
    const c2 = await ctx.req('/api/streamers/shio/sources', {
      method: 'POST',
      session: userSession,
      body: { type: '2some', label: '2some', config: { slug: 'shio' } }
    })
    expect(c2.status).toBe(201)
    const src2 = (await c2.json()) as { id: number; config: { nextActionId: string } }
    expect(src2.config.nextActionId).toBe(DEFAULT_2SOME_NEXT_ACTION_ID)

    // 更新来源配置
    const patchRes = await ctx.req(`/api/streamers/shio/sources/${src2.id}`, {
      method: 'PATCH',
      session: userSession,
      body: { label: '2some新版', config: { slug: 'shio', nextActionId: 'abc123' } }
    })
    expect(patchRes.status).toBe(200)

    // 上游抓取失败时写入 import_sources.last_error
    const actor = ctx.deps.db.select().from(importSources).where(eq(importSources.id, src1.id)).get()!
    expect(actor.lastStatus).toBeNull()
    const userAcc = ctx.deps.db.query.accounts.findFirst({ where: (a, { eq: eqFn }) => eqFn(a.uid, '5986897') }).sync()!

    await expect(
      createSourceImportBatch(ctx.deps, {
        streamerId: 'shio',
        sourceType: 'starlwr',
        sourceId: src1.id,
        mode: 'append',
        actor: userAcc,
        fetcher: async () => new Response('boom', { status: 503 })
      })
    ).rejects.toThrow(/503/)

    const afterErr = ctx.deps.db.select().from(importSources).where(eq(importSources.id, src1.id)).get()!
    expect(afterErr.lastStatus).toBe('error')
    expect(afterErr.lastError).toContain('503')

    // 删除来源 204
    const delRes = await ctx.req(`/api/streamers/shio/sources/${src2.id}`, {
      method: 'DELETE',
      session: userSession
    })
    expect(delRes.status).toBe(204)
  })

  test('Excel staging 预览 → 1:N 拦截(422) → 覆盖应用(写审计+清staging) → 重复应用(409) → export.xlsx 回读', async () => {
    ctx = await createTestContext()
    const { userSession } = await setupAdminAndStreamer(ctx)

    // 先手工创建两首同名歌曲（制造 1:N 冲突）和一首待被 replace 软删的旧歌
    const s1 = (await (
      await ctx.req('/api/streamers/shio/songs', {
        method: 'POST',
        session: userSession,
        body: { title: '晴天', singer: '手工歌手1', lang: '国语', genre: '流行' }
      })
    ).json()) as { song: { id: number } }
    const s2 = (await (
      await ctx.req('/api/streamers/shio/songs', {
        method: 'POST',
        session: userSession,
        body: { title: '晴天', singer: '手工歌手2', lang: '国语', genre: '民谣' }
      })
    ).json()) as { song: { id: number } }
    const oldSong = (await (
      await ctx.req('/api/streamers/shio/songs', {
        method: 'POST',
        session: userSession,
        body: { title: '旧歌将被软删', singer: '旧歌手', lang: '国语', genre: '摇滚' }
      })
    ).json()) as { song: { id: number } }

    // 上传 Excel（覆盖模式，附带站点配置表但应被完全忽略）
    const bytes = await buildExcelBytes(
      [
        ['晴天', 'Excel新歌手', '国语', '流行', '30SC'],
        ['全新曲目', '新歌手', '日语', '日系']
      ],
      [
        ['歌单标题', '不应被读取的标题'],
        ['主题色', '#52C41A']
      ]
    )

    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(bytes)]), 'songs.xlsx')
    form.append('mode', 'replace')

    const uploadRes = await ctx.req('/api/streamers/shio/imports/excel', {
      method: 'POST',
      session: userSession,
      formData: form
    })
    expect(uploadRes.status).toBe(201)
    const created = (await uploadRes.json()) as {
      batchId: number
      summary: { pendingRows: number; pendingGroups: number; conflictGroups: number }
    }
    expect(created.summary.conflictGroups).toBe(1)
    expect(created.summary.pendingGroups).toBe(1)
    expect(created.summary.pendingRows).toBe(1)

    // 预览接口返回 1:N 分组，且 Excel 不返回 configPatch
    const previewRes = await ctx.req(`/api/imports/${created.batchId}?filter=conflicts`, {
      session: userSession
    })
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as {
      groups: Array<{
        conflictKind: string
        matches: Array<{ songId: number }>
        rows: Array<{ rowNo: number; decision: string }>
      }>
      configPatch: { title?: string } | null
    }
    expect(preview.groups).toHaveLength(1)
    expect(preview.groups[0]!.conflictKind).toBe('multi')
    expect(preview.groups[0]!.matches).toHaveLength(2)
    expect(preview.groups[0]!.rows[0]!.decision).toBe('pending')
    expect(preview.configPatch).toBeNull()

    // 未决行直接 apply → 422 IMPORT_PENDING_DECISIONS
    const pendingErr = await ctx.req(`/api/imports/${created.batchId}/apply`, {
      method: 'POST',
      session: userSession,
      body: { decisions: [], syncConfig: true }
    })
    expect(pendingErr.status).toBe(422)
    const pendingBody = (await pendingErr.json()) as { error: { code: string } }
    expect(pendingBody.error.code).toBe('IMPORT_PENDING_DECISIONS')

    // 1:N 自由勾选：保留 s1，移除 s2，同时导入本次新增的「晴天」
    const applyRes = await ctx.req(`/api/imports/${created.batchId}/apply`, {
      method: 'POST',
      session: userSession,
      body: {
        decisions: [{ rowNo: 1, decision: 'force_new' }],
        keepSongIds: [s1.song.id],
        removeSongIds: [s2.song.id],
        syncConfig: true
      }
    })
    expect(applyRes.status).toBe(200)
    const applied = (await applyRes.json()) as {
      stats: { added: number; updated: number; skipped: number; deleted: number }
    }
    expect(applied.stats).toEqual({ added: 2, updated: 0, skipped: 0, deleted: 2 })

    // 验证 s1 保持原样未删，s2 与 oldSong 已软删；站点标题未被 Excel 改动；staging 已清空
    const s1After = ctx.deps.db.select().from(songs).where(eq(songs.id, s1.song.id)).get()!
    expect(s1After.deletedAt).toBeNull()
    expect(s1After.singer).toBe('手工歌手1')

    const s2After = ctx.deps.db.select().from(songs).where(eq(songs.id, s2.song.id)).get()!
    expect(s2After.deletedAt).not.toBeNull()

    const oldAfter = ctx.deps.db.select().from(songs).where(eq(songs.id, oldSong.song.id)).get()!
    expect(oldAfter.deletedAt).not.toBeNull()

    const streamerAfter = ctx.deps.db.select().from(streamers).where(eq(streamers.id, 'shio')).get()!
    expect(streamerAfter.title).toBe('测试歌单')

    const remainingStaging = ctx.deps.db
      .select()
      .from(importStaging)
      .where(eq(importStaging.batchId, created.batchId))
      .all()
    expect(remainingStaging).toHaveLength(0)

    // 审计日志必须记录 import_replaced
    const audits = ctx.deps.db.select().from(auditLogs).where(eq(auditLogs.action, 'import_replaced')).all()
    expect(audits).toHaveLength(1)

    // 重复 apply 返回 409 CONFLICT
    const doubleApply = await ctx.req(`/api/imports/${created.batchId}/apply`, {
      method: 'POST',
      session: userSession,
      body: { decisions: [] }
    })
    expect(doubleApply.status).toBe(409)

    // GET /api/streamers/:id/export.xlsx 别名接口导出有效 Excel 并可回读
    const exportRes = await ctx.req('/api/streamers/shio/export.xlsx', { session: userSession })
    expect(exportRes.status).toBe(200)
    const exportedBuf = await exportRes.arrayBuffer()
    const reParsed = await parseExcelBuffer(exportedBuf, { maxBytes: 5 * 1024 * 1024, maxRows: 1000 })
    expect(reParsed.rows.map(r => r.title)).toEqual(['晴天', '全新曲目', '晴天'])
  })

  test('1 对 1 重名三选一：保留已有 / 保留本次去掉已有 / 两者都保留（追加与全部替换均正确）', async () => {
    ctx = await createTestContext()
    const { userSession } = await setupAdminAndStreamer(ctx)

    // 创建 3 首已有歌曲：A、B、C
    const sA = (await (
      await ctx.req('/api/streamers/shio/songs', {
        method: 'POST',
        session: userSession,
        body: { title: '歌曲A', singer: '旧歌手A', lang: '国语', genre: '流行' }
      })
    ).json()) as { song: { id: number; position: number } }
    const sB = (await (
      await ctx.req('/api/streamers/shio/songs', {
        method: 'POST',
        session: userSession,
        body: { title: '歌曲B', singer: '旧歌手B', lang: '国语', genre: '流行' }
      })
    ).json()) as { song: { id: number; position: number } }
    const sC = (await (
      await ctx.req('/api/streamers/shio/songs', {
        method: 'POST',
        session: userSession,
        body: { title: '歌曲C', singer: '旧歌手C', lang: '国语', genre: '流行' }
      })
    ).json()) as { song: { id: number; position: number } }

    // 追加导入：A 保留已有、B 用本次替换已有、C 两者都保留
    const bytes1 = await buildExcelBytes([
      ['歌曲A', '新歌手A', '国语', '摇滚'],
      ['歌曲B', '新歌手B', '日语', '日系'],
      ['歌曲C', '新歌手C', '粤语', '民谣']
    ])
    const form1 = new FormData()
    form1.append('file', new Blob([new Uint8Array(bytes1)]), 'append.xlsx')
    form1.append('mode', 'append')
    const up1 = await ctx.req('/api/streamers/shio/imports/excel', {
      method: 'POST',
      session: userSession,
      formData: form1
    })
    expect(up1.status).toBe(201)
    const b1 = (await up1.json()) as { batchId: number; summary: { oneToOneGroups: number; pendingGroups: number } }
    expect(b1.summary.oneToOneGroups).toBe(3)
    expect(b1.summary.pendingGroups).toBe(0)

    const ap1 = await ctx.req(`/api/imports/${b1.batchId}/apply`, {
      method: 'POST',
      session: userSession,
      body: {
        defaultOneToOneAction: 'keep_existing',
        decisions: [
          { rowNo: 2, decision: 'add_anyway' },
          { rowNo: 3, decision: 'add_anyway' }
        ],
        keepSongIds: [sC.song.id],
        removeSongIds: [sB.song.id]
      }
    })
    expect(ap1.status).toBe(200)
    const ap1Body = (await ap1.json()) as {
      stats: { added: number; updated: number; skipped: number; deleted: number }
    }
    expect(ap1Body.stats).toEqual({ added: 2, updated: 0, skipped: 1, deleted: 1 })

    const activeAfterAppend = ctx.deps.db
      .select()
      .from(songs)
      .where(eq(songs.streamerId, 'shio'))
      .all()
      .filter(s => s.deletedAt === null)
    // A 保留原样、B 已替换为新歌手B且继承原位置、C 保留两条
    expect(activeAfterAppend.filter(s => s.title === '歌曲A').map(s => s.singer)).toEqual(['旧歌手A'])
    const activeB = activeAfterAppend.filter(s => s.title === '歌曲B')
    expect(activeB.map(s => s.singer)).toEqual(['新歌手B'])
    expect(activeB[0]!.position).toBe(sB.song.position)
    expect(
      activeAfterAppend
        .filter(s => s.title === '歌曲C')
        .map(s => s.singer)
        .sort()
    ).toEqual(['新歌手C', '旧歌手C'])

    // 全部替换模式：歌曲A 选择「保留已有，放弃本次新增」时，歌曲A 必须保住不被软删
    const bytes2 = await buildExcelBytes([['歌曲A', '再次修改的A', '国语', '流行']])
    const form2 = new FormData()
    form2.append('file', new Blob([new Uint8Array(bytes2)]), 'replace.xlsx')
    form2.append('mode', 'replace')
    const up2 = await ctx.req('/api/streamers/shio/imports/excel', {
      method: 'POST',
      session: userSession,
      formData: form2
    })
    const b2 = (await up2.json()) as { batchId: number }

    const ap2 = await ctx.req(`/api/imports/${b2.batchId}/apply`, {
      method: 'POST',
      session: userSession,
      body: { defaultOneToOneAction: 'keep_existing' }
    })
    expect(ap2.status).toBe(200)

    const activeAfterReplace = ctx.deps.db
      .select()
      .from(songs)
      .where(eq(songs.streamerId, 'shio'))
      .all()
      .filter(s => s.deletedAt === null)
    expect(activeAfterReplace).toHaveLength(1)
    expect(activeAfterReplace[0]!.id).toBe(sA.song.id)
    expect(activeAfterReplace[0]!.singer).toBe('旧歌手A')
  })

  test('批次取消立即清空 staging；过期批次返回 410 IMPORT_EXPIRED 且 cleanup 定时清理生效', async () => {
    ctx = await createTestContext()
    const { userSession } = await setupAdminAndStreamer(ctx)

    const bytes = await buildExcelBytes([['海阔天空', 'Beyond', '粤语', '摇滚']])
    const mkUpload = async () => {
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(bytes)]), 'a.xlsx')
      form.append('mode', 'append')
      const r = await ctx!.req('/api/streamers/shio/imports/excel', {
        method: 'POST',
        session: userSession,
        formData: form
      })
      return ((await r.json()) as { batchId: number }).batchId
    }

    // 1) 取消批次
    const bCancel = await mkUpload()
    const delRes = await ctx.req(`/api/imports/${bCancel}`, { method: 'DELETE', session: userSession })
    expect(delRes.status).toBe(204)
    expect(ctx.deps.db.select().from(importStaging).where(eq(importStaging.batchId, bCancel)).all()).toHaveLength(0)

    // 2) 过期批次返回 410
    const bExpire = await mkUpload()
    ctx.deps.db
      .update(importBatches)
      .set({ expiresAt: '2020-01-01T00:00:00.000Z', createdAt: '2020-01-01T00:00:00.000Z' })
      .where(eq(importBatches.id, bExpire))
      .run()

    const expPreview = await ctx.req(`/api/imports/${bExpire}`, { session: userSession })
    expect(expPreview.status).toBe(410)
    const expApply = await ctx.req(`/api/imports/${bExpire}/apply`, {
      method: 'POST',
      session: userSession,
      body: { decisions: [] }
    })
    expect(expApply.status).toBe(410)

    // 3) 定时清理：过期批次标 expired + 删 staging，同时超过 7 天一并清理
    const cleaned = cleanupExpiredImports(ctx.deps.db, new Date('2026-12-08T00:00:00.000Z'))
    expect(cleaned.expiredBatches).toBe(1)
    expect(cleaned.purgedBatches).toBe(1)
  })

  test('粘贴网址一键导入：自动保存/更新来源、支持 suki.live 写入 DB 与校验非法网址', async () => {
    ctx = await createTestContext()
    const { userSession } = await setupAdminAndStreamer(ctx)
    const userAcc = ctx.deps.db.query.accounts.findFirst({ where: (a, { eq: eqFn }) => eqFn(a.uid, '5986897') }).sync()!

    // 不支持的网址通过 HTTP 路由返回 422
    const badRes = await ctx.req('/api/streamers/shio/imports/url', {
      method: 'POST',
      session: userSession,
      body: { url: 'https://bot.starlwr.com/songlist', mode: 'append' }
    })
    expect(badRes.status).toBe(422)

    // suki.live 网址自动识别、写入 import_sources 并创建预览批次
    const created = await createUrlImportBatch(ctx.deps, {
      streamerId: 'shio',
      url: 'xitang.suki.live',
      mode: 'append',
      actor: userAcc,
      fetcher: async () =>
        new Response(
          JSON.stringify({
            items: [
              { title: '阿拉斯加海湾', artist: '菲道尔', language: '中文', genre: '流行', access: '免费', note: '' }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    })
    expect(created.sourceType).toBe('suki')
    expect(created.summary.total).toBe(1)

    // 应用导入后 songs.source='suki' 满足 SQLite CHECK 约束
    const applyRes = await ctx.req(`/api/imports/${created.batchId}/apply`, {
      method: 'POST',
      session: userSession,
      body: {}
    })
    expect(applyRes.status).toBe(200)

    const savedSongs = ctx.deps.db.select().from(songs).where(eq(songs.streamerId, 'shio')).all()
    expect(savedSongs).toHaveLength(1)
    expect(savedSongs[0]!.source).toBe('suki')
    expect(savedSongs[0]!.title).toBe('阿拉斯加海湾')

    const savedSources = ctx.deps.db.select().from(importSources).where(eq(importSources.streamerId, 'shio')).all()
    expect(savedSources).toHaveLength(1)
    expect(savedSources[0]!.type).toBe('suki')
  })
})

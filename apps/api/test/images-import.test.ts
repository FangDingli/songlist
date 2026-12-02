import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ExcelJS from 'exceljs'
import { createTestContext, seedDefaultAdmin, type TestContext } from './helpers'

const REPO_ROOT = resolve(import.meta.dir, '../../..')
const SAMPLE_JPG = join(REPO_ROOT, 'public/bg/shio/desktop.jpg')

let ctx: TestContext | null = null

afterEach(async () => {
  if (ctx) {
    await ctx.cleanup()
    ctx = null
  }
})

async function buildSampleXlsxBuffer(rows: Array<Array<string | number>>): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook()
  const sheet = wb.addWorksheet('歌曲列表')
  sheet.addRow(['歌名', '歌手', '语种', '类型', '付费', '歌切', '备注'])
  for (const r of rows) {
    sheet.addRow(r)
  }
  const ab = await wb.xlsx.writeBuffer()
  return new Uint8Array(ab as ArrayBuffer)
}

describe('P1-10 背景图上传管线 & P1-18 Excel 简单导入', () => {
  test('上传 JPG 生成双版 WebP、重复同图返回 200 unchanged、发布输出 bg、删除归档不写审计', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'shio', uid: '400001', title: '溪璐歌单', password: 'ShioPassword!2026' }
    })

    const jpgBytes = new Uint8Array(await Bun.file(SAMPLE_JPG).arrayBuffer())
    const form = new FormData()
    form.append('file', new File([jpgBytes], 'bg.jpg', { type: 'image/jpeg' }))

    const up1 = await ctx.req('/api/streamers/shio/backgrounds', {
      method: 'POST',
      session: admin.session,
      formData: form
    })
    expect(up1.status).toBe(201)
    const d1 = (await up1.json()) as {
      background: { hash: string; width: number; height: number; mobileUrl: string; desktopUrl: string }
      dataRev: number
    }
    expect(d1.background.width).toBe(1920)
    expect(d1.background.height).toBe(1080)
    expect(d1.background.mobileUrl).toContain(`/bg/shio/${d1.background.hash}-mobile.webp`)

    // 相同图片再次上传返回 200 unchanged，dataRev 不递增
    const form2 = new FormData()
    form2.append('file', new File([jpgBytes], 'bg-dup.jpg', { type: 'image/jpeg' }))
    const up2 = await ctx.req('/api/streamers/shio/backgrounds', {
      method: 'POST',
      session: admin.session,
      formData: form2
    })
    expect(up2.status).toBe(200)
    expect(((await up2.json()) as { unchanged: boolean; dataRev: number }).unchanged).toBe(true)

    // 加歌并发布，验证 bg WebP 文件已写出到发布目录
    await ctx.req('/api/streamers/shio/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: '晴天', singer: '周杰伦', lang: '国语', genre: '流行' }
    })
    expect((await ctx.req('/api/streamers/shio/publish', { method: 'POST', session: admin.session })).status).toBe(200)
    expect(existsSync(join(ctx.deps.env.PUBLISH_DIR, `bg/shio/${d1.background.hash}-mobile.webp`))).toBe(true)
    expect(existsSync(join(ctx.deps.env.PUBLISH_DIR, `bg/shio/${d1.background.hash}-desktop.webp`))).toBe(true)

    // 拒绝 SVG 上传（即便伪造 image/jpeg MIME）
    const svgForm = new FormData()
    svgForm.append(
      'file',
      new File([new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')], 'evil.jpg', {
        type: 'image/jpeg'
      })
    )
    const svgRes = await ctx.req('/api/streamers/shio/backgrounds', {
      method: 'POST',
      session: admin.session,
      formData: svgForm
    })
    expect(svgRes.status).toBe(415)

    // 删除背景图：204，归档且不新增审计日志
    const auditBefore = (
      (await (await ctx.req('/api/admin/audit', { session: admin.session })).json()) as { total: number }
    ).total

    const delRes = await ctx.req('/api/streamers/shio/backgrounds', {
      method: 'DELETE',
      session: admin.session
    })
    expect(delRes.status).toBe(204)

    const auditAfter = (
      (await (await ctx.req('/api/admin/audit', { session: admin.session })).json()) as { total: number }
    ).total
    expect(auditAfter).toBe(auditBefore)
  })

  test('P1-18 excel-simple：ExcelJS 解析追加与全量覆盖（需 confirm + 写 import_replaced 审计）', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'shio', uid: '400002', title: '溪璐歌单', password: 'ShioPassword!2026' }
    })

    // 追加导入
    const xlsx1 = await buildSampleXlsxBuffer([
      ['晴天', '周杰伦;阿信', '国语', '流行/怀旧', '', 'BV1xx', '备注1'],
      ['稻香', '', '', '民谣', '30SC', '', '']
    ])
    const f1 = new FormData()
    f1.append(
      'file',
      new File([xlsx1], 'songs.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    )
    f1.append('mode', 'append')

    const res1 = await ctx.req('/api/streamers/shio/imports/excel-simple', {
      method: 'POST',
      session: admin.session,
      formData: f1
    })
    expect(res1.status).toBe(200)
    const d1 = (await res1.json()) as { stats: { added: number; deleted: number } }
    expect(d1.stats).toEqual({ added: 2, deleted: 0 })

    const songsAfter1 = (await (await ctx.req('/api/streamers/shio/songs', { session: admin.session })).json()) as {
      items: Array<{ title: string; singer: string; lang: string }>
    }
    expect(songsAfter1.items[0]!.singer).toBe('周杰伦、阿信')
    expect(songsAfter1.items[1]!.singer).toBe('未知')
    expect(songsAfter1.items[1]!.lang).toBe('未知')

    // 全量覆盖缺少 confirm 返回 422
    const xlsx2 = await buildSampleXlsxBuffer([['新歌一', '歌手X', '日语', '摇滚', '', '', '']])
    const f2Bad = new FormData()
    f2Bad.append('file', new File([xlsx2], 'replace.xlsx'))
    f2Bad.append('mode', 'replace')
    f2Bad.append('confirm', 'wrong')
    expect(
      (
        await ctx.req('/api/streamers/shio/imports/excel-simple', {
          method: 'POST',
          session: admin.session,
          formData: f2Bad
        })
      ).status
    ).toBe(422)

    // 全量覆盖成功：旧歌软删，写入 import_replaced 审计
    const f2 = new FormData()
    f2.append('file', new File([xlsx2], 'replace.xlsx'))
    f2.append('mode', 'replace')
    f2.append('confirm', 'shio')
    const res2 = await ctx.req('/api/streamers/shio/imports/excel-simple', {
      method: 'POST',
      session: admin.session,
      formData: f2
    })
    expect(res2.status).toBe(200)
    const d2 = (await res2.json()) as { stats: { added: number; deleted: number } }
    expect(d2.stats).toEqual({ added: 1, deleted: 2 })

    const audit = (await (
      await ctx.req('/api/admin/audit?action=import_replaced', { session: admin.session })
    ).json()) as { total: number }
    expect(audit.total).toBe(1)

    // 非 xlsx 文件拒绝返回 415
    const badFileForm = new FormData()
    badFileForm.append('file', new File([new TextEncoder().encode('not-an-excel')], 'bad.xlsx'))
    badFileForm.append('mode', 'append')
    expect(
      (
        await ctx.req('/api/streamers/shio/imports/excel-simple', {
          method: 'POST',
          session: admin.session,
          formData: badFileForm
        })
      ).status
    ).toBe(415)
  })
})

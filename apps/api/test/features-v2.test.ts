import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ExcelJS from 'exceljs'
import { parseExcelBuffer } from '../src/importers/excel'
import { createTestContext, seedDefaultAdmin, type TestContext } from './helpers'

const REPO_ROOT = resolve(import.meta.dir, '../../..')
const SAMPLE_DESKTOP = join(REPO_ROOT, 'public/bg/shio/desktop.jpg')

let ctx: TestContext | null = null

afterEach(async () => {
  if (ctx) {
    await ctx.cleanup()
    ctx = null
  }
})

describe('新增能力：全量拉取/导出、直播间权限、头像跳转、双端背景与实时预览', () => {
  test('songs?all=true 与 songs/export 导出模板可被 parseExcelBuffer 无损回读', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    const createRes = await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: {
        id: 'alpha',
        uid: '500001',
        title: '测试歌单',
        liveroomId: '888888',
        password: 'AlphaPassword!2026'
      }
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { streamer: { liveroomId: string | null } }
    expect(created.streamer.liveroomId).toBe('888888')

    await ctx.req('/api/streamers/alpha/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: '晴天', singer: '周杰伦', lang: '国语', genre: '流行', paid: '30SC', remark: '原调' }
    })
    await ctx.req('/api/streamers/alpha/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: 'Lemon', singer: '米津玄师', lang: '日语', genre: '日系', video: 'BV1xx411c7mD' }
    })

    const allRes = await ctx.req('/api/streamers/alpha/songs?all=true', { session: admin.session })
    expect(allRes.status).toBe(200)
    const allData = (await allRes.json()) as { items: Array<{ title: string }>; total: number }
    expect(allData.total).toBe(2)
    expect(allData.items.map(s => s.title)).toEqual(['晴天', 'Lemon'])

    const exportRes = await ctx.req('/api/streamers/alpha/songs/export', { session: admin.session })
    expect(exportRes.status).toBe(200)
    const buf = await exportRes.arrayBuffer()

    // 确认导出文件仅包含「歌曲列表」1 个工作表，不包含「站点配置」
    const exportedWb = new ExcelJS.Workbook()
    await exportedWb.xlsx.load(buf)
    expect(exportedWb.worksheets).toHaveLength(1)
    expect(exportedWb.worksheets[0]!.name).toBe('歌曲列表')

    const parsed = await parseExcelBuffer(buf, { maxBytes: 5 * 1024 * 1024, maxRows: 1000 })
    expect(parsed.rows).toHaveLength(2)
    expect(parsed.rows[0]!.title).toBe('晴天')
    expect(parsed.rows[0]!.paid).toBe('30SC')
    expect(parsed.rows[1]!.video).toBe('BV1xx411c7mD')

    // 确认 parseExcelBuffer 严格仅读取第一个工作表 Sheet1，忽略 Sheet2（即便 Sheet2 命名为「歌曲列表」）
    const multiWb = new ExcelJS.Workbook()
    const sheet1 = multiWb.addWorksheet('自定义Sheet1')
    sheet1.addRow(['歌名', '歌手', '语种', '类型', '付费', '歌切', '备注'])
    sheet1.addRow(['仅Sheet1歌曲', '歌手A', '国语', '流行', '', '', ''])
    const sheet2 = multiWb.addWorksheet('歌曲列表')
    sheet2.addRow(['歌名', '歌手', '语种', '类型', '付费', '歌切', '备注'])
    sheet2.addRow(['不应读取的Sheet2歌曲', '歌手B', '日语', '日系', '', '', ''])
    const multiBuf = (await multiWb.xlsx.writeBuffer()) as ArrayBuffer
    const multiParsed = await parseExcelBuffer(multiBuf, { maxBytes: 5 * 1024 * 1024, maxRows: 1000 })
    expect(multiParsed.rows).toHaveLength(1)
    expect(multiParsed.rows[0]!.title).toBe('仅Sheet1歌曲')

    // 确认标准模板下载接口返回合法 .xlsx
    const tplRes = await ctx.req('/api/templates/songlist.xlsx', { session: admin.session })
    expect(tplRes.status).toBe(200)
    const tplBytes = new Uint8Array(await tplRes.arrayBuffer())
    expect(tplBytes[0]).toBe(0x50)
    expect(tplBytes[1]).toBe(0x4b)
  })

  test('非管理员禁止修改 liveroomId，管理员可改直播间，主播可配置 avatarLinkTarget', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    const createRes = await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'shio', uid: '500002', title: '溪璐', liveroomId: '111222', password: 'ShioPassword!2026' }
    })
    const created = (await createRes.json()) as { account: { id: number } }

    // 主播登录并改密
    const loginRes = await ctx.login('500002', 'ShioPassword!2026')
    expect(loginRes.res.status).toBe(200)
    const userSession = loginRes.session!

    const cpRes = await ctx.req('/api/auth/password', {
      method: 'POST',
      session: userSession,
      body: { currentPassword: 'ShioPassword!2026', newPassword: 'ShioNewPassword!2026' }
    })
    expect(cpRes.status).toBe(204)

    // 非管理员修改 liveroomId 应返回 403
    const forbiddenRes = await ctx.req('/api/streamers/shio', {
      method: 'PATCH',
      session: userSession,
      body: { liveroomId: '999999' }
    })
    expect(forbiddenRes.status).toBe(403)

    // 非管理员可以修改 avatarLinkTarget 与 emptyFieldText
    const okRes = await ctx.req('/api/streamers/shio', {
      method: 'PATCH',
      session: userSession,
      body: { avatarLinkTarget: 'profile', emptyFieldText: '待补充' }
    })
    expect(okRes.status).toBe(200)
    const detail = (await okRes.json()) as { avatarLinkTarget: string; emptyFieldText: string | null }
    expect(detail.avatarLinkTarget).toBe('profile')
    expect(detail.emptyFieldText).toBe('待补充')

    // 清空 emptyFieldText 后恢复 null（观众端不展示占位文案）
    const clearRes = await ctx.req('/api/streamers/shio', {
      method: 'PATCH',
      session: userSession,
      body: { emptyFieldText: '' }
    })
    expect(clearRes.status).toBe(200)
    const cleared = (await clearRes.json()) as { emptyFieldText: string | null }
    expect(cleared.emptyFieldText).toBeNull()

    // 管理员通过账号接口修改直播间 ID
    const changeLive = await ctx.req(`/api/admin/accounts/${created.account.id}`, {
      method: 'PATCH',
      session: admin.session,
      body: { action: 'change_liveroom', liveroomId: '333444' }
    })
    expect(changeLive.status).toBe(200)
    const updatedDetail = (await (await ctx.req('/api/streamers/shio', { session: admin.session })).json()) as {
      liveroomId: string | null
    }
    expect(updatedDetail.liveroomId).toBe('333444')
  })

  test('双端背景图独立上传、预览文件接口、独立删除与草稿 preview 接口', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'shio', uid: '500003', title: '溪璐歌单', password: 'ShioPassword!2026' }
    })

    const desktopBytes = new Uint8Array(await Bun.file(SAMPLE_DESKTOP).arrayBuffer())
    const mobileTmp = join(ctx.workDir, 'sample-mobile.png')
    await new Bun.Image(SAMPLE_DESKTOP).resize(450, 800, { fit: 'inside' }).png().write(mobileTmp)
    const mobileBytes = new Uint8Array(await Bun.file(mobileTmp).arrayBuffer())

    // 1. 单独上传宽屏背景
    const fdDesktop = new FormData()
    fdDesktop.append('file', new File([desktopBytes], 'desktop.jpg', { type: 'image/jpeg' }))
    fdDesktop.append('slot', 'desktop')
    const upDesktop = await ctx.req('/api/streamers/shio/backgrounds', {
      method: 'POST',
      session: admin.session,
      formData: fdDesktop
    })
    expect(upDesktop.status).toBe(201)
    const dDesk = (await upDesktop.json()) as {
      backgrounds: { desktop: { hash: string; previewUrl: string } | null; mobile: unknown }
    }
    expect(dDesk.backgrounds.desktop).not.toBeNull()
    expect(dDesk.backgrounds.mobile).toBeNull()

    // 2. 单独上传窄屏背景（不覆盖宽屏槽位）
    const fdMobile = new FormData()
    fdMobile.append('file', new File([mobileBytes], 'mobile.png', { type: 'image/png' }))
    fdMobile.append('slot', 'mobile')
    const upMobile = await ctx.req('/api/streamers/shio/backgrounds', {
      method: 'POST',
      session: admin.session,
      formData: fdMobile
    })
    expect(upMobile.status).toBe(201)
    const dMob = (await upMobile.json()) as {
      backgrounds: { desktop: { hash: string } | null; mobile: { hash: string } | null }
    }
    expect(dMob.backgrounds.desktop?.hash).toBe(dDesk.backgrounds.desktop!.hash)
    expect(dMob.backgrounds.mobile).not.toBeNull()
    expect(dMob.backgrounds.mobile?.hash).not.toBe(dMob.backgrounds.desktop?.hash)

    // 3. 鉴权预览文件接口可读
    const fileRes = await ctx.req('/api/streamers/shio/backgrounds/file/desktop', { session: admin.session })
    expect(fileRes.status).toBe(200)
    expect(fileRes.headers.get('content-type')).toBe('image/webp')

    // 4. 草稿预览接口包含未发布歌曲与背景图鉴权地址
    await ctx.req('/api/streamers/shio/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: '草稿曲目', singer: '歌手A', lang: '国语', genre: '流行' }
    })
    const previewRes = await ctx.req('/api/streamers/shio/preview', { session: admin.session })
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as {
      config: { bg?: { desktop?: string; mobile?: string } }
      songs: Array<{ title: string }>
      dirty: boolean
    }
    expect(preview.dirty).toBe(true)
    expect(preview.songs.map(s => s.title)).toEqual(['草稿曲目'])
    expect(preview.config.bg?.desktop).toContain('/api/streamers/shio/backgrounds/file/desktop')
    expect(preview.config.bg?.mobile).toContain('/api/streamers/shio/backgrounds/file/mobile')

    // 5. 发布输出两个独立 hash 的 WebP
    const pubRes = await ctx.req('/api/streamers/shio/publish', { method: 'POST', session: admin.session })
    expect(pubRes.status).toBe(200)
    expect(existsSync(join(ctx.deps.env.PUBLISH_DIR, `bg/shio/${dMob.backgrounds.desktop!.hash}-desktop.webp`))).toBe(
      true
    )
    expect(existsSync(join(ctx.deps.env.PUBLISH_DIR, `bg/shio/${dMob.backgrounds.mobile!.hash}-mobile.webp`))).toBe(
      true
    )

    // 6. 仅删除 mobile 槽位，desktop 保留
    const delMob = await ctx.req('/api/streamers/shio/backgrounds?slot=mobile', {
      method: 'DELETE',
      session: admin.session
    })
    expect(delMob.status).toBe(204)
    const detailAfter = (await (await ctx.req('/api/streamers/shio', { session: admin.session })).json()) as {
      backgrounds: { desktop: unknown; mobile: unknown }
    }
    expect(detailAfter.backgrounds.desktop).not.toBeNull()
    expect(detailAfter.backgrounds.mobile).toBeNull()
  })
})

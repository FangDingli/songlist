import { describe, expect, test } from 'bun:test'
import {
  buildOverlayUrl,
  DEFAULT_OVERLAY_CONFIG,
  deriveSeed,
  encodeOverlayConfig,
  filterOverlaySongs,
  getMissingSongFields,
  isBlankOrUnknown,
  isIncompleteSong,
  isPaidSong,
  isValidStreamerId,
  normalizeAlias,
  normalizeId,
  normalizeTitle,
  parseOverlayConfig,
  resolveDisplayField,
  songLangs,
  songTags
} from '@songlist/shared'
import { AppError } from '../src/lib/errors'
import { sha256, stableStringify } from '../src/lib/hash'
import { tryWithLock, withLock } from '../src/lib/lock'
import { assertStrongPassword } from '../src/lib/password'
import { buildPublishedConfig, projectSong } from '../src/modules/publish/projection'
import type { SongRow, StreamerRow } from '../src/db/schema'

describe('共享纯函数与工具单元测试', () => {
  test('normalizeTitle 处理全半角、大小写、连续空白与零宽字符', () => {
    expect(normalizeTitle('  ＡＢＣ\u200B  Def  ')).toBe('abc def')
    expect(normalizeTitle('晴天（Live）')).toBe('晴天(live)')
    expect(normalizeTitle('')).toBe('')
  })

  test('normalizeId 与 isValidStreamerId 校验合法 slug 与保留段', () => {
    expect(normalizeId('  Shio-01 ')).toBe('shio-01')
    expect(isValidStreamerId('shio')).toBe(true)
    expect(isValidStreamerId('SHIO-2')).toBe(true)
    expect(isValidStreamerId('api')).toBe(false)
    expect(isValidStreamerId('admin')).toBe(false)
    expect(isValidStreamerId('鸡蛋饼')).toBe(false)
    expect(isValidStreamerId('a_b')).toBe(false)
    expect(isValidStreamerId('a'.repeat(33))).toBe(false)
    expect(normalizeAlias('  鸡蛋饼  ')).toBe('鸡蛋饼')
  })

  test('songTags / songLangs / isPaidSong 与观众侧语义一致', () => {
    expect(songTags({ genre: '流行;摇滚、民谣/流行' })).toEqual(['流行', '摇滚', '民谣'])
    expect(songTags({ genre: '' })).toEqual([])
    expect(songLangs({ lang: '闽南话+国语＋日语/国语' })).toEqual(['闽南话', '国语', '日语'])
    expect(isPaidSong({ paid: '舰长', sc: null })).toBe(true)
    expect(isPaidSong({ paid: null, sc: '30' })).toBe(true)
    expect(isPaidSong({ paid: null, sc: '0' })).toBe(false)
    expect(isPaidSong({ paid: '', sc: null })).toBe(false)
  })

  test('isBlankOrUnknown / resolveDisplayField / isIncompleteSong 准确判定缺失字段', () => {
    expect(isBlankOrUnknown('')).toBe(true)
    expect(isBlankOrUnknown('   ')).toBe(true)
    expect(isBlankOrUnknown('未知')).toBe(true)
    expect(isBlankOrUnknown('国语')).toBe(false)

    expect(resolveDisplayField('未知', null)).toBe('')
    expect(resolveDisplayField('', '待补充')).toBe('待补充')
    expect(resolveDisplayField('未知', '未知')).toBe('未知')
    expect(resolveDisplayField('周杰伦', '未知')).toBe('周杰伦')

    expect(getMissingSongFields({ singer: '周杰伦', lang: '国语', genre: '流行' })).toEqual([])
    expect(isIncompleteSong({ singer: '周杰伦', lang: '国语', genre: '流行' })).toBe(false)
    expect(getMissingSongFields({ singer: '未知', lang: '', genre: '未知' })).toEqual(['歌手', '语种', '曲风'])
    expect(isIncompleteSong({ singer: '周杰伦', lang: '国语', genre: '' })).toBe(true)
  })

  test('deriveSeed 保留中性色并调整浅淡种子色', () => {
    expect(deriveSeed('#888888')).toBe('#888888')
    const adjusted = deriveSeed('#f8e8d4')
    expect(adjusted).toMatch(/^#[0-9a-f]{6}$/)
    expect(adjusted).not.toBe('#f8e8d4')
  })

  test('stableStringify + sha256 对不同键序生成相同摘要', () => {
    const a = { b: 2, a: 1, nested: { y: true, x: false } }
    const b = { nested: { x: false, y: true }, a: 1, b: 2 }
    expect(stableStringify(a)).toBe(stableStringify(b))
    expect(sha256(stableStringify(a))).toBe(sha256(stableStringify(b)))
  })

  test('assertStrongPassword 拒绝过短(<8)、等于 UID、与旧密码相同及常见弱密码', () => {
    expect(() => assertStrongPassword('short12', { uid: '123456' })).toThrow(AppError)
    expect(() => assertStrongPassword('12345678', { uid: '999999' })).toThrow(AppError)
    expect(() => assertStrongPassword('1234567890', { uid: '1234567890' })).toThrow(AppError)
    expect(() => assertStrongPassword('password123', { uid: '999999' })).toThrow(AppError)
    expect(() =>
      assertStrongPassword('ValidStrongPass!1', { uid: '999999', currentPassword: 'ValidStrongPass!1' })
    ).toThrow(AppError)
    expect(() => assertStrongPassword('Abc9!xyz', { uid: '999999' })).not.toThrow()
    expect(() => assertStrongPassword('ValidStrongPass!2', { uid: '999999' })).not.toThrow()
  })

  test('projectSong 过滤内部字段与空值，sc=0 省略', () => {
    const row: SongRow = {
      id: 99,
      streamerId: 'shio',
      position: 10,
      title: '晴天',
      normalizedTitle: '晴天',
      singer: '周杰伦',
      lang: '国语',
      genre: '流行',
      sc: '0',
      paid: '',
      remark: '降调',
      video: null,
      source: 'manual',
      fieldProvenance: '{"title":"manual"}',
      deletedAt: null,
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z'
    }
    const projected = projectSong(row)
    expect(projected).toEqual({
      title: '晴天',
      singer: '周杰伦',
      lang: '国语',
      genre: '流行',
      remark: '降调'
    })
    expect('id' in projected).toBe(false)
    expect('sc' in projected).toBe(false)
    expect('source' in projected).toBe(false)
  })

  test('buildPublishedConfig 派生 uid/userProfileUrl/liveUrl/bg 并省略默认值', () => {
    const streamer: StreamerRow = {
      id: 'shio',
      accountId: 1,
      displayOrder: 10,
      title: '溪璐歌单',
      subtitle: null,
      avatar: null,
      avatarManual: 0,
      avatarLinkTarget: 'live',
      mobileCols: 1,
      orderTemplate: '点歌 {title}',
      emptyFieldText: null,
      liveroomId: '32408436',
      favicon: null,
      theme: '#1677FF',
      themeForced: 0,
      songsUpdatedAt: '2026-11-29',
      dataRev: 3,
      publishedRev: 2,
      publishedConfigJson: null,
      lastPublishedAt: null,
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z'
    }
    const cfg = buildPublishedConfig({
      streamer,
      accountUid: '123456',
      aliases: [],
      activeBg: null,
      publicBaseUrl: ''
    })
    expect(cfg).toEqual({
      title: '溪璐歌单',
      orderTemplate: '点歌 {title}',
      uid: '123456',
      userProfileUrl: 'https://space.bilibili.com/123456',
      liveroomId: '32408436',
      liveUrl: 'https://live.bilibili.com/32408436',
      theme: '#1677FF',
      songsUpdatedAt: '2026-11-29'
    })
    expect('mobileCols' in cfg).toBe(false)
    expect('avatarManual' in cfg).toBe(false)
    expect('aliases' in cfg).toBe(false)
    expect('emptyFieldText' in cfg).toBe(false)

    const cfgWithEmpty = buildPublishedConfig({
      streamer: { ...streamer, emptyFieldText: '待补充' },
      accountUid: '123456',
      aliases: [],
      activeBg: null,
      publicBaseUrl: ''
    })
    expect(cfgWithEmpty.emptyFieldText).toBe('待补充')
  })

  test('withLock 排队串行，tryWithLock 并发冲突立即抛 409', async () => {
    const order: number[] = []
    await Promise.all([
      withLock('unit:q', async () => {
        await Bun.sleep(20)
        order.push(1)
      }),
      withLock('unit:q', async () => {
        order.push(2)
      })
    ])
    expect(order).toEqual([1, 2])

    let release!: () => void
    const hold = new Promise<void>(r => {
      release = r
    })
    const first = tryWithLock('unit:mutex', 'PUBLISH_LOCKED', 'busy', async () => {
      await hold
      return 'ok'
    })

    let caught: AppError | undefined
    try {
      await tryWithLock('unit:mutex', 'PUBLISH_LOCKED', 'busy', () => 'second')
    } catch (e) {
      caught = e as AppError
    }
    expect(caught?.status).toBe(409)
    expect(caught?.code).toBe('PUBLISH_LOCKED')

    release()
    expect(await first).toBe('ok')
  })

  test('overlay URL 编解码仅输出非默认值并支持从完整链接无损还原', () => {
    expect(DEFAULT_OVERLAY_CONFIG.showPaid).toBe(true)
    expect(DEFAULT_OVERLAY_CONFIG.showSinger).toBe(false)
    expect(DEFAULT_OVERLAY_CONFIG.showLang).toBe(false)
    expect(DEFAULT_OVERLAY_CONFIG.showGenre).toBe(false)
    expect(DEFAULT_OVERLAY_CONFIG.showIndex).toBe(false)
    expect(DEFAULT_OVERLAY_CONFIG.accentColor).toBe('#FB7299')

    expect(encodeOverlayConfig(DEFAULT_OVERLAY_CONFIG)).toBe('')
    expect(buildOverlayUrl('https://vupsong.com/', 'shio', DEFAULT_OVERLAY_CONFIG)).toBe(
      'https://vupsong.com/shio/overlay'
    )

    const custom = {
      ...DEFAULT_OVERLAY_CONFIG,
      dir: 'left' as const,
      speed: 72,
      showSinger: true,
      showLang: true,
      paidFilter: 'paid' as const,
      lang: '日语',
      header: '点歌发送：点歌 歌名',
      headerPos: 'bottom' as const,
      font: 'HarmonyOS Sans SC',
      size: 24,
      lineHeight: 0.85,
      color: '#fef08a',
      strokeWidth: 2.5,
      strokeColor: '#fb7299',
      effect: 'shadow' as const,
      effectColor: '#111827',
      effectSize: 3,
      bgMode: 'panel' as const,
      bgColor: '#000',
      bgOpacity: 70,
      radius: 14
    }
    const url = buildOverlayUrl('https://vupsong.com', 'shio', custom)
    expect(url).toContain('/shio/overlay?')
    // 横向模式不序列化 cols/align
    expect(url).not.toContain('cols=')
    expect(url).not.toContain('align=')

    const parsed = parseOverlayConfig(url)
    expect(parsed.dir).toBe('left')
    expect(parsed.speed).toBe(72)
    expect(parsed.showSinger).toBe(true)
    expect(parsed.showLang).toBe(true)
    expect(parsed.paidFilter).toBe('paid')
    expect(parsed.lang).toBe('日语')
    expect(parsed.header).toBe('点歌发送：点歌 歌名')
    expect(parsed.headerPos).toBe('bottom')
    expect(parsed.font).toBe('HarmonyOS Sans SC')
    expect(parsed.size).toBe(24)
    expect(parsed.lineHeight).toBe(0.85)
    expect(parsed.color).toBe('#FEF08A')
    expect(parsed.strokeWidth).toBe(2.5)
    expect(parsed.strokeColor).toBe('#FB7299')
    expect(parsed.effect).toBe('shadow')
    expect(parsed.effectColor).toBe('#111827')
    expect(parsed.effectSize).toBe(3)
    expect(parsed.bgMode).toBe('panel')
    expect(parsed.bgColor).toBe('#000000')
    expect(parsed.bgOpacity).toBe(70)
    expect(parsed.radius).toBe(14)

    // 描边为 0 时不序列化 strokeColor；旧链接 effect=stroke 仍可兼容解析
    expect(encodeOverlayConfig({ ...DEFAULT_OVERLAY_CONFIG, strokeWidth: 0, strokeColor: '#FF0000' })).toBe('')
    const legacy = parseOverlayConfig('?effect=stroke&effectColor=%23111827&effectSize=3')
    expect(legacy.effect).toBe('stroke')
    expect(legacy.effectColor).toBe('#111827')
    expect(legacy.effectSize).toBe(3)
  })

  test('parseOverlayConfig 对非法颜色、越界数值和注入字体安全收敛', () => {
    const parsed = parseOverlayConfig(
      '?dir=invalid&speed=9999&size=2&lh=0.2&stroke=99&strokeColor=not-hex&color=not-a-color&font=Arial;background:red{}<>&bgAlpha=-50&cols=9&headerPos=middle'
    )
    expect(parsed.dir).toBe(DEFAULT_OVERLAY_CONFIG.dir)
    expect(parsed.speed).toBe(200)
    expect(parsed.size).toBe(12)
    expect(parsed.lineHeight).toBe(0.8)
    expect(parsed.strokeWidth).toBe(6)
    expect(parsed.strokeColor).toBe(DEFAULT_OVERLAY_CONFIG.strokeColor)
    expect(parsed.color).toBe(DEFAULT_OVERLAY_CONFIG.color)
    expect(parsed.font).toBe('Arialbackground:red')
    expect(parsed.bgOpacity).toBe(0)
    expect(parsed.cols).toBe(1)
    expect(parsed.headerPos).toBe('top')
  })

  test('filterOverlaySongs 按付费、语种与曲风联合筛选', () => {
    const songs = [
      { title: '晴天', singer: '周杰伦', lang: '国语', genre: '流行/怀旧', paid: '' },
      { title: 'Lemon', singer: '米津玄师', lang: '日语', genre: '日系/流行', paid: '30SC' },
      { title: '稻香', singer: '周杰伦', lang: '国语+英语', genre: '民谣', sc: '0' },
      { title: '群青', singer: 'YOASOBI', lang: '日语', genre: '燃曲', sc: '50' }
    ]
    expect(filterOverlaySongs(songs, { paidFilter: 'paid', lang: '', genre: '' }).map(s => s.title)).toEqual([
      'Lemon',
      '群青'
    ])
    expect(filterOverlaySongs(songs, { paidFilter: 'free', lang: '国语', genre: '' }).map(s => s.title)).toEqual([
      '晴天',
      '稻香'
    ])
    expect(filterOverlaySongs(songs, { paidFilter: 'all', lang: '日语', genre: '流行' }).map(s => s.title)).toEqual([
      'Lemon'
    ])
  })
})

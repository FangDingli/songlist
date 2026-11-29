import ExcelJS from 'exceljs'
import { deriveSeed, HEX_COLOR_RE, normalizeHexColor } from '@songlist/shared'
import { AppError } from '../lib/errors'

export interface RawImportSong {
  title: string
  singer: string
  lang: string
  genre: string
  sc: string | null
  paid: string | null
  remark: string | null
  video: string | null
}

export interface ParsedExcelConfigPatch {
  title?: string
  subtitle?: string
  avatar?: string
  avatarManual?: boolean
  theme?: string
  themeForced?: boolean
  mobileCols?: 1 | 2
  orderTemplate?: string
  liveroomId?: string
}

export interface ParsedExcelResult {
  rows: RawImportSong[]
  configPatch?: ParsedExcelConfigPatch
  warnings: string[]
}

const REQUIRED_HEADERS = ['歌名', '歌手', '语种', '类型', '付费', '歌切', '备注'] as const
const MAX_COLUMNS = 20

function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v.replace(/^\uFEFF/, '').trim()
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'object') {
    if ('richText' in v && Array.isArray(v.richText)) {
      return v.richText.map((r) => r.text).join('').trim()
    }
    if ('text' in v && v.text !== undefined) {
      return String(v.text).trim()
    }
    if ('result' in v) {
      return v.result === null || v.result === undefined ? '' : String(v.result).trim()
    }
  }
  return String(v).trim()
}

function normalizeSinger(raw: string): string {
  if (!raw) return '未知'
  const parts = raw
    .split(/[;；&]/)
    .map((s) => s.trim())
    .filter(Boolean)
  return parts.length > 0 ? parts.join('、') : '未知'
}

/**
 * 使用 ExcelJS 解析模板工作簿（public/songlist.xlsx 格式），替换高危 xlsx@0.18.5。
 * 供阶段 1 简单导入与阶段 3 完整导入向导共用。
 */
export async function parseExcelBuffer(
  buffer: ArrayBuffer,
  opts: { maxBytes: number; maxRows: number },
): Promise<ParsedExcelResult> {
  if (buffer.byteLength === 0) {
    throw new AppError('VALIDATION_ERROR', 422, '上传的 Excel 文件为空')
  }
  if (buffer.byteLength > opts.maxBytes) {
    throw new AppError('PAYLOAD_TOO_LARGE', 413, `Excel 文件大小超出上限`)
  }

  // .xlsx 本质为 ZIP 容器，校验魔数 PK\x03\x04
  const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength))
  if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b || head[2] !== 0x03 || head[3] !== 0x04) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', 415, '仅支持标准 .xlsx 格式文件')
  }

  const workbook = new ExcelJS.Workbook()
  try {
    await workbook.xlsx.load(buffer)
  } catch {
    throw new AppError('VALIDATION_ERROR', 422, 'Excel 文件解析失败，请确认使用有效 .xlsx 模板')
  }

  const warnings: string[] = []
  let sheet = workbook.getWorksheet('歌曲列表')
  if (!sheet) {
    sheet = workbook.worksheets[0]
    if (!sheet) {
      throw new AppError('VALIDATION_ERROR', 422, '工作簿中没有任何工作表')
    }
    warnings.push(`未找到「歌曲列表」工作表，已回退读取第一个工作表「${sheet.name}」`)
  }

  const headerRow = sheet.getRow(1)
  const colCount = Math.min(sheet.columnCount || headerRow.cellCount, MAX_COLUMNS + 1)
  if (sheet.columnCount > MAX_COLUMNS) {
    throw new AppError('VALIDATION_ERROR', 422, `工作表列数超过上限（最多 ${MAX_COLUMNS} 列）`)
  }

  const headerIndex = new Map<string, number>()
  for (let col = 1; col <= colCount; col++) {
    const text = cellText(headerRow.getCell(col))
    if (text && !headerIndex.has(text)) {
      headerIndex.set(text, col)
    }
  }

  const missingHeaders = REQUIRED_HEADERS.filter((h) => !headerIndex.has(h))
  if (missingHeaders.length > 0) {
    throw new AppError(
      'VALIDATION_ERROR',
      422,
      `缺少必需表头列：${missingHeaders.join('、')}`,
      { missingHeaders },
    )
  }

  const rows: RawImportSong[] = []
  const totalRows = sheet.rowCount
  if (totalRows - 1 > opts.maxRows) {
    throw new AppError('VALIDATION_ERROR', 422, `歌曲行数超过上限（最多 ${opts.maxRows} 行）`)
  }

  for (let r = 2; r <= totalRows; r++) {
    const row = sheet.getRow(r)
    const title = cellText(row.getCell(headerIndex.get('歌名')!))
    if (!title) continue

    const rawSinger = cellText(row.getCell(headerIndex.get('歌手')!))
    const rawLang = cellText(row.getCell(headerIndex.get('语种')!))
    const rawGenre = cellText(row.getCell(headerIndex.get('类型')!))
    const rawPaid = cellText(row.getCell(headerIndex.get('付费')!))
    const rawVideo = cellText(row.getCell(headerIndex.get('歌切')!))
    const rawRemark = cellText(row.getCell(headerIndex.get('备注')!))

    rows.push({
      title,
      singer: normalizeSinger(rawSinger),
      lang: rawLang || '未知',
      genre: rawGenre,
      sc: null,
      paid: rawPaid || null,
      video: rawVideo || null,
      remark: rawRemark || null,
    })

    if (rows.length > opts.maxRows) {
      throw new AppError('VALIDATION_ERROR', 422, `歌曲行数超过上限（最多 ${opts.maxRows} 行）`)
    }
  }

  // 解析可选「站点配置」工作表
  let configPatch: ParsedExcelConfigPatch | undefined
  const configSheet = workbook.getWorksheet('站点配置')
  if (configSheet) {
    const patch: ParsedExcelConfigPatch = {}
    configSheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return
      const key = cellText(row.getCell(1))
      const val = cellText(row.getCell(2))
      if (!key || !val) return

      switch (key) {
        case '歌单标题':
          patch.title = val
          break
        case '副标题':
          patch.subtitle = val
          break
        case '头像图片地址':
          if (val.startsWith('!')) {
            patch.avatar = val.slice(1).trim()
            patch.avatarManual = true
          } else {
            patch.avatar = val
          }
          break
        case '主题色': {
          const forced = val.startsWith('!')
          const rawColor = (forced ? val.slice(1) : val).trim()
          if (!HEX_COLOR_RE.test(rawColor)) {
            warnings.push(`站点配置「主题色」格式非法（${val}），已忽略`)
          } else {
            patch.themeForced = forced
            patch.theme = forced ? normalizeHexColor(rawColor) : deriveSeed(rawColor)
          }
          break
        }
        case '手机端列数':
          if (val === '1' || val === '2') {
            patch.mobileCols = Number(val) as 1 | 2
          } else {
            warnings.push(`站点配置「手机端列数」仅支持 1 或 2（当前 ${val}），已忽略`)
          }
          break
        case '点歌口令模板':
          patch.orderTemplate = val
          break
        case '直播间ID':
          patch.liveroomId = val
          break
        case '主播UID':
          warnings.push('UID 由账号管理，已忽略站点配置中的主播UID')
          break
        case '背景图-移动端':
        case '背景图-宽屏':
          warnings.push(`背景图请在后台上传，已忽略站点配置中的「${key}」`)
          break
        default:
          break
      }
    })
    if (Object.keys(patch).length > 0) {
      configPatch = patch
    }
  }

  return { rows, configPatch, warnings }
}

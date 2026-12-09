import ExcelJS from 'exceljs'
import { AppError } from '../lib/errors'
import type { ParsedImport, RawImportSong } from './types'

export type { RawImportSong }

export interface ParsedExcelResult extends ParsedImport {
  rows: RawImportSong[]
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
      return v.richText
        .map(r => r.text)
        .join('')
        .trim()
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
  if (!raw) return ''
  const parts = raw
    .split(/[;；&]/)
    .map(s => s.trim())
    .filter(Boolean)
  return parts.join('、')
}

/**
 * 使用 ExcelJS 解析歌单工作簿：
 * - 仅读取第一个工作表中的歌曲列表，不再解析任何「站点配置」等额外工作表。
 */
export async function parseExcelBuffer(
  buffer: ArrayBuffer,
  opts: { maxBytes: number; maxRows: number; filename?: string }
): Promise<ParsedExcelResult> {
  if (buffer.byteLength === 0) {
    throw new AppError('VALIDATION_ERROR', 422, '上传的 Excel 文件为空')
  }
  if (buffer.byteLength > opts.maxBytes) {
    throw new AppError('PAYLOAD_TOO_LARGE', 413, 'Excel 文件大小超出上限')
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
  // 歌曲表严格读取第一个工作表（Sheet1，索引 0），与现有单表导出模板规范保持一致
  const sheet = workbook.worksheets[0]
  if (!sheet) {
    throw new AppError('VALIDATION_ERROR', 422, '工作簿中没有任何工作表')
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

  const missingHeaders = REQUIRED_HEADERS.filter(h => !headerIndex.has(h))
  if (missingHeaders.length > 0) {
    throw new AppError('VALIDATION_ERROR', 422, `第一个工作表缺少必需表头列：${missingHeaders.join('、')}`, {
      missingHeaders
    })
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
      lang: rawLang,
      genre: rawGenre,
      sc: null,
      paid: rawPaid || null,
      video: rawVideo || null,
      remark: rawRemark || null
    })

    if (rows.length > opts.maxRows) {
      throw new AppError('VALIDATION_ERROR', 422, `歌曲行数超过上限（最多 ${opts.maxRows} 行）`)
    }
  }

  return {
    sourceLabel: opts.filename ? `Excel (${opts.filename})` : 'Excel',
    rows,
    warnings
  }
}

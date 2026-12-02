import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import timezone from 'dayjs/plugin/timezone'
import utc from 'dayjs/plugin/utc'

dayjs.extend(utc)
dayjs.extend(timezone)
dayjs.locale('zh-cn')

const SHANGHAI_TZ = 'Asia/Shanghai'

type DateInput = string | Date | null | undefined

function parseShanghai(value: DateInput) {
  if (!value) return null
  const d = dayjs(value)
  return d.isValid() ? d.tz(SHANGHAI_TZ) : null
}

/** 将 ISO UTC 时间或 Date 实例格式化为北京时间完整时间戳 */
export function formatDateTime(iso: DateInput): string {
  const d = parseShanghai(iso)
  if (!d) return iso ? String(iso) : '—'
  return d.format('YYYY-MM-DD HH:mm:ss')
}

/** 紧凑日期时间（精确到分钟） */
export function formatDateTimeShort(iso: DateInput): string {
  const d = parseShanghai(iso)
  return d ? d.format('YYYY-MM-DD HH:mm') : '—'
}

/** 日期（YYYY-MM-DD） */
export function formatDate(iso: DateInput): string {
  const d = parseShanghai(iso)
  return d ? d.format('YYYY-MM-DD') : '—'
}

/** 时分秒或时分（默认精确到秒） */
export function formatTime(iso: DateInput, withSeconds = false): string {
  const d = parseShanghai(iso)
  return d ? d.format(withSeconds ? 'HH:mm:ss' : 'HH:mm') : '—'
}

/** 按北京时间取日期键 YYYY-MM-DD，用于流水按日分组 */
export function dayKey(iso: DateInput): string {
  const d = parseShanghai(iso)
  return d ? d.format('YYYY-MM-DD') : ''
}

/** 分组日标题：今天 / 昨天 / 具体日期 */
export function formatDayLabel(iso: DateInput): string {
  const d = parseShanghai(iso)
  if (!d) return '—'
  const now = dayjs().tz(SHANGHAI_TZ)
  const key = d.format('YYYY-MM-DD')
  if (key === now.format('YYYY-MM-DD')) return '今天'
  if (key === now.subtract(1, 'day').format('YYYY-MM-DD')) return '昨天'
  return d.format('YYYY年M月D日 ddd')
}

/** 格式化文件体积 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/** 千分位数字 */
export function formatNumber(n: number): string {
  return n.toLocaleString('zh-CN')
}

/** 按北京时间返回问候语 */
export function greeting(): string {
  const hour = dayjs().tz(SHANGHAI_TZ).hour()
  if (hour < 5) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

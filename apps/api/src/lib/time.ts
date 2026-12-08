const SHANGHAI_DATE_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

/** 当前 UTC ISO 8601 时间戳 */
export function nowIso(date = new Date()): string {
  return date.toISOString()
}

/** 当前 Asia/Shanghai 日期 YYYY-MM-DD（用于 songs_updated_at） */
export function today(date = new Date()): string {
  return SHANGHAI_DATE_FMT.format(date)
}

/** 偏移若干天后的 UTC ISO 时间戳 */
export function addDaysIso(days: number, from = new Date()): string {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000).toISOString()
}

/** 偏移若干小时后的 UTC ISO 时间戳 */
export function addHours(hours: number, from = new Date()): string {
  return new Date(from.getTime() + hours * 60 * 60 * 1000).toISOString()
}

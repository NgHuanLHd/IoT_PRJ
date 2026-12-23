export const clock = (ts) => ts == null ? '--:--' : new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
export const dayMonth = (ts) => new Date(ts).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })

/** 'today', 'yesterday' hoặc null nếu xa hơn, tính theo ngày trên lịch. */
export function nearDay(ts) {
  const day = new Date()
  if (new Date(ts).toDateString() === day.toDateString()) return 'today'
  day.setDate(day.getDate() - 1)
  return new Date(ts).toDateString() === day.toDateString() ? 'yesterday' : null
}
/** 20:14 · 20:14 hôm qua · 20:14 ngày 21/12 */
export function whenText(ts) {
  const near = nearDay(ts)
  return clock(ts) + (near === 'today' ? '' : near === 'yesterday' ? ' hôm qua' : ' ngày ' + dayMonth(ts))
}

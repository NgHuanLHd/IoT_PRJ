import { useEffect, useState } from 'react'
import { Ban, DoorClosed, DoorOpen, IdCard } from 'lucide-react'
import { clock, dayMonth, nearDay } from './lib/format'
import { startPolling } from './lib/polling'

const REFRESH_MS = 10_000
const STEP = 50
const MAX = 500
const ending = (uid) => uid ? ' (mã ••' + uid.slice(-4) + ')' : '' // thành viên không nhận được mã thẻ
const describe = {
  RFID_GRANTED: ({ who }) => [DoorOpen, 'Mở cửa bằng ' + (who ? `“${who}”` : 'thẻ chưa đặt tên')],
  RFID_DENIED: () => [Ban, 'Thẻ lạ bị từ chối', 'warn'],
  RFID_LOCKOUT: () => [Ban, 'Quẹt thẻ lạ 3 lần liền, đầu đọc tạm khóa 15 giây', 'warn'],
  RFID_CARD_ADDED: ({ who, detail }) => [IdCard, (who ? who + ' thêm một thẻ' : 'Có thẻ được thêm tại mạch') + ending(detail)],
  RFID_CARD_REMOVED: ({ who, detail }) => [IdCard, (who ? who + ' xóa một thẻ' : 'Có thẻ bị xóa tại mạch') + ending(detail)],
  REMOTE_OPEN: ({ who }) => [DoorOpen, (who ?? 'Không rõ ai') + ' mở cửa từ xa'],
  REMOTE_CLOSE: ({ who }) => [DoorClosed, (who ?? 'Không rõ ai') + ' đóng cửa từ xa'],
  LOCAL_OPEN: () => [DoorOpen, 'Mở cửa bằng nút trong nhà'],
  LOCAL_CLOSE: () => [DoorClosed, 'Đóng cửa bằng nút trong nhà'],
  SCENE_OPEN: ({ who }) => [DoorOpen, (who ?? 'Không rõ ai') + ' bấm Về nhà, cửa mở'],
  AUTO_CLOSE: () => [DoorClosed, 'Cửa tự đóng', 'quiet'],
  CMD_AUTH_FAIL: () => [Ban, 'Một lệnh không hợp lệ bị từ chối', 'warn'],
}
const demoLogs = () => [
  ['REMOTE_OPEN', 'Lan', 5], ['RFID_DENIED', null, 48], ['RFID_GRANTED', 'Thẻ của bố', 190], ['LOCAL_OPEN', null, 1500], ['SCENE_OPEN', 'Lan', 1620],
].map(([event, who, minutes], id) => ({ id, event, who, ts: Date.now() - minutes * 60_000 }))
const dayTitle = (ts) => ({ today: 'Hôm nay', yesterday: 'Hôm qua' })[nearDay(ts)] ?? 'Ngày ' + dayMonth(ts)

export default function AccessLog({ client, deviceId, demo }) {
  const [logs, setLogs] = useState(() => demo ? demoLogs() : null)
  const [limit, setLimit] = useState(STEP)
  const [error, setError] = useState('')

  useEffect(() => {
    if (demo) return undefined
    return startPolling(async (isActive) => {
      try {
        const result = await client.access(deviceId, limit)
        if (isActive()) { setLogs(result.logs); setError('') }
      } catch (cause) {
        if (isActive()) setError(cause.message)
      }
    }, REFRESH_MS)
  }, [client, demo, deviceId, limit])

  const days = []
  for (const log of logs ?? []) {
    const title = dayTitle(log.ts)
    if (days.at(-1)?.title !== title) days.push({ title, items: [] })
    days.at(-1).items.push(log)
  }
  return <>
    <p className="eyebrow">AI RA, AI VÀO</p><h1>Nhật ký cửa</h1><p className="sub">{demo ? 'Dữ liệu mô phỏng' : 'Các lần mở cửa, đóng cửa và quẹt thẻ, ghi lại khi máy chủ đang chạy'}</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!logs && !error && <p className="empty-chart">Đang tải…</p>}
    {logs?.length === 0 && <div className="card empty-alerts log-empty">Chưa có ai ra vào.</div>}
    {days.map(({ title, items }) => <section key={items[0].id}>
      <div className="section-title"><h2>{title}</h2></div>
      <ul className="card log">{items.map((log) => {
        const [Icon, text, tone = ''] = describe[log.event]?.(log) ?? [DoorClosed, log.event]
        return <li key={log.id} className={tone}><Icon size={19} /><span>{text}</span><time dateTime={new Date(log.ts).toISOString()}>{clock(log.ts)}</time></li>
      })}</ul>
    </section>)}
    {logs?.length === limit && limit < MAX && <button type="button" className="soft log-more" onClick={() => setLimit(Math.min(MAX, limit + 2 * STEP))}>Xem cũ hơn</button>}
  </>
}

import { useCallback, useEffect, useState } from 'react'
import { IdCard, Plus } from 'lucide-react'
import { startPolling } from './lib/polling'
import { Confirm, Field, Form } from './ui'

const WAIT_MS = 60_000
const LOCKOUT_MS = 15_000
const tail = (uid) => 'mã ••' + uid.slice(-4)

/** Chờ người dùng đưa thẻ mới vào đầu đọc: mạch báo thẻ lạ thì đó là thẻ cần thêm. */
function Enroll({ client, deviceId, onDone, onCancel }) {
  const [uid, setUid] = useState(null)
  const [note, setNote] = useState('')
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (uid || expired) return undefined
    const deadline = Date.now() + WAIT_MS
    let lastId = null
    return startPolling(async (isActive) => {
      try {
        const { logs } = await client.access(deviceId, 10)
        if (!isActive()) return undefined
        const fresh = lastId === null ? [] : logs.filter((log) => log.id > lastId)
        lastId = logs[0]?.id ?? 0
        const unknown = fresh.find((log) => log.event === 'RFID_DENIED')
        if (unknown) { setUid(unknown.detail); return undefined }
        if (fresh.some((log) => log.event === 'RFID_GRANTED')) setNote('Thẻ vừa quẹt đã có trong danh sách. Hãy đưa thẻ mới.')
        else if (logs.some((log) => log.event === 'RFID_LOCKOUT' && Date.now() - log.ts < LOCKOUT_MS)) setNote('Đầu đọc đang tạm khóa 15 giây vì có 3 lần quẹt thẻ lạ. Hãy chờ một chút rồi đưa thẻ lại.')
        else setNote((old) => old.startsWith('Thẻ vừa') ? old : '')
      } catch (cause) {
        if (isActive()) setNote(cause.message)
      }
      if (isActive() && Date.now() > deadline) setExpired(true)
      return undefined
    }, 2500)
  }, [client, deviceId, uid, expired])

  if (!uid) {
    return <div className="link-box" role="status">
      <strong>{expired ? 'Chưa thấy thẻ nào' : 'Đưa thẻ mới vào đầu đọc ở cửa…'}</strong>
      <small>{expired ? 'Hãy kiểm tra mạch đang bật rồi thử lại.' : 'Giữ thẻ sát đầu đọc khoảng 1 giây. Màn hình ở cửa sẽ báo thẻ bị từ chối, như vậy là đúng.'} {note}</small>
      <div className="row-buttons">
        {expired && <button type="button" className="soft" onClick={() => { setNote(''); setExpired(false) }}>Thử lại</button>}
        <button type="button" className="text-button" onClick={onCancel}>Hủy</button>
      </div>
    </div>
  }
  return <div className="link-box">
    <strong>Đã thấy thẻ {tail(uid)}</strong>
    <small>Đặt tên để biết ai mở cửa. Không phải thẻ của bạn thì bấm Hủy.</small>
    <Form action="Thêm thẻ" busyText="Đang chờ mạch xác nhận…" onSubmit={async ({ name }) => {
      await client.execute(deviceId, 'rfidAdd', uid)
      await client.renameCard(deviceId, uid, name).then(
        () => onDone(`Đã thêm thẻ “${name}”`),
        () => onDone('Đã thêm thẻ nhưng chưa lưu được tên. Hãy bấm Đặt tên.'))
    }}><Field label="Tên thẻ" name="name" maxLength={40} autoComplete="off" placeholder="Ví dụ: Thẻ của mẹ" autoFocus /></Form>
    <button type="button" className="text-button" onClick={onCancel}>Hủy</button>
  </div>
}

export default function Cards({ client, deviceId, online, notify }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [enrolling, setEnrolling] = useState(false)
  const [renaming, setRenaming] = useState(null)
  const [asking, setAsking] = useState(null)
  const [removing, setRemoving] = useState(null)

  const load = useCallback(() => client.cards(deviceId).then(
    (result) => { setData(result); setError('') }, (cause) => setError(cause.message)), [client, deviceId])
  useEffect(() => { load() }, [load])

  async function remove({ uid, name }) {
    setRemoving(uid)
    try {
      await client.execute(deviceId, 'rfidRemove', uid)
      notify(`Đã xóa ${name ?? 'thẻ ' + tail(uid)}`)
    } catch (cause) {
      notify('Chưa xóa được thẻ: ' + cause.message)
    }
    await load()
    setRemoving(null)
  }

  const full = data && data.cards.length >= data.max
  return <section>
    <div className="section-title"><h2>Thẻ mở cửa</h2>{data && <span>{data.cards.length}/{data.max} thẻ</span>}</div>
    <div className="card">
      {error && <div className="form-error" role="alert">{error} <button type="button" className="text-button" onClick={load}>Thử lại</button></div>}
      {!data && !error && <p className="empty-chart">Đang tải…</p>}
      {data?.cards.length === 0 && <p className="threshold-help">Chưa có thẻ nào.</p>}
      {data && <ul className="people">{data.cards.map((card) => <li key={card.uid}>
        <div className="avatar"><IdCard size={19} /></div>
        <div><strong>{card.name ?? 'Thẻ chưa đặt tên'}</strong><small>{tail(card.uid)}</small></div>
        <div className="row-buttons">
          <button type="button" className="soft" onClick={() => setRenaming(renaming === card.uid ? null : card.uid)}>{card.name ? 'Đổi tên' : 'Đặt tên'}</button>
          <button type="button" className="soft danger-text" disabled={!online || !!removing} onClick={() => setAsking(card)}>{removing === card.uid ? 'Đang xóa…' : 'Xóa'}</button>
        </div>
        {renaming === card.uid && <Form className="inline wide" action="Lưu tên" onSubmit={async ({ name }) => {
          await client.renameCard(deviceId, card.uid, name)
          setRenaming(null)
          await load()
        }}><Field label="Tên thẻ" name="name" defaultValue={card.name ?? ''} maxLength={40} autoComplete="off" autoFocus /></Form>}
      </li>)}</ul>}
      {enrolling
        ? <Enroll client={client} deviceId={deviceId} onCancel={() => { setEnrolling(false); load() }} onDone={(text) => { setEnrolling(false); notify(text); load() }} />
        : data && <button type="button" className="soft add-card" disabled={!online || full} onClick={() => setEnrolling(true)}><Plus size={16} />Thêm thẻ</button>}
      {!online && <p className="threshold-help">Mạch đang mất kết nối nên chưa thêm hay xóa thẻ được.</p>}
      {full && <p className="threshold-help">Đã đủ {data.max} thẻ, hãy xóa bớt trước khi thêm.</p>}
    </div>
    {asking && <Confirm title={`Xóa ${asking.name ?? 'thẻ ' + tail(asking.uid)}?`} action="Xóa" danger onClose={() => setAsking(null)} onConfirm={() => remove(asking)}>
      Thẻ này sẽ không mở được cửa nữa.
    </Confirm>}
  </section>
}

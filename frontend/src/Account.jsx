import { useCallback, useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { Copy, LogOut, Share2, UserPlus } from 'lucide-react'
import Cards from './Cards'
import ConnectionForm from './ConnectionForm'
import { whenText } from './lib/format'
import { defaultConnection } from './lib/storage'
import { Confirm, Field, Form, PasswordField } from './ui'

const WEB_URL = import.meta.env.VITE_WEB_URL || 'https://iot-prj-smarthome-web.onrender.com'
const isLocal = (hostname) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
/** App Android và web chạy bằng npm run dev có địa chỉ localhost, người khác không mở được: dùng địa chỉ web thật. */
function inviteLink(code, baseUrl) {
  const online = Capacitor.isNativePlatform() || (isLocal(location.hostname) && !isLocal(new URL(baseUrl).hostname))
  return `${online ? WEB_URL : location.origin}/#invite=${code}`
}

function LinkBox({ invite: { code, name, expiresAt, reset }, baseUrl, onClose }) {
  const [copyNote, setCopyNote] = useState('')
  const box = useRef(null)
  const link = inviteLink(code, baseUrl)
  useEffect(() => { box.current.scrollIntoView({ block: 'center' }) }, [])
  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopyNote('Đã sao chép. Giờ dán vào tin nhắn gửi cho ' + name + '.')
    } catch {
      setCopyNote('Máy không cho sao chép tự động. Hãy chạm giữ vào link để sao chép.')
    }
  }
  return <div className="link-box" role="status" ref={box}>
    <strong>{reset ? 'Link đặt lại mật khẩu của ' : 'Link mời '}{name}</strong>
    <input readOnly value={link} aria-label="Link" onFocus={(event) => event.target.select()} />
    <small>Chỉ gửi riêng cho {name}: ai mở link trước thì người đó vào được. Dùng một lần, hết hạn lúc {whenText(expiresAt)}. Đóng khung này thì không xem lại được link.</small>
    <div className="row-buttons">
      <button type="button" className="soft" onClick={copy}><Copy size={16} />Sao chép</button>
      {navigator.share && <button type="button" className="soft" onClick={() => navigator.share({ title: 'Nhà thông minh', url: link }).catch(() => {})}><Share2 size={16} />Gửi</button>}
      <button type="button" className="text-button" onClick={onClose}>Đóng</button>
    </div>
    {copyNote && <p className="copy-note">{copyNote}</p>}
  </div>
}

function Members({ client, baseUrl, notify }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [link, setLink] = useState(null)
  const [asking, setAsking] = useState(null)
  const [busy, setBusy] = useState('')

  const load = useCallback(() => client.members().then(
    (result) => { setData(result); setError('') }, (cause) => setError(cause.message)), [client])
  useEffect(() => { load() }, [load])

  const run = async (name, task, done) => {
    setBusy(name)
    try {
      await task()
      if (done) notify(done)
    } catch (cause) {
      notify(cause.message)
    }
    await load()
    setBusy('')
  }

  return <section>
    <div className="section-title"><h2>Thành viên</h2>{data && <span>{data.members.length} người</span>}</div>
    <div className="card">
      {error && <div className="form-error" role="alert">{error} <button type="button" className="text-button" onClick={load}>Thử lại</button></div>}
      {!data && !error && <p className="empty-chart">Đang tải…</p>}
      {data && <ul className="people">
        {data.members.map((member) => <li key={member.id}>
          <div className="avatar">{member.name[0].toUpperCase()}</div>
          <div><strong>{member.name}</strong><small>{member.username} · {member.role === 'owner' ? 'Chủ nhà' : 'Thành viên'}</small></div>
          {member.role === 'member' && <div className="row-buttons">
            <button type="button" className="soft" disabled={!!busy} onClick={() => run('reset' + member.id, async () => setLink({ ...await client.resetMember(member.id), reset: true }))}>{busy === 'reset' + member.id ? 'Đang tạo link…' : 'Đặt lại mật khẩu'}</button>
            <button type="button" className="soft danger-text" disabled={!!busy} onClick={() => setAsking(member)}>Xóa</button>
          </div>}
        </li>)}
        {data.invites.map((invite) => <li key={'i' + invite.id} className="pending">
          <div className="avatar">{invite.name[0].toUpperCase()}</div>
          <div><strong>{invite.name}</strong><small>{invite.reset ? 'Chờ đặt lại mật khẩu' : 'Chưa nhận lời mời'} · hết hạn {whenText(invite.expiresAt)}</small></div>
          <div className="row-buttons"><button type="button" className="soft" disabled={!!busy} onClick={() => run('cancel' + invite.id, async () => {
            await client.cancelInvite(invite.id)
            setLink((shown) => shown?.id === invite.id ? null : shown)
          }, 'Đã hủy link của ' + invite.name)}>Hủy link</button></div>
        </li>)}
      </ul>}
      {link && <LinkBox key={link.code} invite={link} baseUrl={baseUrl} onClose={() => setLink(null)} />}
      <Form className="inline" action={<><UserPlus size={16} />Tạo link mời</>} busyText="Đang tạo…" onSubmit={async ({ name }, form) => {
        setLink(await client.invite(name))
        form.reset()
        await load()
      }}>
        <Field label="Mời người nhà" name="name" maxLength={40} autoComplete="off" placeholder="Tên, ví dụ: Lan" />
      </Form>
      <p className="threshold-help">Thành viên xem được số đo, bật tắt đèn và mở cửa. Chỉ chủ nhà đổi được ngưỡng cảnh báo, quản lý thẻ và thành viên.</p>
    </div>
    {asking && <Confirm title={`Xóa ${asking.name}?`} action="Xóa" danger onClose={() => setAsking(null)}
      onConfirm={() => run('remove', () => client.removeMember(asking.id), `Đã xóa ${asking.name}`)}>
      {asking.name} sẽ bị đăng xuất khỏi mọi máy ngay lập tức và không vào lại được. Nếu {asking.name} có thẻ mở cửa thì thẻ vẫn dùng được: hãy xóa thẻ ở mục Thẻ mở cửa.
    </Confirm>}
  </section>
}

export default function Account({ client, user, demo, connection, online, onConnect, onSignOut, notify }) {
  const owner = user.role === 'owner'
  if (demo) {
    return <>
      <p className="eyebrow">BẢN DEMO</p><h1>Tài khoản</h1><p className="sub">Bạn đang xem dữ liệu giả, không cần tài khoản. Đăng nhập để dùng với nhà thật.</p>
      <button type="button" className="primary demo-exit" onClick={() => onConnect(defaultConnection)}>Đăng nhập nhà thật</button>
    </>
  }
  return <>
    <p className="eyebrow">CÁ NHÂN VÀ GIA ĐÌNH</p><h1>Tài khoản</h1>
    <div className="device profile">
      <div className="avatar">{user.name[0].toUpperCase()}</div>
      <div><strong>{user.name}</strong><small>{user.username} · {owner ? 'Chủ nhà' : 'Thành viên'}</small></div>
      <button type="button" className="soft" onClick={onSignOut}><LogOut size={16} />Đăng xuất</button>
    </div>
    {owner && <Members client={client} baseUrl={connection.baseUrl} notify={notify} />}
    {owner && <Cards client={client} deviceId={connection.deviceId} online={online} notify={notify} />}
    <details className="card fold"><summary>Đổi mật khẩu</summary>
      <Form action="Đổi mật khẩu" onSubmit={async (body, form) => {
        await client.changePassword(body)
        form.reset()
        notify('Đã đổi mật khẩu. Các máy khác đã bị đăng xuất.')
      }}>
        <PasswordField label="Mật khẩu hiện tại" name="current" />
        <PasswordField label="Mật khẩu mới" fresh />
      </Form>
    </details>
    {owner && <details className="card fold"><summary>Cài đặt kỹ thuật</summary>
      <p className="threshold-help">Bình thường không cần đổi. Đổi địa chỉ máy chủ thì phải đăng nhập lại.</p>
      <ConnectionForm connection={connection} onConnect={onConnect} />
    </details>}
  </>
}

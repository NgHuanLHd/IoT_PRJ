import { useEffect, useState } from 'react'
import { Activity } from 'lucide-react'
import ConnectionForm from './ConnectionForm'
import { inviteCode } from './lib/storage'
import { Field, Form, PasswordField } from './ui'

const username = { name: 'username', autoComplete: 'username', autoCapitalize: 'none', spellCheck: false, maxLength: 30 }
const newUsername = { ...username, minLength: 2, pattern: '[A-Za-z0-9._\\-]+', title: 'Chữ không dấu, số, dấu . _ -', hint: 'Chữ không dấu, số, dấu . _ - (ví dụ: lan.anh)' }
const keyField = { label: 'Mã cài đặt (API key)', name: 'key', type: 'password', autoComplete: 'off' }

export default function AuthScreen({ client, connection, message, invite, currentUser, onSignIn, onConnect, onInvite, onCloseInvite }) {
  const [view, setView] = useState('login')
  const [server, setServer] = useState({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    const request = invite ? client.invitation(invite) : client.status()
    request.then(
      (data) => {
        if (!active) return
        setServer({ state: 'ready', ...data })
        if (data.hasOwner === false) setView('setup')
      },
      (error) => active && setServer({ state: 'error', error, text: error.status === 404 && !invite ? 'Máy chủ này chưa có chức năng đăng nhập.' : error.message }),
    )
    return () => { active = false }
  }, [client, invite, attempt])
  const retry = () => { setServer({ state: 'loading' }); setAttempt(attempt + 1) }
  const submit = (send) => async (form) => onSignIn(await send(form))
  const back = <button type="button" className="text-button" onClick={() => setView('login')}>← Quay lại đăng nhập</button>

  const serverNote = server.state === 'loading'
    ? <p className="auth-note" role="status">Đang kết nối máy chủ… Nếu máy chủ vừa ngủ dậy thì có thể mất tới một phút.</p>
    : server.state === 'error' && <div className="form-error" role="alert">{server.text} {server.error.status !== 404 && <button type="button" className="text-button" onClick={retry}>Thử lại</button>}</div>

  function body() {
    if (invite) {
      return <>
        <h1>{server.username ? 'Đặt lại mật khẩu' : 'Tham gia nhà'}</h1>
        {serverNote}
        {server.state === 'ready' && <>
          <p className="sub">{server.username
            ? <>Chào {server.name}, hãy đặt mật khẩu mới cho tài khoản <b>{server.username}</b>.</>
            : <>Chào {server.name}, chủ nhà mời bạn cùng xem và điều khiển nhà. Hãy tạo tài khoản của bạn.</>}</p>
          {currentUser && <p className="auth-note">Máy này đang đăng nhập là {currentUser.name}. Tiếp tục thì {currentUser.name} sẽ bị đăng xuất khỏi máy này.</p>}
          <Form action={server.username ? 'Đặt mật khẩu mới' : 'Tạo tài khoản'} onSubmit={submit((form) => client.accept({ ...form, code: invite }))}>
            {server.username ? <input type="hidden" autoComplete="username" value={server.username} readOnly /> : <Field label="Tên đăng nhập" {...newUsername} />}
            <PasswordField fresh label={server.username ? 'Mật khẩu mới' : 'Mật khẩu'} />
          </Form>
        </>}
        <button type="button" className="text-button" onClick={onCloseInvite}>{currentUser ? '← Bỏ qua, về trang chính' : 'Tôi đã có tài khoản'}</button>
      </>
    }
    if (view === 'setup') {
      return <>
        <h1>Tạo tài khoản chủ nhà</h1>
        <p className="sub">Chỉ làm một lần. Chủ nhà có toàn quyền và mời được người nhà cùng dùng.</p>
        <Form action="Tạo tài khoản" onSubmit={submit(client.setup)}>
          <Field label="Tên của bạn" name="name" autoComplete="name" maxLength={40} />
          <Field label="Tên đăng nhập" {...newUsername} />
          <PasswordField fresh />
          <Field {...keyField} hint="Người lắp đặt hệ thống giữ mã này. Chỉ cần nhập lần này." />
        </Form>
        {back}
      </>
    }
    if (view === 'forgot') {
      return <>
        <h1>Quên mật khẩu</h1>
        <div className="card auth-block"><h2>Bạn là thành viên</h2><p>Nhờ chủ nhà mở <b>Tài khoản → Thành viên</b>, bấm <b>Đặt lại mật khẩu</b> rồi gửi link cho bạn.</p></div>
        <div className="card auth-block"><h2>Bạn là chủ nhà</h2>
          <Form action="Đặt mật khẩu mới" onSubmit={submit(client.recover)}>
            <Field {...keyField} />
            <PasswordField fresh label="Mật khẩu mới" />
          </Form>
        </div>
        {back}
      </>
    }
    if (view === 'invite') {
      return <>
        <h1>Nhập link mời</h1>
        <p className="sub">Dán link chủ nhà gửi cho bạn.</p>
        <Form action="Tiếp tục" onSubmit={async ({ link }) => {
          const code = inviteCode(link)
          if (!code) throw new Error('Link mời không đúng, hãy sao chép lại đầy đủ.')
          onInvite(code)
        }}><Field label="Link mời" name="link" autoComplete="off" autoCapitalize="none" /></Form>
        {back}
      </>
    }
    return <>
      <h1>Đăng nhập</h1>
      <p className="sub">Xem và điều khiển nhà của bạn.</p>
      {message && <p className="auth-note" role="status">{message}</p>}
      {serverNote}
      <Form action="Đăng nhập" busyText="Đang đăng nhập…" onSubmit={submit(client.login)}>
        <Field label="Tên đăng nhập" {...username} />
        <PasswordField />
      </Form>
      <div className="auth-links">
        <button type="button" className="text-button" onClick={() => setView('forgot')}>Quên mật khẩu?</button>
        <button type="button" className="text-button" onClick={() => setView('invite')}>Tôi có link mời</button>
      </div>
      {server.hasOwner === false && <button type="button" className="text-button" onClick={() => setView('setup')}>Tạo tài khoản chủ nhà</button>}
      <details className="auth-advanced"><summary>Dành cho người lắp đặt</summary><ConnectionForm connection={connection} onConnect={onConnect} /></details>
    </>
  }

  return <div className="auth"><main>
    <div className="auth-brand"><div className="logo"><Activity size={22} /></div><strong>Nhà thông minh</strong></div>
    {body()}
  </main></div>
}

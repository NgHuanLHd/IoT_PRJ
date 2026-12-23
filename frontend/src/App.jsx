import { useEffect, useMemo, useState } from 'react'
import AuthScreen from './AuthScreen'
import Dashboard from './Dashboard'
import { createClient } from './lib/api'
import { SESSION_KEY, defaultConnection, inviteCode, readConnection, readSession, saveConnection, saveSession } from './lib/storage'
import './App.css'

const DEMO_USER = { id: 0, username: 'demo', name: 'Khách xem thử', role: 'owner' }

const brokenInvite = () => (location.hash.startsWith('#invite') && !inviteCode(location.hash)
  ? 'Link mời không đầy đủ. Hãy sao chép lại cả đường link rồi mở lại.' : '')

export default function App() {
  const [connection, setConnection] = useState(readConnection)
  const [session, setSession] = useState(readSession)
  const [invite, setInvite] = useState(() => inviteCode(location.hash))
  const [message, setMessage] = useState(() => brokenInvite())
  // Mở link mời trong lúc đang xem demo thì dùng máy chủ thật.
  const baseUrl = connection.baseUrl || (invite ? defaultConnection.baseUrl : '')
  const token = session?.baseUrl === baseUrl ? session.token : undefined

  const client = useMemo(() => createClient(baseUrl, {
    token,
    onExpired() {
      if (readSession()?.token !== token) return // đã đăng nhập lại bằng phiên khác
      saveSession(null)
      setSession(null)
      setMessage('Bạn đã bị đăng xuất: phiên hết hạn, mật khẩu đã đổi hoặc chủ nhà đã thu hồi quyền.')
    },
  }), [baseUrl, token])

  useEffect(() => {
    const onHash = () => { const code = inviteCode(location.hash); if (code) setInvite(code); else if (brokenInvite()) setMessage(brokenInvite()) }
    const onStorage = (event) => { if (event.key === SESSION_KEY || event.key === null) setSession(readSession()) }
    window.addEventListener('hashchange', onHash)
    window.addEventListener('storage', onStorage) // đăng nhập/đăng xuất ở tab khác
    return () => {
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  function closeInvite() {
    setInvite(null)
    if (location.hash) history.replaceState(null, '', location.pathname)
  }
  function signIn({ token: newToken, user }) {
    if (token) client.logout().catch(() => {}) // đang đăng nhập người khác trên máy này
    const next = { baseUrl, token: newToken, user }
    saveSession(next)
    setSession(next)
    connect({ ...connection, baseUrl })
    closeInvite()
  }
  function signOut() {
    client.logout().catch(() => {})
    saveSession(null)
    setSession(null)
    setMessage('')
  }
  function connect(next) {
    saveConnection(next)
    setConnection(next)
    setMessage('')
  }

  const demo = !baseUrl
  if (demo || (token && !invite)) {
    return <Dashboard key={baseUrl + connection.deviceId + token} client={client} demo={demo} user={demo ? DEMO_USER : session.user}
      connection={connection} onConnect={connect} onSignOut={signOut} />
  }
  return <AuthScreen key={baseUrl + invite} client={client} connection={connection} message={message} invite={invite}
    currentUser={token ? session.user : null} onSignIn={signIn} onConnect={connect} onInvite={setInvite} onCloseInvite={closeInvite} />
}

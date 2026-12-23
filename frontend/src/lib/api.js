// Data Contract: docs/DATA_CONTRACT.md
import { sleep } from './polling'

/** token: mã phiên đăng nhập. onExpired: được gọi khi phiên hết hạn hoặc bị chủ nhà thu hồi. */
export function createClient(base, { token, onExpired } = {}) {
  async function call(path, { method = 'GET', body, key } = {}) {
    // Header chỉ nhận ký tự ASCII; bộ gõ tiếng Việt dễ làm key có dấu.
    if (key && !/^[\x21-\x7e]+$/.test(key)) throw new Error('Mã cài đặt không có dấu hay khoảng trắng, hãy kiểm tra lại')
    const response = await fetch(base + '/api' + path, {
      method,
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(key && { 'X-API-Key': key }),
      },
      body: body && JSON.stringify(body),
    }).catch(() => { throw new Error('Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại') })
    const data = await response.json().catch(() => ({}))
    if (response.ok) return data
    if (response.status === 401 && token) onExpired?.()
    throw Object.assign(new Error(data.error || `Máy chủ trả lỗi HTTP ${response.status}`), { status: response.status })
  }
  const send = (method) => (path, body, key) => call(path, { method, body, key })
  const post = send('POST')
  const put = send('PUT')
  const remove = send('DELETE')
  const query = (deviceId) => '?deviceId=' + encodeURIComponent(deviceId)

  return {
    status: () => call('/auth/status'),
    login: (form) => post('/auth/login', form),
    setup: ({ key, ...form }) => post('/auth/setup', form, key),
    recover: ({ key, ...form }) => post('/auth/recover', form, key),
    invitation: (code) => post('/auth/invite', { code }),
    accept: (form) => post('/auth/accept', form),
    logout: () => post('/auth/logout'),
    changePassword: (form) => put('/auth/password', form),

    members: () => call('/members'),
    invite: (name) => post('/members/invites', { name }),
    cancelInvite: (id) => remove('/members/invites/' + id),
    resetMember: (id) => post(`/members/${id}/reset`),
    removeMember: (id) => remove('/members/' + id),

    latest: (deviceId) => call('/latest' + query(deviceId)),
    history: (deviceId, minutes, points) => call(`/history${query(deviceId)}&minutes=${minutes}&points=${points}`),
    access: (deviceId, limit) => call(`/access${query(deviceId)}&limit=${limit}`),
    cards: (deviceId) => call('/cards' + query(deviceId)),
    renameCard: (deviceId, uid, name) => put(`/cards/${uid}${query(deviceId)}`, { name }),
    alerts: (deviceId) => call(`/alerts${query(deviceId)}&limit=50`),
    thresholds: () => call('/thresholds'),
    updateThresholds: (values) => put('/thresholds', values),
    /** Gửi lệnh rồi chờ mạch xác nhận; báo lỗi nếu mạch không trả lời. */
    async execute(deviceId, target, value) {
      const { cmdId } = await post('/commands' + query(deviceId), { target, value })
      for (let attempt = 0; attempt < 12; attempt += 1) {
        await sleep(1000)
        // Lệnh đã gửi rồi: mất mạng một lần lúc hỏi kết quả thì hỏi lại, đừng vội báo thất bại.
        const { status } = await call('/commands/' + cmdId).catch((cause) => {
          if (cause.status && cause.status < 500 && cause.status !== 429) throw cause
          return {}
        })
        if (status === 'done') return
        if (status === 'timeout') break
      }
      throw new Error('Mạch không phản hồi, lệnh có thể chưa được thực hiện')
    },
  }
}

// Những gì app nhớ trên máy: phiên đăng nhập và cài đặt kết nối.
export const defaultConnection = {
  baseUrl: import.meta.env.VITE_API_BASE_URL || 'https://iot-prj-smarthome.onrender.com',
  deviceId: 'esp32-01', // mạch thật; mock dùng mock-01
}
export const SESSION_KEY = 'iot-session'

export const readConnection = () => ({
  baseUrl: localStorage.getItem('iot-api-url') ?? defaultConnection.baseUrl, // '' = chế độ demo
  deviceId: localStorage.getItem('iot-device-id') ?? defaultConnection.deviceId,
})
export function saveConnection({ baseUrl, deviceId }) {
  localStorage.setItem('iot-api-url', baseUrl)
  localStorage.setItem('iot-device-id', deviceId)
}

/** Phiên gắn với đúng máy chủ đã cấp nó: đổi URL thì không gửi mã phiên sang máy chủ khác. */
export function readSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)) } catch { return null }
}
export function saveSession(session) {
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  else localStorage.removeItem(SESSION_KEY)
}

export function cleanDeviceId(value) {
  const id = value.trim() || defaultConnection.deviceId
  if (!/^[\w-]{1,64}$/.test(id)) throw new Error('Mã thiết bị chỉ gồm chữ không dấu, số, dấu - và _.')
  return id
}
export function cleanBase(value) {
  const wrong = new Error('Nhập URL gốc dạng https://ten-backend (không có /api).')
  let url
  try { url = new URL(value.trim()) } catch { throw wrong }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw wrong
  if (location.protocol === 'https:' && url.protocol === 'http:') throw new Error('Web HTTPS cần URL máy chủ HTTPS.')
  return url.origin
}

/** Lấy mã mời từ cả link lẫn mã trần. Mã nằm sau dấu # nên trình duyệt không gửi nó lên máy chủ web. */
export const inviteCode = (text) => /(?:#invite=|^)([\w-]{43})$/.exec(text.trim())?.[1] ?? null

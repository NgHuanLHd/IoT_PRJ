// Data Contract: https://github.com/NgHuanLHd/IoT_PRJ/blob/main/docs/DATA_CONTRACT.md
export const defaultApiBase = import.meta.env?.VITE_API_BASE_URL || 'https://iot-prj-smarthome.onrender.com'
export const deviceId = 'esp32-01'

export function cleanBase(value) {
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  const url = new URL(trimmed)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Nhập URL gốc dạng https://ten-backend (không có /api).')
  }
  return url.origin
}

async function request(base, path, { key, ...options } = {}) {
  const response = await fetch(base + path, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'X-API-Key': key } : {}) },
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error || `Máy chủ trả lỗi HTTP ${response.status}`)
  }
  return response.json()
}

const query = `?deviceId=${encodeURIComponent(deviceId)}`
export const latest = (base) => request(base, `/api/latest${query}`)
export const history = (base) => request(base, `/api/history${query}&minutes=60&points=120`)
export const alerts = (base) => request(base, `/api/alerts${query}&limit=50`)
export const thresholds = (base) => request(base, '/api/thresholds')
export const updateThresholds = (base, values, key) => request(base, '/api/thresholds', {
  key, method: 'PUT', body: JSON.stringify(values),
})
export const sendCommand = (base, target, value, key) => request(base, `/api/commands${query}`, {
  key, method: 'POST', body: JSON.stringify({ target, value }),
})
export const command = (base, cmdId) => request(base, `/api/commands/${encodeURIComponent(cmdId)}`)

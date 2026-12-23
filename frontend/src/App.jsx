import { useEffect, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, AlertTriangle, Bell, ChartNoAxesCombined, CirclePower, Droplets, Fan, Flame, House, Lightbulb, LockKeyhole, PersonStanding, RefreshCw, Settings2, Sun, Thermometer, Wifi, WifiOff, Zap } from 'lucide-react'
import * as api from './lib/api'
import './App.css'

const sensors = [
  { key: 'temperature', label: 'Nhiệt độ', unit: '°C', icon: Thermometer, tone: 'warm', color: '#ec8759', fill: '#ffede2' },
  { key: 'humidity', label: 'Độ ẩm', unit: '%', icon: Droplets, tone: 'cool', color: '#5e9dec', fill: '#e0efff' },
  { key: 'gas', label: 'Khí gas', unit: 'ADC', icon: Flame, tone: 'amber', color: '#d9954f', fill: '#fff0d6' },
  { key: 'lux', label: 'Ánh sáng', unit: 'ADC', icon: Sun, tone: 'sunny', color: '#c6a142', fill: '#fff7d7' },
]
const outputs = [
  { key: 'lamp', label: 'Đèn', icon: Lightbulb, on: 'Đang bật' },
  { key: 'fan', label: 'Quạt', icon: Fan, on: 'Đang chạy' },
  { key: 'door', label: 'Cửa', icon: LockKeyhole, on: 'Đang mở' },
  { key: 'buzzer', label: 'Còi', icon: Bell, on: 'Đang kêu' },
]
const defaults = {
  temperature: { min: null, max: 35 }, humidity: { min: null, max: 85 },
  gas: { min: null, max: 600 }, lux: { min: null, max: null },
}
const asInputs = (values) => Object.fromEntries(sensors.map(({ key }) => [
  key, { min: values[key]?.min == null ? '' : String(values[key].min), max: values[key]?.max == null ? '' : String(values[key].max) },
]))
const demoSnapshot = () => ({
  deviceId: api.deviceId, online: true,
  telemetry: { ts: Date.now(), temperature: 28.4, humidity: 63, gas: 320, lux: 1540, motion: false },
  state: { ts: Date.now(), lamp: false, fan: false, door: false, buzzer: false },
})
const demoHistory = () => Array.from({ length: 24 }, (_, i) => ({
  ts: Date.now() - (23 - i) * 150000,
  temperature: +(27.5 + Math.sin(i / 3) * 1.3).toFixed(1),
  humidity: +(63 + Math.cos(i / 3) * 4).toFixed(1),
  gas: 310 + Math.round(Math.sin(i / 4) * 24),
  lux: 1450 + Math.round(Math.cos(i / 3) * 250),
}))
const clock = (ts) => ts == null ? '--:--' : new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
const number = (value, digits = 0) => value == null || !Number.isFinite(Number(value))
  ? '—' : Number(value).toFixed(digits)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function SensorCard({ sensor, reading, limits }) {
  const Icon = sensor.icon
  const value = reading?.[sensor.key]
  const out = value != null && ((limits?.max != null && value > limits.max) || (limits?.min != null && value < limits.min))
  return <div className={'metric ' + sensor.tone}>
    <Icon size={25} /><span>{sensor.label}</span>
    <strong>{number(value, sensor.key === 'temperature' || sensor.key === 'humidity' ? 1 : 0)}<small>{sensor.unit}</small></strong>
    <p>{value == null ? 'Chưa có dữ liệu' : out ? 'Vượt ngưỡng cảnh báo' : 'Đang ghi nhận'}</p>
  </div>
}

export default function App() {
  const [tab, setTab] = useState('home')
  const [baseUrl, setBaseUrl] = useState(() => localStorage.getItem('iot-api-url') ?? api.defaultApiBase)
  const [apiKey, setApiKey] = useState(() => sessionStorage.getItem('iot-api-key') ?? '')
  const [draftUrl, setDraftUrl] = useState(baseUrl)
  const [draftKey, setDraftKey] = useState(apiKey)
  const [snapshot, setSnapshot] = useState(() => baseUrl ? { deviceId: api.deviceId, online: false, telemetry: null, state: null } : demoSnapshot())
  const [records, setRecords] = useState(() => baseUrl ? [] : demoHistory())
  const [alertList, setAlertList] = useState([])
  const [limits, setLimits] = useState(defaults)
  const [thresholdDraft, setThresholdDraft] = useState(() => asInputs(defaults))
  const [thresholdBusy, setThresholdBusy] = useState(false)
  const [metric, setMetric] = useState('temperature')
  const [busyTarget, setBusyTarget] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [demoAlert, setDemoAlert] = useState(false)
  const [received, setReceived] = useState(Date.now)
  const [now, setNow] = useState(Date.now)
  const [refreshToken, setRefreshToken] = useState(0)
  const demo = !baseUrl

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!notice) return undefined
    const timer = setTimeout(() => setNotice(''), 4200)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (!demo) return undefined
    const timer = setInterval(() => {
      const reading = {
        ts: Date.now(), temperature: +(demoAlert ? 36.2 : 27.5 + Math.random() * 1.5).toFixed(1),
        humidity: +(demoAlert ? 88 : 59 + Math.random() * 8).toFixed(1),
        gas: demoAlert ? 850 : 290 + Math.round(Math.random() * 50),
        lux: 1400 + Math.round(Math.random() * 180), motion: Math.random() < 0.2,
      }
      setSnapshot((old) => ({ ...old, telemetry: reading }))
      setRecords((old) => [...old.slice(-23), reading])
    }, 3000)
    return () => clearInterval(timer)
  }, [demo, demoAlert])
  useEffect(() => {
    if (!baseUrl) return undefined
    let active = true
    const poll = async () => {
      try {
        const [current, past, alertList, thresholdList] = await Promise.all([
          api.latest(baseUrl), api.history(baseUrl), api.alerts(baseUrl), api.thresholds(baseUrl),
        ])
        if (!active) return
        setSnapshot(current)
        setRecords(past.points)
        setAlertList(alertList.alerts)
        setLimits(thresholdList)
        setReceived(Date.now())
        setError('')
      } catch (cause) {
        if (active) setError('Không kết nối được backend: ' + cause.message)
      }
    }
    poll()
    const timer = setInterval(poll, 3000)
    return () => { active = false; clearInterval(timer) }
  }, [baseUrl, refreshToken])

  const online = !!snapshot.online && (demo || now - received < 15000)
  const reading = snapshot.telemetry
  const state = snapshot.state
  const visibleAlerts = demo
    ? demoAlert ? [{ id: 'demo', metric: 'gas', type: 'high', value: reading?.gas, threshold: 600, startedAt: now, endedAt: null }] : []
    : alertList.filter((item) => item.endedAt == null)
  const allAlerts = demo ? visibleAlerts : alertList
  const currentMetric = sensors.find((item) => item.key === metric)
  const chart = records.map((item) => ({ ...item, time: clock(item.ts) }))

  function saveConnection(event) {
    event.preventDefault()
    let next
    try { next = api.cleanBase(draftUrl) } catch (cause) { setNotice(cause.message); return }
    if (next && location.protocol === 'https:' && next.startsWith('http:')) {
      setNotice('Web HTTPS cần URL backend HTTPS.')
      return
    }
    localStorage.setItem('iot-api-url', next)
    sessionStorage.setItem('iot-api-key', draftKey.trim())
    setApiKey(draftKey.trim())
    setBaseUrl(next)
    setSnapshot(next ? { deviceId: api.deviceId, online: false, telemetry: null, state: null } : demoSnapshot())
    setRecords(next ? [] : demoHistory())
    setAlertList([])
    setLimits(defaults)
    setThresholdDraft(asInputs(defaults))
    setDemoAlert(false)
    setError('')
    setReceived(0)
    setRefreshToken((old) => old + 1)
    setNotice(next ? 'Đã lưu. Đang kết nối backend…' : 'Đã chuyển sang chế độ demo')
  }

  function openAlertScreen() {
    setThresholdDraft(asInputs(limits))
    setTab('alerts')
  }

  async function saveThresholds(event) {
    event.preventDefault()
    if (thresholdBusy) return
    const payload = {}
    for (const { key, label } of sensors) {
      const values = {}
      for (const bound of ['min', 'max']) {
        const raw = thresholdDraft[key][bound].trim()
        values[bound] = raw === '' ? null : Number(raw)
        if (raw !== '' && !Number.isFinite(values[bound])) {
          setNotice(label + ': hãy nhập số hợp lệ hoặc để trống.')
          return
        }
      }
      if (values.min != null && values.max != null && values.min >= values.max) {
        setNotice(label + ': ngưỡng tối thiểu phải nhỏ hơn tối đa.')
        return
      }
      payload[key] = values
    }
    setThresholdBusy(true)
    try {
      const updated = demo ? payload : await api.updateThresholds(baseUrl, payload, apiKey)
      setLimits(updated)
      setThresholdDraft(asInputs(updated))
      if (!demo) setRefreshToken((old) => old + 1)
      setNotice(demo ? 'Đã đổi ngưỡng trong chế độ demo' : 'Backend đã lưu ngưỡng mới')
    } catch (cause) {
      setNotice('Không lưu được ngưỡng: ' + cause.message)
    } finally {
      setThresholdBusy(false)
    }
  }

  async function send(target, value) {
    if (busyTarget || !online || !state || typeof state[target] !== 'boolean') return
    setBusyTarget(target)
    try {
      if (demo) {
        setSnapshot((old) => ({ ...old, state: { ...old.state, [target]: value, ts: Date.now() } }))
        setNotice('Đã đổi trạng thái trong chế độ demo')
        return
      }
      const sent = await api.sendCommand(baseUrl, target, value, apiKey)
      setNotice('Đã gửi lệnh. Đang chờ mạch xác nhận…')
      for (let attempt = 0; attempt < 18; attempt += 1) {
        await sleep(700)
        const result = await api.command(baseUrl, sent.cmdId)
        if (result.status === 'timeout') throw new Error('Mạch không xác nhận lệnh trong 10 giây')
        if (result.status === 'done') {
          const latestState = await api.latest(baseUrl)
          setSnapshot(latestState)
          setReceived(Date.now())
          if (latestState.state?.[target] !== value) throw new Error('Trạng thái mạch không khớp lệnh')
          setNotice('Mạch đã xác nhận: ' + outputs.find((item) => item.key === target).label)
          setRefreshToken((old) => old + 1)
          return
        }
      }
      throw new Error('Hết thời gian chờ mạch xác nhận')
    } catch (cause) {
      setNotice('Điều khiển thất bại: ' + cause.message)
    } finally {
      setBusyTarget('')
    }
  }

  return <div className="app">
    <header><div className="logo"><Activity size={22} /></div><div><strong>Nhà thông minh</strong><small>Giám sát & điều khiển</small></div><span className="header-status">{demo ? 'BẢN DEMO' : 'KẾT NỐI BACKEND'}</span><span className="wifi">{online ? <Wifi size={20} /> : <WifiOff size={20} />}</span></header>
    <aside className="sidebar" aria-label="Điều hướng web">
      <p className="side-heading">QUẢN LÝ THIẾT BỊ</p>
      <button className={tab === 'home' ? 'active' : ''} onClick={() => setTab('home')}><House size={19} /> Tổng quan</button>
      <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}><ChartNoAxesCombined size={19} /> Lịch sử dữ liệu</button>
      <button className={tab === 'alerts' ? 'active' : ''} onClick={openAlertScreen}><AlertTriangle size={19} /> Cảnh báo</button>
      <button className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}><Settings2 size={19} /> Kết nối</button>
      <div className="sidebar-foot"><span className={'status-dot ' + (online ? '' : 'offline')} />{online ? 'Thiết bị trực tuyến' : 'Thiết bị ngoại tuyến'}<small>{demo ? 'Dữ liệu mô phỏng' : 'Mã: ' + api.deviceId}</small></div>
    </aside>
    <main>
      {demo && <p className="banner">● &nbsp;CHẾ ĐỘ DEMO · Dữ liệu mô phỏng, chưa điều khiển mạch thật</p>}
      {error && <p className="error"><AlertTriangle size={16} />{error}</p>}
      {notice && <p className="toast" role="status">{notice}</p>}
      {tab === 'home' && <>
        <div className="title-row"><div><p className="eyebrow">TỔNG QUAN HỆ THỐNG</p><h1>Nhà thông minh</h1><p className="sub">Theo dõi cảm biến và điều khiển thiết bị</p></div><button className="refresh" onClick={() => setRefreshToken((old) => old + 1)} aria-label="Làm mới"><RefreshCw size={19} /></button></div>
        <div className="device"><div className="device-icon"><Zap size={24} /></div><div><strong>Thiết bị {api.deviceId}</strong><small>Cập nhật lúc {clock(reading?.ts)}</small></div><span className={'chip ' + (online ? '' : 'off')}>{online ? 'Online' : 'Offline'}</span></div>
        {demo && <button className="simulate" onClick={() => setDemoAlert((old) => !old)}>{demoAlert ? 'Khôi phục giá trị bình thường' : 'Mô phỏng vượt ngưỡng cảnh báo'}</button>}
        <div className="dashboard-grid">
          <section className="readings-panel" aria-label="Thông số môi trường">
            <div className="section-title"><h2>Chỉ số môi trường</h2><span>Hiện tại</span></div>
            <div className="metrics">{sensors.map((item) => <SensorCard key={item.key} sensor={item} reading={reading} limits={limits[item.key]} />)}</div>
            <div className="motion-card"><PersonStanding size={22} /><div><strong>Chuyển động</strong><small>{reading?.motion == null ? 'Chưa có dữ liệu' : reading.motion ? 'Có chuyển động' : 'Không có chuyển động'}</small></div></div>
            {visibleAlerts.length > 0 && <div className="alert"><AlertTriangle size={22} /><div><strong>{visibleAlerts.length} cảnh báo đang diễn ra</strong>{visibleAlerts.map((item) => <small key={item.id}>{sensors.find((sensor) => sensor.key === item.metric)?.label || item.metric}: {number(item.value)} / ngưỡng {number(item.threshold)}</small>)}</div></div>}
          </section>
          <section className="controls-panel" aria-label="Điều khiển thiết bị">
            <div className="section-title"><h2>Điều khiển</h2><span>{busyTarget ? 'Đang chờ xác nhận' : 'Trạng thái từ mạch'}</span></div>
            <div className="card output-list">{outputs.map((item) => {
              const Icon = item.icon
              const enabled = state?.[item.key]
              return <div className="control-row" key={item.key}><div className="control-icon"><Icon size={22} /></div><div><strong>{item.label}</strong><small>{enabled == null ? 'Chưa có trạng thái' : enabled ? item.on : 'Đang tắt'}</small></div><button role="switch" aria-label={'Bật hoặc tắt ' + item.label} aria-checked={!!enabled} disabled={!online || !!busyTarget || enabled == null} onClick={() => send(item.key, !enabled)} className={'switch ' + (enabled ? 'on' : '')}><i /></button></div>
            })}</div>
            <button className="history-link" onClick={() => setTab('history')}><ChartNoAxesCombined size={20} /> Xem biểu đồ lịch sử <span>→</span></button>
          </section>
        </div>
      </>}
      {tab === 'history' && <>
        <p className="eyebrow">DỮ LIỆU THEO THỜI GIAN</p><h1>Lịch sử</h1><p className="sub">{demo ? 'Dữ liệu mô phỏng' : 'Dữ liệu trung bình trong 60 phút gần nhất'}</p>
        <div className="card chart-card"><div className="section-title"><h2>Biểu đồ cảm biến</h2><span>{currentMetric.unit}</span></div><div className="metric-tabs">{sensors.map((item) => <button key={item.key} className={metric === item.key ? 'selected' : ''} onClick={() => setMetric(item.key)}>{item.label}</button>)}</div><div className="chart">{records.length ? <ResponsiveContainer width="100%" height="100%"><AreaChart data={chart} margin={{ top: 20, right: 4, left: -24, bottom: 0 }}><CartesianGrid stroke="#e9edf3" vertical={false} /><XAxis dataKey="time" tick={{ fontSize: 10 }} minTickGap={20} axisLine={false} tickLine={false} /><YAxis tick={{ fontSize: 10 }} axisLine={false} tickLine={false} domain={['auto', 'auto']} /><Tooltip /><Area type="monotone" dataKey={metric} stroke={currentMetric.color} strokeWidth={3} fill={currentMetric.fill} connectNulls={false} /></AreaChart></ResponsiveContainer> : <p className="empty-chart">Chưa có dữ liệu lịch sử</p>}</div></div>
        <div className="section-title"><h2>Ghi nhận gần đây</h2></div><div className="readings">{[...records].reverse().slice(0, 8).map((item, i) => <div key={item.ts + '-' + i}><span>{clock(item.ts)}</span><strong>{number(item.temperature, 1)}°C</strong><strong>{number(item.humidity, 1)}%</strong><strong>{number(item.gas)} ADC</strong></div>)}{!records.length && <p className="empty-chart">Chưa có bản ghi</p>}</div>
      </>}
      {tab === 'alerts' && <>
        <p className="eyebrow">THEO DÕI BẤT THƯỜNG</p><h1>Cảnh báo</h1><p className="sub">{demo ? 'Cảnh báo mô phỏng' : 'Danh sách cảnh báo do backend ghi nhận'}</p>
        <div className="section-title"><h2>Danh sách cảnh báo</h2><span>{visibleAlerts.length} đang diễn ra</span></div>
        <div className="alert-list">{allAlerts.length ? allAlerts.map((item) => {
          const sensor = sensors.find(({ key }) => key === item.metric)
          return <div className={'alert-item ' + (item.endedAt == null ? 'active' : '')} key={item.id}>
            <AlertTriangle size={20} />
            <div><strong>{sensor?.label || item.metric} {item.type === 'low' ? 'thấp' : 'cao'}</strong><small>Giá trị {number(item.value)} {sensor?.unit} · ngưỡng {number(item.threshold)} {sensor?.unit}</small><small>Bắt đầu: {new Date(item.startedAt).toLocaleString('vi-VN')}</small></div>
            <span>{item.endedAt == null ? 'Đang diễn ra' : 'Đã kết thúc'}</span>
          </div>
        }) : <div className="card empty-alerts">Chưa có cảnh báo nào được ghi nhận.</div>}</div>
        <div className="section-title"><h2>Ngưỡng cảnh báo</h2><span>Đơn vị theo cảm biến</span></div>
        <form className="card threshold-form" onSubmit={saveThresholds}>
          {sensors.map(({ key, label, unit }) => <div className="threshold-row" key={key}>
            <strong>{label} <small>({unit})</small></strong>
            {['min', 'max'].map((bound) => <label key={bound}>{bound === 'min' ? 'Tối thiểu' : 'Tối đa'}
              <input type="number" step="any" inputMode="decimal" placeholder="Không kiểm tra" value={thresholdDraft[key][bound]} onChange={(event) => setThresholdDraft((old) => ({ ...old, [key]: { ...old[key], [bound]: event.target.value } }))} />
            </label>)}
          </div>)}
          <p className="threshold-help">Để trống một ô nếu không muốn kiểm tra ngưỡng đó. Gas và ánh sáng dùng giá trị ADC, chưa quy đổi ra đơn vị vật lý.</p>
          <button type="submit" disabled={thresholdBusy}>{thresholdBusy ? 'Đang lưu…' : 'Lưu ngưỡng cảnh báo'}</button>
        </form>
      </>}
      {tab === 'settings' && <>
        <p className="eyebrow">THIẾT LẬP KẾT NỐI</p><h1>Kết nối backend</h1><p className="sub">Nhập URL do thành viên 2 cung cấp; để trống URL để dùng chế độ demo.</p>
        <form className="card connection-form" onSubmit={saveConnection}>
          <label htmlFor="backend-url">URL backend</label><input id="backend-url" type="url" placeholder="https://iot-prj-smarthome.onrender.com" value={draftUrl} onChange={(event) => setDraftUrl(event.target.value)} />
          <label htmlFor="api-key">API key (chỉ cần nếu backend có đặt)</label><input id="api-key" type="password" autoComplete="off" placeholder="X-API-Key" value={draftKey} onChange={(event) => setDraftKey(event.target.value)} />
          <button type="submit">Lưu và kết nối</button>
          <small>URL lưu trên thiết bị. API key chỉ giữ trong phiên ứng dụng; không đưa mật khẩu MQTT vào đây.</small>
        </form>
        <div className="settings"><div><strong>Mã thiết bị</strong><span>{api.deviceId}</span></div><div><strong>Nguồn dữ liệu</strong><span>{demo ? 'Demo trên thiết bị' : baseUrl}</span></div><div><strong>Chu kỳ cập nhật</strong><span>3 giây</span></div><div><strong>Ngưỡng hiện tại</strong><span>{sensors.map((item) => item.label + ': ' + (limits[item.key]?.max ?? '—')).join(' · ')}</span></div></div>
        <p className="sub note"><CirclePower size={15} /> Điều khiển chỉ được coi là hoàn tất khi mạch xác nhận lệnh. Với app Android, URL backend phải truy cập được từ điện thoại.</p>
      </>}
    </main>
    <nav><button className={tab === 'home' ? 'active' : ''} onClick={() => setTab('home')}><House size={21} /><span>Tổng quan</span></button><button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}><ChartNoAxesCombined size={21} /><span>Lịch sử</span></button><button className={tab === 'alerts' ? 'active' : ''} onClick={openAlertScreen}><AlertTriangle size={21} /><span>Cảnh báo</span></button><button className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}><Settings2 size={21} /><span>Kết nối</span></button></nav>
  </div>
}

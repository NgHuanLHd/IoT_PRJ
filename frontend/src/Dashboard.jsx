import { useEffect, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, AlertTriangle, ChartNoAxesCombined, Droplets, House, Lamp, Lightbulb, LockKeyhole, RefreshCw, Sun, SunMoon, Thermometer, UserRound, Wifi, WifiOff, Zap } from 'lucide-react'
import Account from './Account'

const sensors = [
  { key: 'temperature', label: 'Nhiệt độ', unit: '°C', icon: Thermometer, tone: 'warm', color: '#ec8759', fill: '#ffede2' },
  { key: 'humidity', label: 'Độ ẩm', unit: '%', icon: Droplets, tone: 'cool', color: '#5e9dec', fill: '#e0efff' },
  { key: 'light', label: 'Ánh sáng', unit: '%', icon: Sun, tone: 'sunny', color: '#c6a142', fill: '#fff7d7' },
]
const outputs = [
  { key: 'room1', label: 'Đèn phòng 1', icon: Lightbulb, on: 'Đang bật', off: 'Đang tắt' },
  { key: 'room2', label: 'Đèn phòng 2', icon: Lightbulb, on: 'Đang bật', off: 'Đang tắt' },
  { key: 'room3', label: 'Đèn phòng 3', icon: Lightbulb, on: 'Đang bật', off: 'Đang tắt' },
  { key: 'outdoor', label: 'Đèn ngoài trời', icon: Lamp, on: 'Đang bật', off: 'Đang tắt' },
  { key: 'outdoorAuto', label: 'Tự động đèn ngoài trời', icon: SunMoon, on: 'Tự bật khi trời tối', off: 'Đang tắt' },
  { key: 'door', label: 'Cửa', icon: LockKeyhole, on: 'Đang mở, tự đóng sau 5 giây', off: 'Đang đóng' },
]
// Render đặt sau Cloudflare, gọi quá dày sẽ bị chặn (429), nên chỉ trạng thái hiện tại mới cần cập nhật nhanh.
const LATEST_MS = 5000
const SLOW_MS = 30000
const DOOR_MS = 5000
const defaults = {
  temperature: { min: null, max: 35 }, humidity: { min: null, max: 85 },
  light: { min: null, max: null },
}
const asInputs = (values) => Object.fromEntries(sensors.map(({ key }) => [
  key, { min: values[key]?.min == null ? '' : String(values[key].min), max: values[key]?.max == null ? '' : String(values[key].max) },
]))
const emptySnapshot = { online: false, telemetry: null, state: null }
const demoSnapshot = () => ({
  online: true,
  telemetry: { ts: Date.now(), temperature: 28.4, humidity: 63, light: 62 },
  state: { ts: Date.now(), room1: false, room2: false, room3: false, outdoor: false, outdoorAuto: true, door: false },
})
const demoHistory = () => Array.from({ length: 24 }, (_, i) => ({
  ts: Date.now() - (23 - i) * 150000,
  temperature: +(27.5 + Math.sin(i / 3) * 1.3).toFixed(1),
  humidity: +(63 + Math.cos(i / 3) * 4).toFixed(1),
  light: 60 + Math.round(Math.cos(i / 3) * 20),
}))
const clock = (ts) => ts == null ? '--:--' : new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
const number = (value, digits = 0) => value == null || !Number.isFinite(Number(value))
  ? '—' : Number(value).toFixed(digits)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Gọi task lặp lại; chờ lần trước xong mới hẹn lần sau để không dồn yêu cầu khi mạng chậm. */
function startPolling(task, ms) {
  let active = true
  let timer
  const run = async () => {
    await task(() => active)
    if (active) timer = setTimeout(run, ms)
  }
  run()
  return () => { active = false; clearTimeout(timer) }
}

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

export default function Dashboard({ client, demo, user, connection, onConnect, onSignOut }) {
  const { deviceId } = connection
  const owner = user.role === 'owner'
  const [tab, setTab] = useState('home')
  const [snapshot, setSnapshot] = useState(() => demo ? demoSnapshot() : emptySnapshot)
  const [records, setRecords] = useState(() => demo ? demoHistory() : [])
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
        light: 55 + Math.round(Math.random() * 15),
      }
      setSnapshot((old) => ({ ...old, telemetry: reading }))
      setRecords((old) => [...old.slice(-23), reading])
    }, 3000)
    return () => clearInterval(timer)
  }, [demo, demoAlert])
  useEffect(() => {
    if (demo) return undefined
    return startPolling(async (isActive) => {
      try {
        const current = await client.latest(deviceId)
        if (!isActive()) return
        setSnapshot(current)
        setReceived(Date.now())
        setError('')
      } catch (cause) {
        if (isActive()) setError(cause.message)
      }
    }, LATEST_MS)
  }, [client, demo, deviceId, refreshToken])
  useEffect(() => {
    if (demo) return undefined
    return startPolling(async (isActive) => {
      try {
        const [alertResult, thresholdList] = await Promise.all([client.alerts(deviceId), client.thresholds()])
        if (!isActive()) return
        setAlertList(alertResult.alerts)
        setLimits(thresholdList)
      } catch (cause) {
        if (isActive()) setNotice('Không tải được cảnh báo: ' + cause.message)
      }
    }, SLOW_MS)
  }, [client, demo, deviceId, refreshToken])
  const historyOpen = tab === 'history'
  useEffect(() => {
    if (demo || !historyOpen) return undefined
    return startPolling(async (isActive) => {
      try {
        const past = await client.history(deviceId)
        if (isActive()) setRecords(past.points)
      } catch (cause) {
        if (isActive()) setNotice('Không tải được lịch sử: ' + cause.message)
      }
    }, SLOW_MS)
  }, [client, demo, deviceId, refreshToken, historyOpen])

  const online = !!snapshot.online && (demo || now - received < 15000)
  const reading = snapshot.telemetry
  const state = snapshot.state
  const visibleAlerts = demo
    ? demoAlert ? [{ id: 'demo', metric: 'temperature', type: 'high', value: reading?.temperature, threshold: limits.temperature?.max ?? 35, startedAt: now, endedAt: null }] : []
    : alertList.filter((item) => item.endedAt == null)
  const allAlerts = demo ? visibleAlerts : alertList
  const currentMetric = sensors.find((item) => item.key === metric)
  const chart = records.map((item) => ({ ...item, time: clock(item.ts) }))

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
      const updated = demo ? payload : await client.updateThresholds(payload)
      setLimits(updated)
      setThresholdDraft(asInputs(updated))
      if (!demo) setRefreshToken((old) => old + 1)
      setNotice(demo ? 'Đã đổi ngưỡng trong chế độ demo' : 'Đã lưu ngưỡng mới')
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
        const change = (values) => setSnapshot((old) => ({ ...old, state: { ...old.state, ...values, ts: Date.now() } }))
        change(target === 'outdoor' ? { outdoor: value, outdoorAuto: false } : { [target]: value })
        if (target === 'door' && value) setTimeout(() => change({ door: false }), DOOR_MS)
        setNotice('Đã đổi trạng thái trong chế độ demo')
        return
      }
      const sent = await client.sendCommand(deviceId, target, value)
      setNotice('Đã gửi lệnh. Đang chờ mạch xác nhận…')
      for (let attempt = 0; attempt < 12; attempt += 1) {
        await sleep(1000)
        const result = await client.command(sent.cmdId)
        if (result.status === 'timeout') throw new Error('Mạch không xác nhận lệnh trong 10 giây')
        if (result.status === 'done') {
          const latestState = await client.latest(deviceId)
          setSnapshot(latestState)
          setReceived(Date.now())
          if (latestState.state?.[target] !== value) throw new Error('Trạng thái mạch không khớp lệnh')
          setNotice('Mạch đã xác nhận: ' + outputs.find((item) => item.key === target).label)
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
    <header><div className="logo"><Activity size={22} /></div><div><strong>Nhà thông minh</strong><small>Giám sát & điều khiển</small></div><span className="header-status">{demo ? 'BẢN DEMO' : user.name}</span><span className="wifi">{online ? <Wifi size={20} /> : <WifiOff size={20} />}</span></header>
    <aside className="sidebar" aria-label="Điều hướng web">
      <p className="side-heading">NHÀ CỦA BẠN</p>
      <button className={tab === 'home' ? 'active' : ''} onClick={() => setTab('home')}><House size={19} /> Tổng quan</button>
      <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}><ChartNoAxesCombined size={19} /> Lịch sử dữ liệu</button>
      <button className={tab === 'alerts' ? 'active' : ''} onClick={openAlertScreen}><AlertTriangle size={19} /> Cảnh báo</button>
      <button className={tab === 'account' ? 'active' : ''} onClick={() => setTab('account')}><UserRound size={19} /> Tài khoản</button>
      <div className="sidebar-foot"><span className={'status-dot ' + (online ? '' : 'offline')} />{online ? 'Thiết bị trực tuyến' : 'Thiết bị ngoại tuyến'}{demo && <small>Dữ liệu mô phỏng</small>}</div>
    </aside>
    <main>
      {demo && <p className="banner">● &nbsp;CHẾ ĐỘ DEMO · Dữ liệu mô phỏng, chưa điều khiển mạch thật</p>}
      {error && <p className="error"><AlertTriangle size={16} />{error}</p>}
      {notice && <p className="toast" role="status">{notice}</p>}
      {tab === 'home' && <>
        <div className="title-row"><div><p className="eyebrow">TỔNG QUAN HỆ THỐNG</p><h1>Nhà thông minh</h1><p className="sub">Theo dõi cảm biến và điều khiển thiết bị</p></div><button className="refresh" onClick={() => setRefreshToken((old) => old + 1)} aria-label="Làm mới"><RefreshCw size={19} /></button></div>
        <div className="device"><div className="device-icon"><Zap size={24} /></div><div><strong>Mạch điều khiển</strong><small>Cập nhật lúc {clock(reading?.ts)}</small></div><span className={'chip ' + (online ? '' : 'off')}>{online ? 'Online' : 'Offline'}</span></div>
        {demo && <button className="simulate" onClick={() => setDemoAlert((old) => !old)}>{demoAlert ? 'Khôi phục giá trị bình thường' : 'Mô phỏng vượt ngưỡng cảnh báo'}</button>}
        <div className="dashboard-grid">
          <section className="readings-panel" aria-label="Thông số môi trường">
            <div className="section-title"><h2>Chỉ số môi trường</h2><span>Hiện tại</span></div>
            <div className="metrics">{sensors.map((item) => <SensorCard key={item.key} sensor={item} reading={reading} limits={limits[item.key]} />)}</div>
            {visibleAlerts.length > 0 && <div className="alert"><AlertTriangle size={22} /><div><strong>{visibleAlerts.length} cảnh báo đang diễn ra</strong>{visibleAlerts.map((item) => <small key={item.id}>{sensors.find((sensor) => sensor.key === item.metric)?.label || item.metric}: {number(item.value)} / ngưỡng {number(item.threshold)}</small>)}</div></div>}
          </section>
          <section className="controls-panel" aria-label="Điều khiển thiết bị">
            <div className="section-title"><h2>Điều khiển</h2><span>{busyTarget ? 'Đang chờ xác nhận' : 'Trạng thái từ mạch'}</span></div>
            <div className="card output-list">{outputs.map((item) => {
              const Icon = item.icon
              const enabled = state?.[item.key]
              return <div className="control-row" key={item.key}><div className="control-icon"><Icon size={22} /></div><div><strong>{item.label}</strong><small>{enabled == null ? 'Chưa có trạng thái' : enabled ? item.on : item.off}</small></div><button role="switch" aria-label={'Bật hoặc tắt ' + item.label} aria-checked={!!enabled} disabled={!online || !!busyTarget || enabled == null} onClick={() => send(item.key, !enabled)} className={'switch ' + (enabled ? 'on' : '')}><i /></button></div>
            })}</div>
            <button className="history-link" onClick={() => setTab('history')}><ChartNoAxesCombined size={20} /> Xem biểu đồ lịch sử <span>→</span></button>
          </section>
        </div>
      </>}
      {tab === 'history' && <>
        <p className="eyebrow">DỮ LIỆU THEO THỜI GIAN</p><h1>Lịch sử</h1><p className="sub">{demo ? 'Dữ liệu mô phỏng' : 'Dữ liệu trung bình trong 60 phút gần nhất'}</p>
        <div className="card chart-card"><div className="section-title"><h2>Biểu đồ cảm biến</h2><span>{currentMetric.unit}</span></div><div className="metric-tabs">{sensors.map((item) => <button key={item.key} className={metric === item.key ? 'selected' : ''} onClick={() => setMetric(item.key)}>{item.label}</button>)}</div><div className="chart">{records.length ? <ResponsiveContainer width="100%" height="100%"><AreaChart data={chart} margin={{ top: 20, right: 4, left: -24, bottom: 0 }}><CartesianGrid stroke="#e9edf3" vertical={false} /><XAxis dataKey="time" tick={{ fontSize: 10 }} minTickGap={20} axisLine={false} tickLine={false} /><YAxis tick={{ fontSize: 10 }} axisLine={false} tickLine={false} domain={['auto', 'auto']} /><Tooltip /><Area type="monotone" dataKey={metric} stroke={currentMetric.color} strokeWidth={3} fill={currentMetric.fill} connectNulls={false} /></AreaChart></ResponsiveContainer> : <p className="empty-chart">Chưa có dữ liệu lịch sử</p>}</div></div>
        <div className="section-title"><h2>Ghi nhận gần đây</h2></div><div className="readings">{[...records].reverse().slice(0, 8).map((item, i) => <div key={item.ts + '-' + i}><span>{clock(item.ts)}</span><strong>{number(item.temperature, 1)}°C</strong><strong>{number(item.humidity, 1)}%</strong><strong>{number(item.light)}% sáng</strong></div>)}{!records.length && <p className="empty-chart">Chưa có bản ghi</p>}</div>
      </>}
      {tab === 'alerts' && <>
        <p className="eyebrow">THEO DÕI BẤT THƯỜNG</p><h1>Cảnh báo</h1><p className="sub">{demo ? 'Cảnh báo mô phỏng' : 'Những lần số đo vượt ngưỡng'}</p>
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
        {owner ? <form className="card threshold-form" onSubmit={saveThresholds}>
          {sensors.map(({ key, label, unit }) => <div className="threshold-row" key={key}>
            <strong>{label} <small>({unit})</small></strong>
            {['min', 'max'].map((bound) => <label key={bound}>{bound === 'min' ? 'Tối thiểu' : 'Tối đa'}
              <input type="number" step="any" inputMode="decimal" placeholder="Không kiểm tra" value={thresholdDraft[key][bound]} onChange={(event) => setThresholdDraft((old) => ({ ...old, [key]: { ...old[key], [bound]: event.target.value } }))} />
            </label>)}
          </div>)}
          <p className="threshold-help">Để trống một ô nếu không muốn kiểm tra ngưỡng đó. Ánh sáng tính theo %, 0 là tối nhất và 100 là sáng nhất.</p>
          <button type="submit" disabled={thresholdBusy}>{thresholdBusy ? 'Đang lưu…' : 'Lưu ngưỡng cảnh báo'}</button>
        </form> : <div className="card threshold-form">
          {sensors.map(({ key, label, unit }) => <div className="threshold-row" key={key}>
            <strong>{label} <small>({unit})</small></strong>
            {['min', 'max'].map((bound) => <span key={bound}>{bound === 'min' ? 'Tối thiểu' : 'Tối đa'}: {limits[key]?.[bound] ?? 'không kiểm tra'}</span>)}
          </div>)}
          <p className="threshold-help">Chỉ chủ nhà đổi được ngưỡng.</p>
        </div>}
      </>}
      {tab === 'account' && <Account client={client} user={user} demo={demo} connection={connection} onConnect={onConnect} onSignOut={onSignOut} notify={setNotice} />}
    </main>
    <nav><button className={tab === 'home' ? 'active' : ''} onClick={() => setTab('home')}><House size={21} /><span>Tổng quan</span></button><button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}><ChartNoAxesCombined size={21} /><span>Lịch sử</span></button><button className={tab === 'alerts' ? 'active' : ''} onClick={openAlertScreen}><AlertTriangle size={21} /><span>Cảnh báo</span></button><button className={tab === 'account' ? 'active' : ''} onClick={() => setTab('account')}><UserRound size={21} /><span>Tài khoản</span></button></nav>
  </div>
}

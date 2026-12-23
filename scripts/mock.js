// Giả lập mạch ESP32 theo firmware/: gửi dữ liệu mỗi 3 giây, nhận lệnh và phản hồi đúng Data Contract.
// Dùng mã riêng (mock-01) để không trả lời thay cho mạch thật.
import { randomBytes } from 'node:crypto';
import mqtt from 'mqtt';
import { MAX_CARDS, parseCommand, topic } from '../src/contract.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const jitter = (n) => (Math.random() - 0.5) * 2 * n;

/** simulate = false: không tự tạo sự kiện quẹt thẻ (dùng khi kiểm thử). */
export function startMock({
  url, username, password, deviceId = 'mock-01', intervalMs = 3000, doorMs = 5000, simulate = true, log = console.log,
}) {
  const t = (kind) => topic(deviceId, kind);
  const client = mqtt.connect(url, {
    username: username || undefined,
    password: password || undefined,
    clientId: `mock-${randomBytes(4).toString('hex')}`,
    will: { topic: t('status'), payload: '{"online":false}', qos: 1, retain: true },
  });
  const state = {
    outdoor: false, outdoorAuto: true, room1: false, room2: false, room3: false, door: false,
    mode: 'home', scene: 'none', rfidCards: ['01020304', '11223344'],
  };
  const startedAt = Date.now();
  let temperature = 29;
  let humidity = 65;
  let light = 60;
  let tick = 0;
  let doorTimer;

  const send = (kind, data, opts) => client.publish(t(kind), JSON.stringify(data), opts);
  const sendState = (cmdId) => send('state', cmdId ? { ...state, cmdId } : state, { retain: true });
  const sendAccess = (event, detail) => send('access', { event, detail, door: state.door, mode: state.mode });

  function setDoor(open) {
    state.door = open;
    clearTimeout(doorTimer);
    if (!open) return;
    doorTimer = setTimeout(() => {
      state.door = false;
      sendState();
      sendAccess('AUTO_CLOSE', 'TIMER_5S');
    }, doorMs);
  }

  /** Đèn ngoài trời tự bật khi tối (< 40%), tự tắt khi sáng (> 50%). Trả về true nếu vừa đổi. */
  function autoOutdoor() {
    if (!state.outdoorAuto) return false;
    const before = state.outdoor;
    if (light < 40) state.outdoor = true;
    else if (light > 50) state.outdoor = false;
    return state.outdoor !== before;
  }

  /** Thực hiện lệnh; trả về sự kiện ra vào nếu có, hoặc false nếu mạch thật sẽ im lặng bỏ qua. */
  function execute(target, value) {
    if (target === 'rfidAdd') {
      if (state.rfidCards.includes(value) || state.rfidCards.length >= MAX_CARDS) return false;
      state.rfidCards.push(value);
      return ['RFID_CARD_ADDED', value];
    }
    if (target === 'rfidRemove') {
      if (!state.rfidCards.includes(value)) return false;
      state.rfidCards = state.rfidCards.filter((c) => c !== value);
      return ['RFID_CARD_REMOVED', value];
    }
    if (target === 'scene') {
      state.scene = value;
      if (value === 'none') return null;
      const welcome = value === 'welcome_home';
      if (welcome) state.room1 = true;
      else Object.assign(state, { room1: false, room2: false, room3: false });
      if (value === 'leave_home') state.outdoor = false;
      state.outdoorAuto = value !== 'leave_home';
      state.mode = value === 'leave_home' ? 'away' : 'home';
      setDoor(welcome);
      autoOutdoor();
      return welcome ? ['SCENE_OPEN', value] : null;
    }
    state.scene = 'none';
    if (target === 'mode') {
      state.mode = value;
      state.outdoorAuto = value === 'home' || value === 'auto';
    } else if (target === 'door') {
      setDoor(value);
      return [value ? 'REMOTE_OPEN' : 'REMOTE_CLOSE', 'MQTT'];
    } else {
      state[target] = value;
      if (target === 'outdoor') state.outdoorAuto = false;
    }
    autoOutdoor();
    return null;
  }

  function swipeCard() {
    const [known] = state.rfidCards;
    if (!known || Math.random() < 0.3) return sendAccess('RFID_DENIED', 'DEADBEEF');
    setDoor(true);
    if (state.mode === 'away') {
      Object.assign(state, { mode: 'home', outdoorAuto: true, scene: 'none' });
      autoOutdoor();
    }
    sendState();
    sendAccess('RFID_GRANTED', known);
  }

  function read() {
    tick += 1;
    temperature += (29 - temperature) * 0.05 + jitter(0.2);
    humidity = clamp(humidity + jitter(0.8), 50, 80);
    light = Math.round(clamp(50 + 40 * Math.cos(tick / 15) + jitter(3), 0, 100)); // sáng/tối luân phiên ~5 phút
    // Cứ 40 lần gửi (~2 phút) thì giả lập quá nóng trong 5 lần, để thử cảnh báo.
    const hot = tick % 40 >= 35 ? 9 : 0;
    return {
      temperature: Number((temperature + hot).toFixed(1)),
      humidity: Number(humidity.toFixed(1)),
      light,
      rssi: Math.round(-55 + jitter(5)),
      uptime_s: Math.floor((Date.now() - startedAt) / 1000),
      free_heap: Math.round(208000 + jitter(1000)),
    };
  }

  client.on('connect', () => {
    log(`[mock] đã kết nối với mã "${deviceId}", gửi mỗi ${intervalMs / 1000} giây`);
    client.subscribe(t('command'), { qos: 1 });
    send('status', { online: true }, { qos: 1, retain: true });
    sendState();
  });
  client.on('error', (e) => log(`[mock] lỗi: ${e.message || e.code}`));
  client.on('message', (_, payload) => {
    let cmd;
    try { cmd = JSON.parse(payload.toString()); } catch { return log('[mock] lệnh không phải JSON'); }
    const { target, value, error } = parseCommand(cmd);
    if (error) return log(`[mock] lệnh sai mẫu: ${error}`);
    const event = execute(target, value);
    if (event === false) return log(`[mock] không thực hiện được: ${target} = ${value}`);
    log(`[mock] lệnh: ${target} = ${value}`);
    sendState(cmd.cmdId);
    if (event) sendAccess(...event);
  });

  const timer = setInterval(() => {
    if (!client.connected) return;
    const data = read();
    send('telemetry', data);
    if (autoOutdoor()) sendState();
    if (simulate && tick % 20 === 0) swipeCard(); // ~1 phút một lần
    log('[mock]', JSON.stringify(data));
  }, intervalMs);
  const stop = () => { clearInterval(timer); clearTimeout(doorTimer); };

  return {
    send,
    /** Ngắt đột ngột như rút điện, để broker phát Last Will. */
    kill() { stop(); client.options.reconnectPeriod = 0; client.stream.destroy(); },
    async close() {
      stop();
      if (client.connected) await client.publishAsync(t('status'), '{"online":false}', { qos: 1, retain: true });
      await client.endAsync(true);
    },
  };
}

if (import.meta.main ?? process.argv[1]?.endsWith('mock.js')) {
  const { env } = process;
  const deviceId = env.MOCK_DEVICE_ID || 'mock-01';
  const mock = startMock({
    url: env.MQTT_URL || 'mqtt://localhost:1883',
    username: env.MQTT_USERNAME,
    password: env.MQTT_PASSWORD,
    deviceId,
  });
  console.log(`[mock] xem dữ liệu ở /api/latest?deviceId=${deviceId}`);
  process.once('SIGINT', () => mock.close().finally(() => process.exit(0)));
}

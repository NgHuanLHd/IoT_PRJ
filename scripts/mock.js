// Giả lập mạch ESP32: gửi dữ liệu mỗi 3 giây, nhận lệnh và phản hồi đúng Data Contract.
import { randomBytes } from 'node:crypto';
import mqtt from 'mqtt';
import { ACTUATORS, topic } from '../src/contract.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const jitter = (n) => (Math.random() - 0.5) * 2 * n;

export function startMock({ url, username, password, deviceId = 'esp32-01', intervalMs = 3000, log = console.log }) {
  const t = (kind) => topic(deviceId, kind);
  const client = mqtt.connect(url, {
    username: username || undefined,
    password: password || undefined,
    clientId: `mock-${randomBytes(4).toString('hex')}`,
    will: { topic: t('status'), payload: '{"online":false}', qos: 1, retain: true },
  });
  const state = Object.fromEntries(ACTUATORS.map((k) => [k, false]));
  let temperature = 29;
  let humidity = 65;
  let tick = 0;

  const send = (kind, data, opts) => client.publish(t(kind), JSON.stringify(data), opts);

  function read() {
    tick += 1;
    // Bật quạt thì nhiệt độ giảm dần về 26, tắt thì về 30.
    temperature += ((state.fan ? 26 : 30) - temperature) * 0.05 + jitter(0.2);
    humidity = clamp(humidity + jitter(0.8), 50, 80);
    // Cứ 40 lần gửi (~2 phút) thì giả lập rò gas trong 5 lần, để thử cảnh báo.
    const leaking = tick % 40 >= 35;
    return {
      temperature: Number(temperature.toFixed(1)),
      humidity: Number(humidity.toFixed(1)),
      gas: Math.round((leaking ? 850 : 300) + jitter(30)),
      lux: Math.round((state.lamp ? 2600 : 900) + jitter(80)),
      motion: Math.random() < 0.2,
    };
  }

  client.on('connect', () => {
    log(`[mock] đã kết nối, gửi lên ${t('telemetry')} mỗi ${intervalMs / 1000} giây`);
    client.subscribe(t('command'), { qos: 1 });
    send('status', { online: true }, { qos: 1, retain: true });
    send('state', state, { retain: true });
  });
  client.on('error', (e) => log(`[mock] lỗi: ${e.message || e.code}`));
  client.on('message', (_, payload) => {
    let cmd;
    try { cmd = JSON.parse(payload.toString()); } catch { return log('[mock] lệnh không phải JSON'); }
    if (!ACTUATORS.includes(cmd?.target) || typeof cmd.value !== 'boolean') return log('[mock] lệnh sai mẫu');
    state[cmd.target] = cmd.value;
    log(`[mock] lệnh: ${cmd.target} = ${cmd.value}`);
    send('state', { ...state, cmdId: cmd.cmdId }, { retain: true });
  });

  const timer = setInterval(() => {
    if (!client.connected) return;
    const data = read();
    send('telemetry', data);
    log('[mock]', JSON.stringify(data));
  }, intervalMs);

  return {
    send,
    /** Ngắt đột ngột như rút điện, để broker phát Last Will. */
    kill() { clearInterval(timer); client.options.reconnectPeriod = 0; client.stream.destroy(); },
    async close() {
      clearInterval(timer);
      if (client.connected) await client.publishAsync(t('status'), '{"online":false}', { qos: 1, retain: true });
      await client.endAsync(true);
    },
  };
}

if (import.meta.main ?? process.argv[1]?.endsWith('mock.js')) {
  const { env } = process;
  const mock = startMock({
    url: env.MQTT_URL || 'mqtt://localhost:1883',
    username: env.MQTT_USERNAME,
    password: env.MQTT_PASSWORD,
    deviceId: env.DEVICE_ID || 'esp32-01',
  });
  process.once('SIGINT', () => mock.close().finally(() => process.exit(0)));
}

import { randomBytes } from 'node:crypto';
import mqtt from 'mqtt';
import { checkAlerts } from './alerts.js';
import { TOPIC_ROOT, parseAccess, parseState, parseTelemetry, parseTopic, topic } from './contract.js';

export function connectMqtt({ url, username, password }, db) {
  const client = mqtt.connect(url, {
    username: username || undefined,
    password: password || undefined,
    clientId: `backend-${randomBytes(4).toString('hex')}`,
    reconnectPeriod: 3000,
  });
  const publish = (deviceId, kind, data) =>
    client.publishAsync(topic(deviceId, kind), JSON.stringify(data), { qos: 1 });

  const handlers = {
    async telemetry(deviceId, data, ts) {
      const telemetry = parseTelemetry(data);
      if (!telemetry) return false;
      await db.addTelemetry(deviceId, ts, telemetry);
      for (const alert of await checkAlerts(db, deviceId, telemetry, ts)) {
        console.log(`[alert] ${alert.metric}=${alert.value} ${alert.active ? 'VƯỢT NGƯỠNG' : 'đã ổn'}`);
        publish(deviceId, 'alert', alert).catch((e) => console.error('[mqtt]', e.message));
      }
    },
    async state(deviceId, data, ts) {
      const state = parseState(data);
      if (!state) return false;
      await db.setState(deviceId, ts, state);
      if (typeof data.cmdId === 'string') await db.commandDone(deviceId, data.cmdId, ts);
    },
    async access(deviceId, data, ts) {
      const event = parseAccess(data);
      if (!event) return false;
      await db.addAccess(deviceId, ts, event);
    },
    async status(deviceId, data) {
      if (typeof data?.online !== 'boolean') return false;
      await db.setOnline(deviceId, data.online);
    },
  };

  client.on('connect', () => {
    console.log(`[mqtt] đã kết nối ${new URL(url).host}`);
    const topics = Object.keys(handlers).map((kind) => `${TOPIC_ROOT}/+/${kind}`);
    client.subscribeAsync(topics, { qos: 1 }).catch((e) => console.error('[mqtt] subscribe:', e.message));
  });
  client.on('close', () => console.warn('[mqtt] mất kết nối, đang thử lại...'));
  client.on('error', (e) => console.error('[mqtt]', e.message || e.code));
  async function handle(name, payload, ts) {
    const target = parseTopic(name);
    if (!target) return;
    try {
      const ok = await handlers[target.kind](target.deviceId, JSON.parse(payload.toString()), ts);
      if (ok === false) console.warn(`[mqtt] bỏ qua, sai mẫu ở ${name}: ${payload}`);
    } catch (e) {
      console.warn(`[mqtt] bỏ qua ${name}: ${e.message || e.code}`);
    }
  }
  // Xử lý lần lượt từng bản tin: ghi DB là bất đồng bộ, chạy chồng nhau có thể tạo trùng cảnh báo.
  let queue = Promise.resolve();
  client.on('message', (name, payload) => {
    const ts = Date.now();
    queue = queue.then(() => handle(name, payload, ts));
  });

  return {
    get connected() { return client.connected; },
    sendCommand: ({ deviceId, cmdId, target, value }) =>
      publish(deviceId, 'command', { cmdId, target, value }),
    async close() {
      await client.endAsync(true);
      await queue;
    },
  };
}

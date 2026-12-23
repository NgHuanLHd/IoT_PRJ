import { randomBytes } from 'node:crypto';
import mqtt from 'mqtt';
import { checkAlerts } from './alerts.js';
import { TOPIC_ROOT, parseAccess, parseState, parseTelemetry, parseTopic, topic } from './contract.js';

const PAIR_MS = 2000; // state và sự kiện của cùng một lệnh tới cách nhau không quá mức này

export function connectMqtt({ url, username, password }, db) {
  const client = mqtt.connect(url, {
    username: username || undefined,
    password: password || undefined,
    clientId: `backend-${randomBytes(4).toString('hex')}`,
    reconnectPeriod: 3000,
  });
  const publish = (deviceId, kind, data) =>
    client.publishAsync(topic(deviceId, kind), JSON.stringify(data), { qos: 1 });

  // Sự kiện ra vào không kèm mã lệnh, nhưng firmware luôn gửi state kèm cmdId và sự kiện do lệnh đó gây ra sát
  // nhau. Ghép cặp hai bản tin là biết đúng ai gửi, kể cả khi hai người bấm gần như cùng lúc. MQTT không hứa giữ
  // thứ tự giữa hai topic nên bản tin nào tới trước cũng ghép được. Không ghép được thì để trống, không đoán.
  // Tên được ghi luôn vào nhật ký: sau này xóa thành viên hay đổi tên thẻ thì nhật ký cũ vẫn đúng.
  const waiting = new Map(); // mã thiết bị -> { command, event } chưa ghép được
  const slot = (deviceId) => waiting.get(deviceId) ?? waiting.set(deviceId, {}).get(deviceId);
  const same = (a, b) => a && b && a.target === b.target && a.value === b.value && Math.abs(a.ts - b.ts) <= PAIR_MS;
  const cause = ({ event, detail }, ts) => {
    const [target, value] = {
      REMOTE_OPEN: ['door', true], REMOTE_CLOSE: ['door', false], SCENE_OPEN: ['scene', detail],
      RFID_CARD_ADDED: ['rfidAdd', detail], RFID_CARD_REMOVED: ['rfidRemove', detail],
    }[event] ?? [];
    return target && { target, value: JSON.stringify(value), ts };
  };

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
      // Thẻ đã bị xóa thì bỏ tên, để sau này thêm lại không mang tên của chủ cũ.
      for (const uid of (await db.cardNames(deviceId)).keys()) {
        if (!state.rfidCards.includes(uid)) await db.deleteCardName(deviceId, uid);
      }
      const pair = slot(deviceId);
      pair.command = null;
      if (typeof data.cmdId !== 'string') return;
      await db.commandDone(deviceId, data.cmdId, ts);
      const sent = await db.commandSender(deviceId, data.cmdId);
      if (!sent) return;
      const command = { ...sent, ts };
      if (same(command, pair.event)) {
        await db.setWho(pair.event.id, command.sentBy);
        pair.event = null;
      } else pair.command = command;
    },
    async access(deviceId, data, ts) {
      const event = parseAccess(data);
      if (!event) return false;
      if (event.event === 'RFID_GRANTED') {
        await db.addAccess(deviceId, ts, { ...event, who: (await db.cardNames(deviceId)).get(event.detail) ?? null });
        return;
      }
      const pair = slot(deviceId);
      const wanted = cause(event, ts);
      const found = same(wanted, pair.command);
      const id = await db.addAccess(deviceId, ts, { ...event, who: found ? pair.command.sentBy : null });
      if (found) pair.command = null;
      else if (wanted) pair.event = { ...wanted, id };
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

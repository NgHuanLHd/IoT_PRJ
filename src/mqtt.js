import { randomBytes } from 'node:crypto';
import mqtt from 'mqtt';
import { checkAlerts } from './alerts.js';
import { TOPIC_ROOT, parseState, parseTelemetry, parseTopic, topic } from './contract.js';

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
    telemetry(deviceId, data, ts) {
      const telemetry = parseTelemetry(data);
      if (!telemetry) return false;
      db.addTelemetry(deviceId, ts, telemetry);
      for (const alert of checkAlerts(db, deviceId, telemetry, ts)) {
        console.log(`[alert] ${alert.metric}=${alert.value} ${alert.active ? 'VƯỢT NGƯỠNG' : 'đã ổn'}`);
        publish(deviceId, 'alert', alert).catch((e) => console.error('[mqtt]', e.message));
      }
    },
    state(deviceId, data, ts) {
      const state = parseState(data);
      if (!state) return false;
      db.setState(deviceId, ts, state);
      if (typeof data.cmdId === 'string') db.commandDone(deviceId, data.cmdId, ts);
    },
    status(deviceId, data) {
      if (typeof data?.online !== 'boolean') return false;
      db.setOnline(deviceId, data.online);
    },
  };

  client.on('connect', () => {
    console.log(`[mqtt] đã kết nối ${new URL(url).host}`);
    const topics = Object.keys(handlers).map((kind) => `${TOPIC_ROOT}/+/${kind}`);
    client.subscribeAsync(topics, { qos: 1 }).catch((e) => console.error('[mqtt] subscribe:', e.message));
  });
  client.on('close', () => console.warn('[mqtt] mất kết nối, đang thử lại...'));
  client.on('error', (e) => console.error('[mqtt]', e.message || e.code));
  client.on('message', (name, payload) => {
    const target = parseTopic(name);
    if (!target) return;
    try {
      const ok = handlers[target.kind](target.deviceId, JSON.parse(payload.toString()), Date.now());
      if (ok === false) console.warn(`[mqtt] bỏ qua, sai mẫu ở ${name}: ${payload}`);
    } catch (e) {
      console.warn(`[mqtt] bỏ qua ${name}: ${e.message}`);
    }
  });

  return {
    get connected() { return client.connected; },
    sendCommand: ({ deviceId, cmdId, target, value }) =>
      publish(deviceId, 'command', { cmdId, target, value }),
    close: () => client.endAsync(true),
  };
}

// Kiểm thử toàn luồng: mạch giả lập -> broker -> backend -> SQLite -> REST API, và chiều ngược lại.
// Mặc định dùng SQLite trong bộ nhớ. Đặt TEST_DATABASE_URL (một DB trống) để thử với PostgreSQL.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startBroker } from '../scripts/broker.js';
import { startMock } from '../scripts/mock.js';
import { startServer } from '../src/server.js';

const KEY = 'test-key';
let broker, server, mock;

async function api(path, { method = 'GET', body, key = KEY } = {}) {
  const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key && { 'X-API-Key': key }) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    const result = await check();
    if (result) return result;
    await sleep(50);
  }
  assert.fail(`Hết giờ chờ: ${what}`);
}

const quietMock = (deviceId, intervalMs) =>
  startMock({ url: broker.url, deviceId, intervalMs, log: () => {} });

before(async () => {
  broker = await startBroker(0);
  server = await startServer({
    port: 0, databaseUrl: process.env.TEST_DATABASE_URL, dbPath: ':memory:', mqtt: { url: broker.url }, apiKey: KEY, defaultDeviceId: 'esp32-01',
  });
  await until(async () => (await api('/api/health')).body.mqttConnected, 'backend nối broker');
  mock = quietMock('esp32-01', 100);
});

after(async () => {
  await mock?.close();
  await server?.close();
  await broker?.close();
});

test('dữ liệu từ mạch tới /api/latest', async () => {
  const { body } = await until(async () => {
    const r = await api('/api/latest');
    return r.body.online && r.body.telemetry && r.body.state && r;
  }, 'dữ liệu đầu tiên');
  assert.deepEqual(Object.keys(body.telemetry), ['ts', 'temperature', 'humidity', 'gas', 'lux', 'motion']);
  assert.equal(typeof body.telemetry.motion, 'boolean');
  assert.equal(body.state.lamp, false);
});

test('lệnh điều khiển tới mạch và được xác nhận', async () => {
  const sent = await api('/api/commands', { method: 'POST', body: { target: 'lamp', value: true } });
  assert.equal(sent.status, 202);
  await until(async () => (await api(`/api/commands/${sent.body.cmdId}`)).body.status === 'done', 'mạch xác nhận');
  assert.equal((await api('/api/latest')).body.state.lamp, true);
});

test('từ chối lệnh sai mẫu hoặc sai khóa', async () => {
  const post = (body, key) => api('/api/commands', { method: 'POST', body, key }).then((r) => r.status);
  assert.equal(await post({ target: 'tv', value: true }), 400);
  assert.equal(await post({ target: 'lamp', value: 'on' }), 400);
  assert.equal(await post('{hỏng'), 400);
  assert.equal(await post({ target: 'lamp', value: true }, null), 401);
  assert.equal((await api('/api/commands/khong-co')).status, 404);
});

test('cảnh báo chỉ tạo một lần và tắt khi giá trị ổn lại', async () => {
  const dev = quietMock('esp32-02', 1e6);
  const alerts = async () => (await api('/api/alerts?deviceId=esp32-02')).body.alerts;
  const latestGas = async () => (await api('/api/latest?deviceId=esp32-02')).body.telemetry?.gas;
  const gas = async (value) => {
    dev.send('telemetry', { temperature: null, gas: value });
    await until(async () => (await latestGas()) === value, `gas=${value}`);
  };
  await gas(700);
  await gas(710);
  await gas(590); // dưới ngưỡng 600 nhưng chưa lùi đủ 30
  assert.equal((await alerts()).length, 1);
  assert.equal((await alerts())[0].endedAt, null);
  await gas(300);
  assert.equal((await alerts()).length, 1);
  assert.notEqual((await alerts())[0].endedAt, null);
  assert.equal((await api('/api/alerts?deviceId=esp32-02&active=true')).body.alerts.length, 0);
  await dev.close();
});

test('dữ liệu hỏng bị bỏ qua, không làm sập backend', async () => {
  const dev = quietMock('esp32-03', 1e6);
  dev.send('telemetry', 'abc');
  dev.send('telemetry', { temperature: '28' });
  dev.send('state', { lamp: true });
  dev.send('telemetry', { temperature: 28 });
  const { body } = await until(async () => {
    const r = await api('/api/latest?deviceId=esp32-03');
    return r.body.telemetry && r;
  }, 'bản tin hợp lệ');
  assert.equal(body.telemetry.temperature, 28);
  assert.equal((await api('/api/history?deviceId=esp32-03')).body.points.length, 1);
  await dev.close();
});

test('lịch sử được gộp theo khoảng thời gian', async () => {
  await sleep(500);
  const { body } = await api('/api/history?minutes=1&points=60');
  assert.ok(body.points.length >= 1 && body.points.length <= 61);
  assert.ok(body.points.every((p, i) => p.ts % 1000 === 0 && (i === 0 || p.ts > body.points[i - 1].ts)));
  const one = (await api('/api/history?minutes=10080&points=1')).body.points;
  assert.ok(one.length <= 2);
  assert.equal((await api('/api/history?minutes=0')).status, 400);
});

test('đổi ngưỡng', async () => {
  const put = (body) => api('/api/thresholds', { method: 'PUT', body });
  const ok = await put({ temperature: { max: 40 } });
  assert.deepEqual(ok.body.temperature, { min: null, max: 40 });
  assert.equal(ok.body.gas.max, 600);
  assert.equal((await put({ temperature: { min: 50 } })).status, 400);
  assert.equal((await put({ gas: { max: 'cao' } })).status, 400);
});

test('mạch mất điện đột ngột thì chuyển offline nhờ Last Will', async () => {
  const dev = quietMock('esp32-04', 100);
  const online = async () => (await api('/api/latest?deviceId=esp32-04')).body.online;
  await until(online, 'online');
  dev.kill();
  await until(async () => !(await online()), 'offline');
});

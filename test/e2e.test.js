// Kiểm thử toàn luồng: mạch giả lập -> broker -> backend -> SQLite -> REST API, và chiều ngược lại.
// Mặc định dùng SQLite trong bộ nhớ. Đặt TEST_DATABASE_URL (một DB trống) để thử với PostgreSQL.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import mqtt from 'mqtt';
import { startBroker } from '../scripts/broker.js';
import { startMock } from '../scripts/mock.js';
import { parseAccess, parseCommand, parseState, parseTelemetry } from '../src/contract.js';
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
  startMock({ url: broker.url, deviceId, intervalMs, doorMs: 300, simulate: false, log: () => {} });

/** Gửi lệnh và chờ mạch xác nhận. */
async function command(target, value, deviceId = 'esp32-01') {
  const sent = await api(`/api/commands?deviceId=${deviceId}`, { method: 'POST', body: { target, value } });
  assert.equal(sent.status, 202, JSON.stringify(sent.body));
  return until(async () => {
    const { body } = await api(`/api/commands/${sent.body.cmdId}`);
    return body.status === 'done' && body;
  }, `mạch xác nhận ${target}`);
}
const stateOf = async (deviceId = 'esp32-01') => (await api(`/api/latest?deviceId=${deviceId}`)).body.state;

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
  assert.deepEqual(Object.keys(body.telemetry),
    ['ts', 'temperature', 'humidity', 'light', 'rssi', 'uptime_s', 'free_heap']);
  assert.ok(Object.values(body.telemetry).every(Number.isFinite));
  assert.equal(body.state.room1, false);
  assert.equal(body.state.mode, 'home');
});

test('đọc được đúng mẫu JSON của firmware', () => {
  // Chép từ publishSensors(), publishState(), publishAccessEvent() trong firmware/.
  const telemetry = { temperature: null, humidity: null, light: 62, rssi: -54, uptime_s: 363, free_heap: 208640 };
  assert.deepEqual(parseTelemetry(telemetry), telemetry); // DHT22 hỏng vẫn giữ các trường còn lại
  const state = {
    outdoor: false, outdoorAuto: true, room1: true, room2: false, room3: false, door: false,
    mode: 'home', scene: 'none', rfidCards: ['01020304', '11223344'],
  };
  assert.deepEqual(parseState({ ...state, cmdId: '3f0c9a1e' }), state);
  const access = { event: 'RFID_GRANTED', detail: '01020304', door: true, mode: 'home' };
  assert.deepEqual(parseAccess(access), access);
});

test('lệnh điều khiển tới mạch và được xác nhận', async () => {
  assert.equal((await command('room1', true)).value, true);
  assert.equal((await stateOf()).room1, true);
  await command('outdoor', true);
  const state = await stateOf();
  assert.equal(state.outdoor, true);
  assert.equal(state.outdoorAuto, false);
});

test('chế độ và kịch bản', async () => {
  assert.equal((await command('mode', 'manual')).value, 'manual');
  assert.equal((await stateOf()).mode, 'manual');
  await command('room2', true);
  await command('scene', 'leave_home');
  const { ts, ...state } = await stateOf();
  assert.deepEqual(state, {
    outdoor: false, outdoorAuto: false, room1: false, room2: false, room3: false, door: false,
    mode: 'away', scene: 'leave_home',
  });
});

test('mở cửa thì tự đóng và có nhật ký', async () => {
  const dev = quietMock('esp32-05', 1e6);
  await until(() => stateOf('esp32-05'), 'trạng thái đầu tiên');
  await command('door', true, 'esp32-05');
  const logs = await until(async () => {
    const { body } = await api('/api/access?deviceId=esp32-05');
    return body.logs.length === 2 && body.logs;
  }, 'cửa tự đóng');
  assert.deepEqual(logs.map((l) => [l.event, l.door]), [['AUTO_CLOSE', false], ['REMOTE_OPEN', true]]);
  assert.equal((await stateOf('esp32-05')).door, false);
  assert.equal((await api('/api/access?deviceId=esp32-05&limit=1')).body.logs.length, 1);
  await dev.close();
});

test('thẻ RFID: thêm, xóa, báo lỗi sớm và không lộ mã thẻ', async () => {
  const post = (target, value) => api('/api/commands', { method: 'POST', body: { target, value } });
  const cards = async () => (await api('/api/cards')).body.cards.map((c) => c.uid);
  assert.deepEqual(await cards(), ['01020304', '11223344']);
  assert.equal((await command('rfidAdd', ' a1b2c3d4 ')).value, 'A1B2C3D4');
  assert.ok((await cards()).includes('A1B2C3D4'));
  assert.equal((await post('rfidAdd', 'a1b2c3d4')).status, 400);
  assert.equal((await post('rfidRemove', 'FFFFFFFF')).status, 400);
  await command('rfidRemove', 'A1B2C3D4');
  assert.deepEqual(await cards(), ['01020304', '11223344']);
  for (let i = 0; i < 8; i++) await command('rfidAdd', `AA0${i}`);
  assert.match((await post('rfidAdd', 'BB00')).body.error, /10 thẻ/);

  assert.equal((await api('/api/cards', { key: null })).status, 401);
  assert.equal((await api('/api/access', { key: null })).status, 401);
  assert.ok(!JSON.stringify((await api('/api/latest', { key: null })).body).includes('01020304'));
});

test('nhật ký ghi tên người và tên thẻ; thành viên không thấy mã thẻ', async (t) => {
  const dev = quietMock('esp32-06', 1e6);
  t.after(() => dev.close());
  const on = (path) => `${path}?deviceId=esp32-06`;
  await until(() => stateOf('esp32-06'), 'trạng thái đầu tiên');
  const send = (path, body, auth) => fetch(`http://127.0.0.1:${server.port}/api${path}`, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : { 'X-API-Key': KEY }) },
  }).then((r) => r.json());
  const { code } = await send('/members/invites', { name: 'Lan' });
  const { token } = await send('/auth/accept', { code, username: 'lan-nhat-ky', password: 'mat-khau-dai' });
  const logs = async () => (await api(on('/api/access'))).body.logs;
  const seenBy = (name, who) => until(async () => (await logs()).find((l) => l.event === name)?.who === who, `${name}: ${who}`);

  await send(on('/commands'), { target: 'door', value: true }, token);
  await seenBy('REMOTE_OPEN', 'Lan');
  await command('scene', 'welcome_home', 'esp32-06');
  await seenBy('SCENE_OPEN', 'Người lắp đặt');
  dev.send('access', { event: 'LOCAL_OPEN', detail: 'BUTTON', door: true, mode: 'home' });
  await seenBy('LOCAL_OPEN', null);

  const rename = (uid, name) => api(on(`/api/cards/${uid}`), { method: 'PUT', body: { name } });
  const nameOf = async (uid) => (await api(on('/api/cards'))).body.cards.find((c) => c.uid === uid)?.name;
  assert.equal((await rename('01020304', ' Thẻ của  bố ')).body.name, 'Thẻ của bố');
  assert.equal((await rename('FFFFFFFF', 'x')).status, 404);
  assert.equal((await rename('01020304', '')).status, 400);
  assert.equal(await nameOf('01020304'), 'Thẻ của bố');
  assert.equal(await nameOf('11223344'), null);
  dev.send('access', { event: 'RFID_GRANTED', detail: '01020304', door: true, mode: 'home' });
  await seenBy('RFID_GRANTED', 'Thẻ của bố');

  await command('rfidRemove', '01020304', 'esp32-06');
  await seenBy('RFID_CARD_REMOVED', 'Người lắp đặt');
  await command('rfidAdd', '01020304', 'esp32-06');
  assert.equal(await nameOf('01020304'), null); // thêm lại thì không còn tên cũ
  await seenBy('RFID_GRANTED', 'Thẻ của bố'); // nhật ký cũ giữ nguyên

  const seen = await fetch(`http://127.0.0.1:${server.port}${on('/api/access')}`, { headers: { Authorization: `Bearer ${token}` } });
  assert.ok(!(await seen.text()).includes('01020304'));
});

test('hai người mở cửa sát nhau thì ghi đúng từng người; không rõ ai thì không đoán', async (t) => {
  const press = await Promise.all(['Anh', 'Em'].map(async (name) => {
    const post = (path, body, headers) => fetch(`http://127.0.0.1:${server.port}/api${path}`, {
      method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } }).then((r) => r.json());
    const { code } = await post('/members/invites', { name }, { 'X-API-Key': KEY });
    const { token } = await post('/auth/accept', { code, username: name.toLowerCase(), password: 'mat-khau-dai' });
    return () => post('/commands?deviceId=esp32-08', { target: 'door', value: true }, { Authorization: `Bearer ${token}` });
  }));
  // Mạch chậm: nhận đủ hai lệnh rồi mới trả lời lần lượt, như firmware.
  const board = await mqtt.connectAsync(broker.url);
  t.after(() => board.endAsync(true));
  const got = [];
  board.on('message', (_, payload) => got.push(JSON.parse(payload).cmdId));
  await board.subscribeAsync('smarthome/esp32-08/command');
  await press[0]();
  await press[1]();
  await until(() => got.length === 2, 'hai lệnh tới mạch');
  const state = {
    outdoor: false, outdoorAuto: false, room1: false, room2: false, room3: false, door: true,
    mode: 'home', scene: 'none', rfidCards: [],
  };
  const send = (kind, data) => board.publishAsync(`smarthome/esp32-08/${kind}`, JSON.stringify(data));
  const opened = { event: 'REMOTE_OPEN', detail: 'MQTT', door: true, mode: 'home' };
  await send('state', { ...state, cmdId: got[0] });
  await send('access', opened);
  await send('access', opened); // lần hai: sự kiện tới trước state
  await send('state', { ...state, cmdId: got[1] });
  await send('access', opened); // lặp lại, hoặc ai đó gửi thẳng qua MQTT
  await send('state', state);
  await send('access', opened);
  const logs = await until(async () => {
    const all = (await api('/api/access?deviceId=esp32-08')).body.logs;
    return all.length === 4 && all[2].who && all;
  }, 'đủ 4 sự kiện');
  assert.deepEqual(logs.map((l) => l.who).reverse(), ['Anh', 'Em', null, null]);
});

test('từ chối lệnh sai mẫu hoặc sai khóa', async () => {
  const post = (body, key) => api('/api/commands', { method: 'POST', body, key }).then((r) => r.status);
  assert.equal(await post({ target: 'tv', value: true }), 400);
  assert.equal(await post({ target: 'room1', value: 'on' }), 400);
  assert.equal(await post({ target: 'mode', value: 'party' }), 400);
  assert.equal(await post({ target: 'scene', value: true }), 400);
  assert.equal(await post(undefined), 400);
  for (const uid of ['ABC', 'XYZ1', 'AB', 'A'.repeat(22), 1234]) assert.ok(parseCommand({ target: 'rfidAdd', value: uid }).error);
  assert.equal(await post('{hỏng'), 400);
  assert.equal(await post({ target: 'room1', value: true }, null), 401);
  assert.equal((await api('/api/commands/khong-co')).status, 404);
});

test('cảnh báo chỉ tạo một lần và tắt khi giá trị ổn lại', async () => {
  const dev = quietMock('esp32-02', 1e6);
  const alerts = async () => (await api('/api/alerts?deviceId=esp32-02')).body.alerts;
  const latest = async () => (await api('/api/latest?deviceId=esp32-02')).body.telemetry?.temperature;
  const temperature = async (value) => {
    dev.send('telemetry', { temperature: value, humidity: null });
    await until(async () => (await latest()) === value, `temperature=${value}`);
  };
  await temperature(36);
  await temperature(37);
  await temperature(34.8); // dưới ngưỡng 35 nhưng chưa lùi đủ 0.5
  assert.equal((await alerts()).length, 1);
  assert.equal((await alerts())[0].endedAt, null);
  await temperature(30);
  assert.equal((await alerts()).length, 1);
  assert.notEqual((await alerts())[0].endedAt, null);
  assert.equal((await api('/api/alerts?deviceId=esp32-02&active=true')).body.alerts.length, 0);
  await dev.close();
});

test('dữ liệu hỏng bị bỏ qua, không làm sập backend', async () => {
  const dev = quietMock('esp32-03', 1e6);
  dev.send('telemetry', 'abc');
  dev.send('telemetry', { temperature: '28' });
  dev.send('state', { room1: true });
  dev.send('state', { lamp: true, fan: false, door: false, buzzer: false }); // mẫu v1
  dev.send('access', { detail: 'x' });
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
  assert.equal(ok.body.humidity.max, 85);
  assert.deepEqual(Object.keys(ok.body).sort(), ['humidity', 'light', 'temperature']);
  assert.equal((await put({ temperature: { min: 50 } })).status, 400);
  assert.equal((await put({ light: { max: 'cao' } })).status, 400);
});

test('mạch mất điện đột ngột thì chuyển offline nhờ Last Will', async () => {
  const dev = quietMock('esp32-04', 100);
  const online = async () => (await api('/api/latest?deviceId=esp32-04')).body.online;
  await until(online, 'online');
  dev.kill();
  await until(async () => !(await online()), 'offline');
});

test('database v2 chưa có cột tên người thì được bổ sung, dữ liệu còn nguyên', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'smarthome-'));
  const dbPath = join(dir, 'v2.db');
  const old = new DatabaseSync(dbPath);
  old.exec(`CREATE TABLE commands (cmd_id TEXT PRIMARY KEY, device_id TEXT NOT NULL, target TEXT NOT NULL,
      value TEXT NOT NULL, ts BIGINT NOT NULL, done_at BIGINT);
    CREATE TABLE access_logs (id INTEGER PRIMARY KEY, device_id TEXT NOT NULL, ts BIGINT NOT NULL,
      event TEXT NOT NULL, detail TEXT, door INTEGER, mode TEXT);
    INSERT INTO access_logs (device_id, ts, event, door) VALUES ('esp32-01', 1, 'LOCAL_OPEN', 1);`);
  old.close();
  for (let run = 0; run < 2; run++) { // lần hai: cột đã có sẵn
    const s = await startServer({ port: 0, dbPath, mqtt: { url: broker.url }, apiKey: KEY, defaultDeviceId: 'esp32-01' });
    const res = await fetch(`http://127.0.0.1:${s.port}/api/access`, { headers: { 'X-API-Key': KEY } });
    assert.deepEqual((await res.json()).logs,
      [{ id: 1, ts: 1, event: 'LOCAL_OPEN', detail: null, door: true, mode: null, who: null }]);
    await s.close();
  }
  rmSync(dir, { recursive: true });
});

test('database kiểu cũ (v1) thì báo lỗi rõ và không đụng vào dữ liệu', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'smarthome-'));
  const dbPath = join(dir, 'v1.db');
  const v1 = new DatabaseSync(dbPath);
  v1.exec('CREATE TABLE telemetry (id INTEGER PRIMARY KEY, device_id TEXT, ts BIGINT, temperature REAL, gas REAL)');
  v1.exec("INSERT INTO telemetry (device_id, ts, gas) VALUES ('esp32-01', 1, 300)");
  await assert.rejects(startServer({ port: 0, dbPath, mqtt: { url: broker.url } }), /kiểu cũ/);
  assert.equal(v1.prepare('SELECT COUNT(*) AS n FROM telemetry').get().n, 1);
  v1.close();
  rmSync(dir, { recursive: true });
});

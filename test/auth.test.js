// Kiểm thử đăng nhập và thành viên. Không cần mạch; broker chỉ để server khởi động được.
// TEST_DATABASE_URL phải trỏ tới một DB trống dùng rồi bỏ, tuyệt đối không dùng DB thật.
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import { startBroker } from '../scripts/broker.js';
import { startServer } from '../src/server.js';

const KEY = 'test-key';
const PASSWORD = 'mat-khau-dai';
let broker, server, owner;

/** auth: mã phiên. key: gửi X-API-Key. */
async function api(path, { method = 'GET', body, auth, key, ip } = {}) {
  const res = await fetch(`http://127.0.0.1:${server.port}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(auth && { Authorization: `Bearer ${auth}` }),
      ...(key && { 'X-API-Key': key }),
      ...(ip && { 'CF-Connecting-IP': ip }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const post = (path, body, options) => api(path, { method: 'POST', body, ...options });
const login = (username, password, ip) => post('/auth/login', { username, password }, { ip });
const invite = async (name) => (await post('/members/invites', { name }, { auth: owner })).body.code;
async function addMember(username) {
  const { status, body } = await post('/auth/accept', { code: await invite(username), username, password: PASSWORD });
  assert.equal(status, 201, JSON.stringify(body));
  return { ...body.user, token: body.token };
}

before(async () => {
  broker = await startBroker(0);
  server = await startServer({
    port: 0, databaseUrl: process.env.TEST_DATABASE_URL, dbPath: ':memory:', mqtt: { url: broker.url },
    apiKey: KEY, trustProxy: true, defaultDeviceId: 'esp32-01',
  });
});
after(async () => { await server?.close(); await broker?.close(); });

test('chỉ người có API key mới tạo được chủ nhà, và chỉ một lần', async () => {
  const body = { username: ' Chu.Nha ', name: 'Huấn', password: PASSWORD };
  assert.equal((await api('/auth/status')).body.hasOwner, false);
  assert.equal((await post('/auth/setup', body)).status, 401);
  assert.equal((await post('/auth/setup', body, { key: 'sai' })).status, 401);
  assert.equal((await post('/auth/setup', { ...body, password: 'ngan' }, { key: KEY })).status, 400);
  assert.equal((await post('/auth/setup', { ...body, username: 'có dấu' }, { key: KEY })).status, 400);
  assert.equal((await post('/auth/recover', { password: PASSWORD }, { key: KEY })).status, 404);
  // Hai người bấm cùng lúc thì cũng chỉ một người thành chủ nhà.
  const results = await Promise.all([
    post('/auth/setup', body, { key: KEY }), post('/auth/setup', { ...body, username: 'khac' }, { key: KEY })]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const created = results.find((r) => r.status === 201).body;
  owner = created.token;
  assert.equal(created.user.role, 'owner');
  assert.equal((await api('/auth/status')).body.hasOwner, true);
  assert.equal((await post('/auth/setup', { ...body, username: 'nua' }, { key: KEY })).status, 409);
});

test('chưa đăng nhập thì không xem được gì, trừ /api/health', async () => {
  for (const path of ['/latest', '/history', '/alerts', '/thresholds', '/commands/x', '/cards', '/access', '/members']) {
    assert.equal((await api(path)).status, 401, path);
    assert.equal((await api(path, { auth: 'ma-gia' })).status, 401, path);
    assert.notEqual((await api(path, { auth: owner })).status, 401, path);
  }
  assert.equal((await api('/latest', { key: 'sai', auth: owner })).status, 401);
  assert.equal((await api('/latest', { key: KEY })).status, 200);
  assert.equal((await api('/health')).status, 200);
});

test('mời thành viên: link dùng một lần, đúng quyền, xóa là mất quyền ngay', async () => {
  const code = await invite('  Lan   Anh ');
  assert.equal((await post('/auth/invite', { code })).body.name, 'Lan Anh');
  assert.equal((await post('/auth/invite', { code: 'sai' })).status, 404);
  assert.equal((await post('/auth/invite', { code: { $ne: 1 } })).status, 404);
  assert.equal((await post('/auth/accept', { code, username: 'lan', password: 'ngan' })).status, 400);

  const join = (username) => post('/auth/accept', { code, username, password: PASSWORD, role: 'owner' });
  const results = await Promise.all([join('lan'), join('lan2')]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 404]);
  const { token, user } = results.find((r) => r.status === 201).body;
  assert.equal(user.role, 'member');
  assert.equal((await join('lan3')).status, 404);
  const { members } = (await api('/members', { auth: owner })).body;
  assert.equal(members.length, 2); // người thua cuộc không để lại tài khoản thừa
  assert.ok(!JSON.stringify(members).includes('assword'));

  const as = (path, method = 'GET', body = undefined) => api(path, { method, body, auth: token }).then((r) => r.status);
  assert.equal(await as('/latest'), 200);
  assert.equal(await as('/thresholds'), 200);
  assert.equal(await as('/thresholds', 'PUT', { light: { max: 90 } }), 403);
  assert.equal(await as('/cards'), 403);
  assert.equal(await as('/cards/01020304', 'PUT', { name: 'x' }), 403);
  assert.equal(await as('/access'), 200);
  assert.equal(await as('/commands', 'POST', { target: 'rfidAdd', value: 'AABBCCDD' }), 403);
  assert.equal(await as('/commands', 'POST', { target: 'room1', value: true }), 202);
  assert.equal(await as('/members'), 403);
  assert.equal(await as('/members/invites', 'POST', { name: 'x' }), 403);
  assert.equal(await as(`/members/${user.id}`, 'DELETE'), 403);

  assert.equal((await api(`/members/${user.id}`, { method: 'DELETE', auth: owner })).status, 200);
  assert.equal(await as('/latest'), 401);
  assert.equal((await login(user.username, PASSWORD)).status, 401);
});

test('trùng tên đăng nhập thì link mời vẫn dùng lại được', async () => {
  await addMember('minh');
  const code = await invite('Minh hai');
  const accept = (username) => post('/auth/accept', { code, username, password: PASSWORD });
  assert.equal((await accept('MINH')).status, 409);
  assert.equal((await accept('minh2')).status, 201);
});

test('thu hồi link mời; không xóa được chủ nhà', async () => {
  const code = await invite('Khách');
  const { invites, members } = (await api('/members', { auth: owner })).body;
  assert.deepEqual(invites.map((i) => [i.name, i.reset]), [['Khách', false]]);
  assert.ok(!JSON.stringify(invites).includes(code));
  const del = (path) => api(path, { method: 'DELETE', auth: owner }).then((r) => r.status);
  assert.equal(await del(`/members/invites/${invites[0].id}`), 200);
  assert.equal((await post('/auth/invite', { code })).status, 404);
  assert.equal(await del(`/members/${members.find((m) => m.role === 'owner').id}`), 404);
  assert.equal(await del('/members/abc'), 404);
});

test('đặt lại mật khẩu cho thành viên bằng link', async () => {
  const hoa = await addMember('hoa');
  const reset = () => post(`/members/${hoa.id}/reset`, undefined, { auth: owner });
  const old = (await reset()).body.code;
  const { code } = (await reset()).body;
  assert.equal((await post('/auth/invite', { code: old })).status, 404); // link mới thay link cũ
  assert.equal((await post('/auth/invite', { code })).body.username, 'hoa');
  const done = await post('/auth/accept', { code, password: 'mat-khau-moi' });
  assert.equal(done.status, 200);
  assert.equal(done.body.user.id, hoa.id);
  assert.equal((await api('/latest', { auth: hoa.token })).status, 401); // phiên cũ bị thoát
  assert.equal((await login('hoa', PASSWORD)).status, 401);
  assert.equal((await login('hoa', 'mat-khau-moi')).status, 200);
});

test('đổi mật khẩu, đăng xuất và lấy lại quyền chủ nhà', async () => {
  const a = await addMember('nam');
  const b = (await login('nam', PASSWORD)).body.token;
  const change = (body) => api('/auth/password', { method: 'PUT', body, auth: a.token }).then((r) => r.status);
  assert.equal(await change({ current: 'sai', password: 'mat-khau-moi' }), 400);
  assert.equal(await change({ current: PASSWORD, password: 'mat-khau-moi' }), 200);
  assert.equal((await api('/latest', { auth: a.token })).status, 200); // máy đang dùng vẫn đăng nhập
  assert.equal((await api('/latest', { auth: b })).status, 401);
  assert.equal((await post('/auth/logout', undefined, { auth: a.token })).status, 200);
  assert.equal((await api('/latest', { auth: a.token })).status, 401);

  assert.equal((await post('/auth/recover', { password: 'mat-khau-moi' })).status, 401);
  const recovered = await post('/auth/recover', { password: 'mat-khau-moi' }, { key: KEY });
  assert.equal(recovered.status, 200);
  assert.equal((await api('/latest', { auth: owner })).status, 401);
  owner = recovered.body.token;
  assert.equal((await api('/members', { auth: owner })).status, 200);
});

test('dò mật khẩu bị chặn, người khác vẫn đăng nhập được', async () => {
  await addMember('tu');
  const parallel = await Promise.all(Array.from({ length: 8 }, () => login('tu', 'sai-mat-khau', '1.1.1.1')));
  assert.equal(parallel.filter((r) => r.status === 401).length, 3); // mỗi địa chỉ chỉ được 3 lần cùng lúc
  assert.equal(parallel.filter((r) => r.status === 503).length, 5);
  for (const status of [401, 401, 429]) assert.equal((await login('tu', 'sai-mat-khau', '1.1.1.1')).status, status);
  assert.equal((await login('tu', PASSWORD, '1.1.1.1')).status, 429);
  assert.equal((await login('tu', PASSWORD, '2.2.2.2')).status, 200);
  for (let i = 0; i < 7; i++) assert.equal((await login('tu', PASSWORD, '3.3.3.3')).status, 200); // đúng thì không bị tính lượt
  assert.equal((await login({ a: 1 }, PASSWORD)).status, 400);
});

test('máy chủ bận thì không tính là gõ sai', async () => {
  await addMember('binh');
  for (let round = 0; round < 2; round++) {
    const flood = Array.from({ length: 24 }, (_, i) => login(`bia${i}`, 'x', `9.9.${round}.${i}`));
    const mine = await Promise.all([1, 2, 3].map(() => login('binh', PASSWORD, '4.4.4.4')));
    assert.ok(mine.every((r) => [200, 503].includes(r.status)), JSON.stringify(mine));
    await Promise.all(flood);
  }
  assert.equal((await login('binh', PASSWORD, '4.4.4.4')).status, 200);
});

test('mật khẩu cũ không tạo được phiên trong lúc đang đặt lại mật khẩu', async () => {
  const ha = await addMember('ha');
  const { code } = (await post(`/members/${ha.id}/reset`, undefined, { auth: owner })).body;
  const [, ...logins] = await Promise.all([
    post('/auth/accept', { code, password: 'mat-khau-moi' }),
    ...['5.5.5.1', '5.5.5.2', '5.5.5.3'].map((ip) => login('ha', PASSWORD, ip)),
  ]);
  for (const { body } of logins) {
    if (body.token) assert.equal((await api('/latest', { auth: body.token })).status, 401);
  }
});

test('link mời hết hạn sau 24 giờ; phiên hết hạn sau 30 ngày nếu không dùng', async (t) => {
  const HOUR = 3_600_000;
  const start = Date.now();
  mock.timers.enable({ apis: ['Date'], now: start });
  t.after(() => mock.timers.reset());
  const code = await invite('Muộn');
  const { token } = await addMember('dung');
  const at = async (hours, request) => { mock.timers.setTime(start + hours * HOUR); return (await request()).status; };
  const see = () => api('/latest', { auth: token });
  assert.equal(await at(23, () => post('/auth/invite', { code })), 200);
  assert.equal(await at(25, () => post('/auth/invite', { code })), 404);
  assert.equal(await at(25, () => post('/auth/accept', { code, username: 'muon', password: PASSWORD })), 404);
  assert.equal(await at(29 * 24, see), 200); // còn dùng nên được gia hạn thêm 30 ngày
  assert.equal(await at(58 * 24, see), 200);
  assert.equal(await at(89 * 24, see), 401);
});

test('không chạy sau Cloudflare thì không tin header địa chỉ do người gọi tự ghi', async () => {
  const other = await startServer({ port: 0, dbPath: ':memory:', mqtt: { url: broker.url }, apiKey: KEY });
  const guess = (i) => fetch(`http://127.0.0.1:${other.port}/api/latest`, {
    headers: { 'X-API-Key': 'sai', 'CF-Connecting-IP': `7.7.7.${i}` },
  }).then((r) => r.status);
  for (let i = 0; i < 10; i++) assert.equal(await guess(i), 401);
  assert.equal(await guess(11), 429); // dò API key cũng bị chặn
  await other.close();
});

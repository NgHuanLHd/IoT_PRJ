import { randomBytes } from 'node:crypto';
import cors from 'cors';
import express from 'express';
import { assertOwner, createAuth, readName } from './auth.js';
import { MAX_CARDS, NUMERIC_SENSORS, parseCommand } from './contract.js';
import { HttpError } from './errors.js';

const STALE_MS = 15_000;

function intParam(query, name, fallback, max) {
  if (query[name] === undefined) return fallback;
  const n = Number(query[name]);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new HttpError(400, `${name} phải là số nguyên từ 1 đến ${max}`);
  }
  return n;
}

export function createApi({ db, mqtt, apiKey, trustProxy, defaultDeviceId }) {
  const auth = createAuth({ db, apiKey, trustProxy });
  const { requireOwner } = auth;
  const app = express();
  app.disable('x-powered-by');
  // Header Authorization làm trình duyệt hỏi trước (preflight); cho nhớ 2 giờ để không gấp đôi số lần gọi.
  app.use(cors({ maxAge: 7200 }));
  app.use(express.json());
  app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const deviceOf = (req) => {
    const id = req.query.deviceId ?? defaultDeviceId;
    if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) throw new HttpError(400, 'deviceId không hợp lệ');
    return id;
  };

  // Mạch không trả lời khi thêm/xóa thẻ thất bại, nên báo lỗi sớm thay vì để người dùng chờ timeout.
  async function checkCard(deviceId, target, uid) {
    if (target !== 'rfidAdd' && target !== 'rfidRemove') return;
    const cards = (await db.device(deviceId)).state?.rfidCards;
    if (!cards) return; // chưa từng nhận trạng thái, để mạch tự quyết định
    const exists = cards.includes(uid);
    if (target === 'rfidRemove' && !exists) throw new HttpError(400, 'Thẻ này không có trong danh sách');
    if (target === 'rfidAdd' && exists) throw new HttpError(400, 'Thẻ này đã có trong danh sách');
    if (target === 'rfidAdd' && cards.length >= MAX_CARDS) throw new HttpError(400, `Đã đủ ${MAX_CARDS} thẻ`);
  }

  app.get('/api/health', (req, res) => res.json({ ok: true, mqttConnected: mqtt.connected }));

  app.use('/api/auth', auth.open);
  app.use(auth.requireLogin); // mọi API phía dưới đều phải đăng nhập
  app.use('/api/auth', auth.account);
  app.use('/api/members', auth.members);

  app.get('/api/latest', async (req, res) => {
    const deviceId = deviceOf(req);
    const telemetry = await db.latest(deviceId);
    const { online, state } = await db.device(deviceId);
    if (state) delete state.rfidCards; // thành viên cũng gọi được API này, mã thẻ chỉ chủ nhà mới xem được
    const fresh = telemetry !== null && Date.now() - telemetry.ts <= STALE_MS;
    res.json({ deviceId, online: online && fresh, telemetry, state });
  });

  app.get('/api/history', async (req, res) => {
    const deviceId = deviceOf(req);
    const span = intParam(req.query, 'minutes', 60, 10080) * 60_000;
    const bucket = Math.ceil(span / intParam(req.query, 'points', 120, 1000));
    res.json({ deviceId, points: await db.history(deviceId, Date.now() - span, bucket) });
  });

  app.post('/api/commands', async (req, res) => {
    const { target, value, error } = parseCommand(req.body);
    if (error) throw new HttpError(400, error);
    if (target === 'rfidAdd' || target === 'rfidRemove') assertOwner(req.user);
    const deviceId = deviceOf(req);
    await checkCard(deviceId, target, value);
    const command = { cmdId: randomBytes(4).toString('hex'), deviceId, target, value, ts: Date.now(), sentBy: req.user.name };
    if (!mqtt.connected) throw new HttpError(503, 'Backend chưa kết nối được MQTT broker');
    if (target === 'rfidAdd') await db.deleteCardName(deviceId, value); // thẻ thêm lại không mang tên của chủ cũ
    await db.addCommand(command); // lưu trước khi gửi, vì mạch có thể trả lời rất nhanh
    await mqtt.sendCommand(command);
    res.status(202).json(await db.command(command.cmdId));
  });

  app.get('/api/commands/:cmdId', async (req, res) => {
    const command = await db.command(req.params.cmdId);
    if (!command) throw new HttpError(404, 'Không tìm thấy lệnh');
    res.json(command);
  });

  app.get('/api/cards', requireOwner, async (req, res) => {
    const deviceId = deviceOf(req);
    const { state } = await db.device(deviceId);
    const names = await db.cardNames(deviceId);
    const cards = (state?.rfidCards ?? []).map((uid) => ({ uid, name: names.get(uid) ?? null }));
    res.json({ deviceId, max: MAX_CARDS, cards });
  });

  app.put('/api/cards/:uid', requireOwner, async (req, res) => {
    const deviceId = deviceOf(req);
    const { uid } = req.params;
    const name = readName(req.body?.name, 'Tên thẻ');
    if (!(await db.device(deviceId)).state?.rfidCards.includes(uid)) throw new HttpError(404, 'Không có thẻ này');
    await db.setCardName(deviceId, uid, name);
    res.json({ uid, name });
  });

  app.get('/api/access', async (req, res) => {
    const limit = intParam(req.query, 'limit', 50, 500);
    const logs = await db.access(deviceOf(req), limit);
    // Biết mã thẻ là chép được thẻ, nên chỉ chủ nhà mới thấy.
    const hide = req.user.role !== 'owner';
    res.json({ logs: logs.map((l) => (hide && l.event.startsWith('RFID') ? { ...l, detail: null } : l)) });
  });

  app.get('/api/alerts', async (req, res) => {
    const limit = intParam(req.query, 'limit', 50, 500);
    res.json({ alerts: await db.alerts(deviceOf(req), req.query.active === 'true', limit) });
  });

  app.get('/api/thresholds', async (req, res) => res.json(await db.thresholds()));

  app.put('/api/thresholds', requireOwner, async (req, res) => {
    const current = await db.thresholds();
    const updates = Object.entries(req.body ?? {}).map(([metric, change]) => {
      if (!NUMERIC_SENSORS.includes(metric)) throw new HttpError(400, `Không có cảm biến "${metric}"`);
      if (change === null || typeof change !== 'object') throw new HttpError(400, `${metric} phải có dạng {min, max}`);
      const next = { ...current[metric] };
      for (const [k, v] of Object.entries(change)) {
        if (k !== 'min' && k !== 'max') throw new HttpError(400, `${metric}.${k} không hợp lệ`);
        if (v !== null && !Number.isFinite(v)) throw new HttpError(400, `${metric}.${k} phải là số hoặc null`);
        next[k] = v;
      }
      if (next.min !== null && next.max !== null && next.min >= next.max) {
        throw new HttpError(400, `${metric}: min phải nhỏ hơn max`);
      }
      return [metric, next];
    });
    for (const [metric, next] of updates) await db.setThreshold(metric, next);
    res.json(await db.thresholds());
  });

  app.use(() => { throw new HttpError(404, 'Không có API này'); });
  app.use((err, req, res, next) => {
    const status = err.status ?? 500;
    if (status === 500) console.error(err);
    const message = err.type === 'entity.parse.failed' ? 'JSON không hợp lệ'
      : status === 500 ? 'Lỗi server' : err.message;
    res.status(status).json({ error: message });
  });
  return app;
}

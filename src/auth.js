// Đăng nhập và thành viên. Chủ nhà (owner) được làm mọi thứ; thành viên (member) chỉ xem và điều khiển.
// Mật khẩu, mã phiên và mã mời đều chỉ lưu bản băm, nên lộ database cũng không đăng nhập được ngay.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { HttpError } from './errors.js';

const DAY_MS = 86_400_000;
const SESSION_MS = 30 * DAY_MS;
const INVITE_MS = DAY_MS;
const LIMIT_MS = 15 * 60_000;
const MAX_HASH_QUEUE = 20;
const MAX_LOGINS_PER_IP = 3; // số lần đăng nhập xử lý cùng lúc, để một máy không chiếm hết hàng đợi băm
const SCRYPT = { N: 2 ** 14, r: 8, p: 5 }; // mức OWASP khuyên dùng, chỉ tốn 16 MB RAM

const sha256 = (text) => createHash('sha256').update(text).digest();
const digest = (text) => sha256(text).toString('hex');
const newSecret = () => randomBytes(32).toString('base64url');

// Băm lần lượt từng cái: gói miễn phí của Render rất ít CPU, băm dồn dập sẽ làm nghẽn cả việc nhận dữ liệu.
let hashQueue = Promise.resolve();
let hashWaiting = 0;
function derive(password, salt) {
  if (hashWaiting >= MAX_HASH_QUEUE) throw new HttpError(503, 'Máy chủ đang bận, thử lại sau ít phút');
  hashWaiting += 1;
  const result = hashQueue.then(() => new Promise((resolve, reject) => {
    scrypt(password.normalize('NFC'), salt, 32, SCRYPT, (error, key) => (error ? reject(error) : resolve(key)));
  })).finally(() => { hashWaiting -= 1; });
  hashQueue = result.catch(() => {});
  return result;
}
async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`;
}
// Tài khoản không tồn tại vẫn băm thử với giá trị này, để thời gian trả lời không cho biết tên nào có thật.
const NO_USER = `${'0'.repeat(32)}:${'0'.repeat(64)}`;
async function checkPassword(password, stored) {
  const [salt, key] = (stored ?? NO_USER).split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(await derive(password, salt), key) && stored !== undefined;
}

/** Đếm số lần thử trong LIMIT_MS. Trừ lượt ngay từ đầu để gửi song song nhiều yêu cầu cũng không lách được. */
function createLimiter() {
  const hits = new Map();
  return {
    take(rules) {
      const now = Date.now();
      for (const [key, hit] of hits) if (hit.until <= now) hits.delete(key);
      const blocked = rules.filter(([key, max]) => hits.get(key)?.count >= max).map(([key]) => hits.get(key).until);
      if (blocked.length) {
        const minutes = Math.ceil((Math.max(...blocked) - now) / 60_000);
        throw new HttpError(429, `Sai quá nhiều lần. Thử lại sau ${minutes} phút`);
      }
      for (const [key] of rules) {
        const hit = hits.get(key) ?? { count: 0, until: now + LIMIT_MS };
        hit.count += 1;
        hits.set(key, hit);
      }
    },
    giveBack(rules) {
      for (const [key] of rules) if (hits.has(key)) hits.get(key).count -= 1;
    },
  };
}

const text = (value) => (typeof value === 'string' ? value.trim() : '');
function readUsername(value) {
  const username = text(value).toLowerCase();
  if (!/^[a-z0-9._-]{2,30}$/.test(username)) {
    throw new HttpError(400, 'Tên đăng nhập gồm 2–30 ký tự: chữ không dấu, số, dấu . _ -');
  }
  return username;
}
export function readName(value, label = 'Tên hiển thị') {
  const name = text(value).normalize('NFC').replace(/\s+/g, ' ');
  if (!/[\p{L}\p{N}]/u.test(name) || /\p{Cc}/u.test(name) || name.length > 40) throw new HttpError(400, `${label} phải có từ 1 đến 40 ký tự, gồm chữ hoặc số`);
  return name;
}
function readPassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) {
    throw new HttpError(400, 'Mật khẩu phải có từ 8 đến 128 ký tự');
  }
  return value;
}
export function assertOwner(user) {
  if (user.role !== 'owner') throw new HttpError(403, 'Chỉ chủ nhà mới làm được việc này');
}
const badInvite = () => new HttpError(404, 'Link mời không đúng, đã dùng rồi hoặc đã hết hạn. Hãy xin chủ nhà link mới');
const readId = (value) => {
  if (!/^\d{1,15}$/.test(value)) throw new HttpError(404, 'Không tìm thấy');
  return Number(value);
};

/** trustProxy: chỉ bật khi chạy trên Render, nơi Cloudflare luôn tự ghi đè header CF-Connecting-IP. */
export function createAuth({ db, apiKey, trustProxy = false }) {
  if (!apiKey) throw new Error('Thiếu API_KEY');
  const limiter = createLimiter();
  const keyHash = sha256(apiKey);
  const clientIp = (req) => (trustProxy && req.get('CF-Connecting-IP')) || req.socket.remoteAddress;
  /** Chỉ tính lượt khi sai thật; lỗi khác (máy chủ bận, mất database) thì trả lượt lại. */
  async function limited(rules, check, wrong) {
    limiter.take(rules);
    let ok = true;
    try { ok = await check(); } finally { if (ok) limiter.giveBack(rules); }
    if (!ok) throw wrong;
  }
  const checkKey = (req, message) => limited(
    [[`key ${clientIp(req)}`, 10]],
    () => timingSafeEqual(sha256(req.get('X-API-Key') ?? ''), keyHash),
    new HttpError(401, message));

  async function identify(req) {
    if (req.get('X-API-Key') !== undefined) {
      await checkKey(req, 'Sai X-API-Key');
      return { id: null, name: 'Người lắp đặt', role: 'owner' };
    }
    const token = /^Bearer (\S+)$/.exec(req.get('Authorization') ?? '')?.[1];
    if (!token) throw new HttpError(401, 'Chưa đăng nhập');
    const now = Date.now();
    const session = await db.session(digest(token), now);
    if (!session) throw new HttpError(401, 'Phiên đăng nhập đã hết hạn hoặc đã bị thu hồi');
    const { expiresAt, ...user } = session;
    // Còn dùng thì còn gia hạn, nhưng chỉ ghi database tối đa mỗi ngày một lần.
    if (expiresAt < now + SESSION_MS - DAY_MS) await db.extendSession(digest(token), now + SESSION_MS);
    return { ...user, tokenHash: digest(token) };
  }
  const requireLogin = async (req, res, next) => { req.user = await identify(req); next(); };
  const requireOwner = (req, res, next) => { assertOwner(req.user); next(); };
  const requireKey = async (req, res, next) => {
    await checkKey(req, 'Thiếu hoặc sai mã cài đặt (API key)');
    next();
  };

  async function startSession(res, { id, username, name, role }, passwordHash, status = 200) {
    const token = newSecret();
    const now = Date.now();
    await db.addSession(digest(token), id, passwordHash, now, now + SESSION_MS);
    res.status(status).json({ token, user: { id, username, name, role } });
  }

  async function createInvite(res, { name, userId = null }) {
    const code = newSecret();
    const expiresAt = Date.now() + INVITE_MS;
    const id = await db.addInvite({ codeHash: digest(code), name, userId, expiresAt });
    res.status(201).json({ id, code, name, expiresAt });
  }
  const findInvite = async (code) => {
    const invite = typeof code === 'string' && await db.invite(digest(code), Date.now());
    if (!invite) throw badInvite();
    return invite;
  };

  // ---- Không cần đăng nhập ----
  const open = express.Router();
  open.get('/status', async (req, res) => res.json({ hasOwner: Boolean(await db.owner()) }));

  open.post('/setup', requireKey, async (req, res) => {
    const { username, name, password } = req.body ?? {};
    const user = { username: readUsername(username), name: readName(name), role: 'owner' };
    readPassword(password);
    if (await db.owner()) throw new HttpError(409, 'Nhà này đã có chủ nhà');
    const passwordHash = await hashPassword(password);
    const id = await db.addUser({ ...user, passwordHash });
    if (!id) throw new HttpError(409, 'Nhà này đã có chủ nhà, hoặc tên đăng nhập đã được dùng');
    await startSession(res, { ...user, id }, passwordHash, 201);
  });

  // Chủ nhà quên mật khẩu: người giữ API key đặt lại được.
  open.post('/recover', requireKey, async (req, res) => {
    const password = readPassword(req.body?.password);
    const owner = await db.owner();
    if (!owner) throw new HttpError(404, 'Chưa có tài khoản chủ nhà');
    const passwordHash = await hashPassword(password);
    await db.setPassword(owner.id, passwordHash);
    await startSession(res, owner, passwordHash);
  });

  const loggingIn = new Map(); // IP -> số lần đang xử lý
  open.post('/login', async (req, res) => {
    const username = text(req.body?.username).toLowerCase().slice(0, 64);
    const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 128) : '';
    if (!username || !password) throw new HttpError(400, 'Hãy nhập tên đăng nhập và mật khẩu');
    const ip = clientIp(req);
    const waiting = loggingIn.get(ip) ?? 0;
    if (waiting >= MAX_LOGINS_PER_IP) throw new HttpError(503, 'Máy chủ đang bận, thử lại sau ít giây');
    loggingIn.set(ip, waiting + 1);
    let user;
    try {
      await limited(
        [[`ip ${ip}`, 20], [`user ${username} ${ip}`, 5], [`user ${username}`, 50]],
        async () => {
          user = await db.userByName(username);
          return checkPassword(password, user?.passwordHash);
        },
        new HttpError(401, 'Sai tên đăng nhập hoặc mật khẩu'));
    } finally {
      if (loggingIn.get(ip) > 1) loggingIn.set(ip, loggingIn.get(ip) - 1);
      else loggingIn.delete(ip);
    }
    await startSession(res, user, user.passwordHash);
  });

  open.post('/invite', async (req, res) => {
    const { name, username, expiresAt } = await findInvite(req.body?.code);
    res.json({ name, username, expiresAt }); // username khác null: đặt lại mật khẩu cho tài khoản này
  });

  open.post('/accept', async (req, res) => {
    const invite = await findInvite(req.body?.code);
    const passwordHash = await hashPassword(readPassword(req.body?.password));
    if (invite.userId) {
      if (!await db.useInvite(invite.id)) throw badInvite();
      await db.setPassword(invite.userId, passwordHash);
      return startSession(res, { id: invite.userId, username: invite.username, name: invite.name, role: 'member' }, passwordHash);
    }
    const user = { username: readUsername(req.body?.username), name: invite.name, role: 'member' };
    // Tạo tài khoản trước: trùng tên thì link mời vẫn còn để thử tên khác.
    const id = await db.addUser({ ...user, passwordHash });
    if (!id) throw new HttpError(409, 'Tên đăng nhập này đã có người dùng, hãy chọn tên khác');
    if (!await db.useInvite(invite.id)) { // hai người cùng mở một link: chỉ người đầu tiên được vào
      await db.deleteMember(id);
      throw badInvite();
    }
    return startSession(res, { ...user, id }, passwordHash, 201);
  });

  // ---- Đã đăng nhập ----
  const account = express.Router();
  account.post('/logout', async (req, res) => {
    if (req.user.tokenHash) await db.endSession(req.user.tokenHash);
    res.json({ ok: true });
  });
  account.put('/password', async (req, res) => {
    const { id, username, tokenHash } = req.user;
    if (!id) throw new HttpError(400, 'API key không có mật khẩu');
    const next = readPassword(req.body?.password);
    const { passwordHash } = await db.userByName(username) ?? {};
    await limited([[`change ${id}`, 5]],
      () => checkPassword(String(req.body?.current ?? '').slice(0, 128), passwordHash),
      new HttpError(400, 'Mật khẩu hiện tại không đúng'));
    if (!await db.changePassword(id, passwordHash, await hashPassword(next), tokenHash)) {
      throw new HttpError(409, 'Mật khẩu vừa được đổi ở nơi khác, hãy đăng nhập lại');
    }
    res.json({ ok: true });
  });

  const members = express.Router();
  members.use(requireOwner);
  members.get('/', async (req, res) => res.json({
    members: await db.members(), invites: await db.invites(Date.now()),
  }));
  members.post('/invites', async (req, res) => createInvite(res, { name: readName(req.body?.name, 'Tên người được mời') }));
  members.delete('/invites/:id', async (req, res) => {
    if (!await db.useInvite(readId(req.params.id))) throw new HttpError(404, 'Link mời này không còn');
    res.json({ ok: true });
  });
  members.post('/:id/reset', async (req, res) => {
    const id = readId(req.params.id);
    const member = (await db.members()).find((m) => m.id === id && m.role === 'member');
    if (!member) throw new HttpError(404, 'Không tìm thấy thành viên này');
    await createInvite(res, { name: member.name, userId: id });
  });
  members.delete('/:id', async (req, res) => {
    if (!await db.deleteMember(readId(req.params.id))) throw new HttpError(404, 'Không tìm thấy thành viên này');
    res.json({ ok: true });
  });

  return { open, account, members, requireLogin, requireOwner };
}

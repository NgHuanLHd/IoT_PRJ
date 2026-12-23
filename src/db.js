// Dùng PostgreSQL nếu có databaseUrl (khi deploy), nếu không thì SQLite (khi chạy trên máy).
// Câu SQL viết chung cho cả hai loại, tham số là dấu ?.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_THRESHOLDS, DIAG_METRICS, NUMERIC_SENSORS } from './contract.js';

const COMMAND_TIMEOUT_MS = 10_000;
const toBool = (v) => (v === null ? null : Boolean(v));
const round = (v) => (v === null ? null : Math.round(v * 100) / 100);

async function openSqlite(path) {
  const { DatabaseSync } = await import('node:sqlite');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new DatabaseSync(path);
  const cache = new Map();
  return {
    idColumn: 'INTEGER PRIMARY KEY',
    async query(sql, params = []) {
      if (!cache.has(sql)) cache.set(sql, sqlite.prepare(sql));
      return cache.get(sql).all(...params);
    },
    async close() { sqlite.close(); },
  };
}

async function openPostgres(connectionString) {
  const { default: pg } = await import('pg');
  const INT8 = 20; // mặc định pg trả BIGINT dạng chuỗi; ts của ta luôn vừa kiểu số của JS
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 10_000,
    types: { getTypeParser: (oid, format) => (oid === INT8 ? Number : pg.types.getTypeParser(oid, format)) },
  });
  pool.on('error', (e) => console.error('[db]', e.message)); // mất kết nối lúc rảnh: pool tự nối lại
  return {
    idColumn: 'BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY',
    async query(sql, params = []) {
      let n = 0;
      return (await pool.query(sql.replace(/\?/g, () => `$${++n}`), params)).rows;
    },
    close: () => pool.end(),
  };
}

export async function openDb({ databaseUrl, path }) {
  const { idColumn, query, close } = databaseUrl ? await openPostgres(databaseUrl) : await openSqlite(path);
  const first = async (sql, params) => (await query(sql, params))[0] ?? null;

  for (const sql of [
    `CREATE TABLE IF NOT EXISTS telemetry (
      id ${idColumn}, device_id TEXT NOT NULL, ts BIGINT NOT NULL,
      temperature DOUBLE PRECISION, humidity DOUBLE PRECISION, light DOUBLE PRECISION,
      rssi DOUBLE PRECISION, uptime_s DOUBLE PRECISION, free_heap DOUBLE PRECISION)`,
    'CREATE INDEX IF NOT EXISTS idx_telemetry ON telemetry(device_id, ts)',
    `CREATE TABLE IF NOT EXISTS devices (
      device_id TEXT PRIMARY KEY, online INTEGER NOT NULL DEFAULT 0, state TEXT, state_ts BIGINT)`,
    `CREATE TABLE IF NOT EXISTS commands (
      cmd_id TEXT PRIMARY KEY, device_id TEXT NOT NULL, target TEXT NOT NULL,
      value TEXT NOT NULL, ts BIGINT NOT NULL, done_at BIGINT)`,
    `CREATE TABLE IF NOT EXISTS alerts (
      id ${idColumn}, device_id TEXT NOT NULL, metric TEXT NOT NULL, type TEXT NOT NULL,
      value DOUBLE PRECISION NOT NULL, threshold DOUBLE PRECISION NOT NULL,
      started_at BIGINT NOT NULL, ended_at BIGINT)`,
    `CREATE TABLE IF NOT EXISTS access_logs (
      id ${idColumn}, device_id TEXT NOT NULL, ts BIGINT NOT NULL,
      event TEXT NOT NULL, detail TEXT, door INTEGER, mode TEXT)`,
    'CREATE INDEX IF NOT EXISTS idx_access ON access_logs(device_id, id)',
    'CREATE TABLE IF NOT EXISTS thresholds (metric TEXT PRIMARY KEY, min DOUBLE PRECISION, max DOUBLE PRECISION)',
    `CREATE TABLE IF NOT EXISTS users (
      id ${idColumn}, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL,
      password_hash TEXT NOT NULL, created_at BIGINT NOT NULL)`,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_one_owner ON users(role) WHERE role = 'owner'", // chỉ một chủ nhà
    // password_hash: phiên chỉ có giá trị khi còn khớp mật khẩu của tài khoản, nên đổi mật khẩu là mọi phiên cũ
    // mất hiệu lực cùng lúc, kể cả phiên đang được tạo dở bằng mật khẩu cũ.
    `CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      password_hash TEXT NOT NULL,
      created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL)`,
    // user_id có giá trị: link đặt lại mật khẩu cho thành viên đó, thay vì mời người mới.
    `CREATE TABLE IF NOT EXISTS invites (
      id ${idColumn}, code_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      user_id BIGINT REFERENCES users(id) ON DELETE CASCADE, expires_at BIGINT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS card_names (
      device_id TEXT NOT NULL, uid TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (device_id, uid))`,
  ]) await query(sql);
  // CREATE TABLE IF NOT EXISTS không sửa bảng cũ: dừng ngay với lời báo rõ, thay vì chạy mà không lưu được gì.
  try {
    await query('SELECT light FROM telemetry LIMIT 1');
  } catch (cause) {
    await close();
    throw new Error('Database còn bảng kiểu cũ (v1). Hãy dùng database mới, hoặc xóa file SQLite cũ.', { cause });
  }
  // Cột thêm sau: bảng đang có dữ liệu thì bổ sung cột, các dòng cũ mang giá trị NULL.
  for (const [table, column] of [['commands', 'sent_by'], ['access_logs', 'who']]) {
    const exists = await query(`SELECT ${column} FROM ${table} LIMIT 1`).then(() => true, () => false);
    if (!exists) await query(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
  }
  for (const [metric, { min, max }] of Object.entries(DEFAULT_THRESHOLDS)) {
    await query('INSERT INTO thresholds (metric, min, max) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [metric, min, max]);
  }

  return {
    kind: databaseUrl ? 'PostgreSQL' : `SQLite (${path})`,
    close,

    addTelemetry: (deviceId, ts, t) => query(
      `INSERT INTO telemetry (device_id, ts, temperature, humidity, light, rssi, uptime_s, free_heap)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [deviceId, ts, ...[...NUMERIC_SENSORS, ...DIAG_METRICS].map((k) => t[k])]),

    latest: (deviceId) => first(
      `SELECT ts, temperature, humidity, light, rssi, uptime_s, free_heap FROM telemetry
        WHERE device_id = ? ORDER BY ts DESC, id DESC LIMIT 1`, [deviceId]),

    async history(deviceId, from, bucket) {
      // CAST cần cho SQLite: node:sqlite truyền số dạng REAL nên phép chia không tự bỏ phần lẻ.
      const rows = await query(
        `SELECT CAST(ts / ? AS BIGINT) AS slot, AVG(temperature) AS temperature,
            AVG(humidity) AS humidity, AVG(light) AS light
          FROM telemetry WHERE device_id = ? AND ts >= ? GROUP BY 1 ORDER BY 1`,
        [bucket, deviceId, from]);
      return rows.map(({ slot, ...values }) => ({
        ts: slot * bucket,
        ...Object.fromEntries(NUMERIC_SENSORS.map((k) => [k, round(values[k])])),
      }));
    },

    async device(deviceId) {
      const row = await first('SELECT online, state, state_ts FROM devices WHERE device_id = ?', [deviceId]);
      return {
        online: Boolean(row?.online),
        state: row?.state ? { ts: row.state_ts, ...JSON.parse(row.state) } : null,
      };
    },
    setOnline: (deviceId, online) => query(
      `INSERT INTO devices (device_id, online) VALUES (?, ?)
        ON CONFLICT (device_id) DO UPDATE SET online = excluded.online`, [deviceId, Number(online)]),
    setState: (deviceId, ts, state) => query(
      `INSERT INTO devices (device_id, state, state_ts) VALUES (?, ?, ?)
        ON CONFLICT (device_id) DO UPDATE SET state = excluded.state, state_ts = excluded.state_ts`,
      [deviceId, JSON.stringify(state), ts]),

    addCommand: (c) => query(
      'INSERT INTO commands (cmd_id, device_id, target, value, ts, sent_by) VALUES (?, ?, ?, ?, ?, ?)',
      [c.cmdId, c.deviceId, c.target, JSON.stringify(c.value), c.ts, c.sentBy]),
    /** Ai vừa gửi lệnh này? null nếu không có lệnh nào trong khoảng chờ. */
    commandSender: async (deviceId, target, value, ts) => (await first(
      `SELECT sent_by AS "sentBy" FROM commands
        WHERE device_id = ? AND target = ? AND value = ? AND ts >= ? ORDER BY ts DESC LIMIT 1`,
      [deviceId, target, JSON.stringify(value), ts - COMMAND_TIMEOUT_MS]))?.sentBy ?? null,
    async command(cmdId) {
      const r = await first('SELECT * FROM commands WHERE cmd_id = ?', [cmdId]);
      if (!r) return null;
      const status = r.done_at ? 'done' : Date.now() - r.ts > COMMAND_TIMEOUT_MS ? 'timeout' : 'sent';
      return { cmdId, deviceId: r.device_id, target: r.target, value: JSON.parse(r.value), status, ts: r.ts };
    },
    commandDone: (deviceId, cmdId, ts) => query(
      'UPDATE commands SET done_at = ? WHERE cmd_id = ? AND device_id = ? AND done_at IS NULL',
      [ts, cmdId, deviceId]),

    addAccess: (deviceId, ts, a) => query(
      'INSERT INTO access_logs (device_id, ts, event, detail, door, mode, who) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [deviceId, ts, a.event, a.detail, a.door === null ? null : Number(a.door), a.mode, a.who]),
    access: async (deviceId, limit) => (await query(
      'SELECT id, ts, event, detail, door, mode, who FROM access_logs WHERE device_id = ? ORDER BY id DESC LIMIT ?',
      [deviceId, limit])).map((r) => ({ ...r, door: toBool(r.door) })),

    cardNames: async (deviceId) => new Map((await query(
      'SELECT uid, name FROM card_names WHERE device_id = ?', [deviceId])).map(({ uid, name }) => [uid, name])),
    setCardName: (deviceId, uid, name) => query(
      `INSERT INTO card_names (device_id, uid, name) VALUES (?, ?, ?)
        ON CONFLICT (device_id, uid) DO UPDATE SET name = excluded.name`, [deviceId, uid, name]),
    deleteCardName: (deviceId, uid) => query(
      'DELETE FROM card_names WHERE device_id = ? AND uid = ?', [deviceId, uid]),

    openAlert: (deviceId, metric) => first(
      'SELECT * FROM alerts WHERE device_id = ? AND metric = ? AND ended_at IS NULL', [deviceId, metric]),
    addAlert: async (a) => (await first(
      `INSERT INTO alerts (device_id, metric, type, value, threshold, started_at)
        VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      [a.deviceId, a.metric, a.type, a.value, a.threshold, a.ts])).id,
    endAlert: (id, ts) => query('UPDATE alerts SET ended_at = ? WHERE id = ?', [ts, id]),
    alerts: (deviceId, onlyActive, limit) => query(
      `SELECT id, device_id AS "deviceId", metric, type, value, threshold,
          started_at AS "startedAt", ended_at AS "endedAt"
        FROM alerts WHERE device_id = ? ${onlyActive ? 'AND ended_at IS NULL' : ''}
        ORDER BY id DESC LIMIT ?`, [deviceId, limit]),

    thresholds: async () => Object.fromEntries(
      (await query('SELECT metric, min, max FROM thresholds')).map(({ metric, min, max }) => [metric, { min, max }])),
    setThreshold: (metric, { min, max }) => query(
      'UPDATE thresholds SET min = ?, max = ? WHERE metric = ?', [min, max, metric]),

    owner: () => first("SELECT id, username, name, role FROM users WHERE role = 'owner'"),
    userByName: async (username) => (await first(
      'SELECT id, username, name, role, password_hash AS "passwordHash" FROM users WHERE username = ?',
      [username])) ?? undefined,
    members: () => query(
      'SELECT id, username, name, role, created_at AS "createdAt" FROM users ORDER BY id'),
    /** Trả về id, hoặc undefined nếu trùng tên đăng nhập hay đã có chủ nhà. */
    addUser: async (u) => (await first(
      `INSERT INTO users (username, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT DO NOTHING RETURNING id`, [u.username, u.name, u.role, u.passwordHash, Date.now()]))?.id,
    // Phiên và link đặt lại mật khẩu của người này bị xóa theo (ON DELETE CASCADE).
    deleteMember: async (id) => Boolean(await first(
      "DELETE FROM users WHERE id = ? AND role = 'member' RETURNING id", [id])),
    async setPassword(id, passwordHash) {
      await query('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, id]);
      await query('DELETE FROM invites WHERE user_id = ?', [id]);
    },
    /** Tự đổi mật khẩu, giữ lại phiên đang dùng. false nếu mật khẩu cũ vừa bị thay ở nơi khác. */
    async changePassword(id, oldHash, newHash, tokenHash) {
      if (!await first('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ? RETURNING id',
        [newHash, id, oldHash])) return false;
      await query('UPDATE sessions SET password_hash = ? WHERE token_hash = ?', [newHash, tokenHash]);
      await query('DELETE FROM invites WHERE user_id = ?', [id]);
      return true;
    },

    async addSession(tokenHash, userId, passwordHash, now, expiresAt) {
      await query('DELETE FROM sessions WHERE expires_at <= ?', [now]);
      await query(
        'INSERT INTO sessions (token_hash, user_id, password_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
        [tokenHash, userId, passwordHash, now, expiresAt]);
    },
    session: (tokenHash, now) => first(
      `SELECT u.id, u.username, u.name, u.role, s.expires_at AS "expiresAt"
        FROM sessions s JOIN users u ON u.id = s.user_id AND u.password_hash = s.password_hash
        WHERE s.token_hash = ? AND s.expires_at > ?`,
      [tokenHash, now]),
    extendSession: (tokenHash, expiresAt) => query(
      'UPDATE sessions SET expires_at = ? WHERE token_hash = ?', [expiresAt, tokenHash]),
    endSession: (tokenHash) => query('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]),

    async addInvite({ codeHash, name, userId, expiresAt }) {
      await query('DELETE FROM invites WHERE expires_at <= ? OR user_id = ?', [Date.now(), userId]);
      return (await first(
        'INSERT INTO invites (code_hash, name, user_id, expires_at) VALUES (?, ?, ?, ?) RETURNING id',
        [codeHash, name, userId, expiresAt])).id;
    },
    invite: (codeHash, now) => first(
      `SELECT i.id, i.name, i.expires_at AS "expiresAt", i.user_id AS "userId", u.username
        FROM invites i LEFT JOIN users u ON u.id = i.user_id WHERE i.code_hash = ? AND i.expires_at > ?`,
      [codeHash, now]),
    invites: async (now) => (await query(
      'SELECT id, name, user_id, expires_at AS "expiresAt" FROM invites WHERE expires_at > ? ORDER BY id', [now]))
      .map(({ user_id: userId, ...i }) => ({ ...i, reset: userId !== null })),
    /** Xóa link mời; false nếu vừa có người khác dùng mất. */
    useInvite: async (id) => Boolean(await first('DELETE FROM invites WHERE id = ? RETURNING id', [id])),
  };
}

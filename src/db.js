// Dùng PostgreSQL nếu có databaseUrl (khi deploy), nếu không thì SQLite (khi chạy trên máy).
// Câu SQL viết chung cho cả hai loại, tham số là dấu ?.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_THRESHOLDS, NUMERIC_SENSORS } from './contract.js';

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
      temperature DOUBLE PRECISION, humidity DOUBLE PRECISION, gas DOUBLE PRECISION,
      lux DOUBLE PRECISION, motion INTEGER)`,
    'CREATE INDEX IF NOT EXISTS idx_telemetry ON telemetry(device_id, ts)',
    `CREATE TABLE IF NOT EXISTS devices (
      device_id TEXT PRIMARY KEY, online INTEGER NOT NULL DEFAULT 0, state TEXT, state_ts BIGINT)`,
    `CREATE TABLE IF NOT EXISTS commands (
      cmd_id TEXT PRIMARY KEY, device_id TEXT NOT NULL, target TEXT NOT NULL,
      value INTEGER NOT NULL, ts BIGINT NOT NULL, done_at BIGINT)`,
    `CREATE TABLE IF NOT EXISTS alerts (
      id ${idColumn}, device_id TEXT NOT NULL, metric TEXT NOT NULL, type TEXT NOT NULL,
      value DOUBLE PRECISION NOT NULL, threshold DOUBLE PRECISION NOT NULL,
      started_at BIGINT NOT NULL, ended_at BIGINT)`,
    'CREATE TABLE IF NOT EXISTS thresholds (metric TEXT PRIMARY KEY, min DOUBLE PRECISION, max DOUBLE PRECISION)',
  ]) await query(sql);
  for (const [metric, { min, max }] of Object.entries(DEFAULT_THRESHOLDS)) {
    await query('INSERT INTO thresholds (metric, min, max) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [metric, min, max]);
  }

  return {
    kind: databaseUrl ? 'PostgreSQL' : `SQLite (${path})`,
    close,

    addTelemetry: (deviceId, ts, t) => query(
      `INSERT INTO telemetry (device_id, ts, temperature, humidity, gas, lux, motion)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [deviceId, ts, ...NUMERIC_SENSORS.map((k) => t[k]), t.motion === null ? null : Number(t.motion)]),

    async latest(deviceId) {
      const row = await first(
        `SELECT ts, temperature, humidity, gas, lux, motion FROM telemetry
          WHERE device_id = ? ORDER BY ts DESC, id DESC LIMIT 1`, [deviceId]);
      return row && { ...row, motion: toBool(row.motion) };
    },

    async history(deviceId, from, bucket) {
      // CAST cần cho SQLite: node:sqlite truyền số dạng REAL nên phép chia không tự bỏ phần lẻ.
      const rows = await query(
        `SELECT CAST(ts / ? AS BIGINT) AS slot, AVG(temperature) AS temperature,
            AVG(humidity) AS humidity, AVG(gas) AS gas, AVG(lux) AS lux, MAX(motion) AS motion
          FROM telemetry WHERE device_id = ? AND ts >= ? GROUP BY 1 ORDER BY 1`,
        [bucket, deviceId, from]);
      return rows.map(({ slot, motion, ...values }) => ({
        ts: slot * bucket,
        ...Object.fromEntries(NUMERIC_SENSORS.map((k) => [k, round(values[k])])),
        motion: toBool(motion),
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
      'INSERT INTO commands (cmd_id, device_id, target, value, ts) VALUES (?, ?, ?, ?, ?)',
      [c.cmdId, c.deviceId, c.target, Number(c.value), c.ts]),
    async command(cmdId) {
      const r = await first('SELECT * FROM commands WHERE cmd_id = ?', [cmdId]);
      if (!r) return null;
      const status = r.done_at ? 'done' : Date.now() - r.ts > COMMAND_TIMEOUT_MS ? 'timeout' : 'sent';
      return { cmdId, deviceId: r.device_id, target: r.target, value: Boolean(r.value), status, ts: r.ts };
    },
    commandDone: (deviceId, cmdId, ts) => query(
      'UPDATE commands SET done_at = ? WHERE cmd_id = ? AND device_id = ? AND done_at IS NULL',
      [ts, cmdId, deviceId]),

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
  };
}

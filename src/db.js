import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_THRESHOLDS, NUMERIC_SENSORS } from './contract.js';

const COMMAND_TIMEOUT_MS = 10_000;
const toBool = (v) => (v === null ? null : Boolean(v));

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS telemetry (
      id INTEGER PRIMARY KEY, device_id TEXT NOT NULL, ts INTEGER NOT NULL,
      temperature REAL, humidity REAL, gas REAL, lux REAL, motion INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_telemetry ON telemetry(device_id, ts);
    CREATE TABLE IF NOT EXISTS devices (
      device_id TEXT PRIMARY KEY, online INTEGER NOT NULL DEFAULT 0, state TEXT, state_ts INTEGER
    );
    CREATE TABLE IF NOT EXISTS commands (
      cmd_id TEXT PRIMARY KEY, device_id TEXT NOT NULL, target TEXT NOT NULL,
      value INTEGER NOT NULL, ts INTEGER NOT NULL, done_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY, device_id TEXT NOT NULL, metric TEXT NOT NULL, type TEXT NOT NULL,
      value REAL NOT NULL, threshold REAL NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS thresholds (metric TEXT PRIMARY KEY, min REAL, max REAL);
  `);
  const seed = db.prepare('INSERT OR IGNORE INTO thresholds VALUES (?, ?, ?)');
  for (const [m, t] of Object.entries(DEFAULT_THRESHOLDS)) seed.run(m, t.min, t.max);

  const q = {
    addTelemetry: db.prepare(`INSERT INTO telemetry
      (device_id, ts, temperature, humidity, gas, lux, motion) VALUES (?, ?, ?, ?, ?, ?, ?)`),
    latest: db.prepare(`SELECT ts, temperature, humidity, gas, lux, motion FROM telemetry
      WHERE device_id = ? ORDER BY ts DESC, id DESC LIMIT 1`),
    // CAST là bắt buộc: node:sqlite truyền số JS dưới dạng REAL nên phép chia không tự làm tròn.
    history: db.prepare(`SELECT CAST(ts / :bucket AS INTEGER) * :bucket AS ts,
        ROUND(AVG(temperature), 2) AS temperature, ROUND(AVG(humidity), 2) AS humidity,
        ROUND(AVG(gas), 1) AS gas, ROUND(AVG(lux), 1) AS lux, MAX(motion) AS motion
      FROM telemetry WHERE device_id = :deviceId AND ts >= :from
      GROUP BY CAST(ts / :bucket AS INTEGER) ORDER BY ts`),
    device: db.prepare('SELECT * FROM devices WHERE device_id = ?'),
    setOnline: db.prepare(`INSERT INTO devices (device_id, online) VALUES (?, ?)
      ON CONFLICT(device_id) DO UPDATE SET online = excluded.online`),
    setState: db.prepare(`INSERT INTO devices (device_id, state, state_ts) VALUES (?, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET state = excluded.state, state_ts = excluded.state_ts`),
    addCommand: db.prepare(`INSERT INTO commands (cmd_id, device_id, target, value, ts)
      VALUES (?, ?, ?, ?, ?)`),
    command: db.prepare('SELECT * FROM commands WHERE cmd_id = ?'),
    commandDone: db.prepare(`UPDATE commands SET done_at = ?
      WHERE cmd_id = ? AND device_id = ? AND done_at IS NULL`),
    openAlert: db.prepare(`SELECT * FROM alerts
      WHERE device_id = ? AND metric = ? AND ended_at IS NULL`),
    addAlert: db.prepare(`INSERT INTO alerts (device_id, metric, type, value, threshold, started_at)
      VALUES (?, ?, ?, ?, ?, ?)`),
    endAlert: db.prepare('UPDATE alerts SET ended_at = ? WHERE id = ?'),
    alerts: db.prepare(`SELECT id, device_id AS deviceId, metric, type, value, threshold,
        started_at AS startedAt, ended_at AS endedAt FROM alerts
      WHERE device_id = ? AND (? = 0 OR ended_at IS NULL) ORDER BY id DESC LIMIT ?`),
    thresholds: db.prepare('SELECT * FROM thresholds'),
    setThreshold: db.prepare('UPDATE thresholds SET min = ?, max = ? WHERE metric = ?'),
  };

  return {
    addTelemetry: (deviceId, ts, t) => q.addTelemetry.run(deviceId, ts,
      ...NUMERIC_SENSORS.map((k) => t[k]), t.motion === null ? null : Number(t.motion)),
    latest(deviceId) {
      const row = q.latest.get(deviceId);
      return row ? { ...row, motion: toBool(row.motion) } : null;
    },
    history: (deviceId, from, bucket) => q.history.all({ deviceId, from, bucket })
      .map((r) => ({ ...r, motion: toBool(r.motion) })),
    device(deviceId) {
      const row = q.device.get(deviceId);
      return {
        online: Boolean(row?.online),
        state: row?.state ? { ts: row.state_ts, ...JSON.parse(row.state) } : null,
      };
    },
    setOnline: (deviceId, online) => q.setOnline.run(deviceId, Number(online)),
    setState: (deviceId, ts, state) => q.setState.run(deviceId, JSON.stringify(state), ts),
    addCommand: (c) => q.addCommand.run(c.cmdId, c.deviceId, c.target, Number(c.value), c.ts),
    command(cmdId) {
      const r = q.command.get(cmdId);
      if (!r) return null;
      const status = r.done_at ? 'done' : Date.now() - r.ts > COMMAND_TIMEOUT_MS ? 'timeout' : 'sent';
      return {
        cmdId, deviceId: r.device_id, target: r.target, value: Boolean(r.value), status, ts: r.ts,
      };
    },
    commandDone: (deviceId, cmdId, ts) => q.commandDone.run(ts, cmdId, deviceId),
    openAlert: (deviceId, metric) => q.openAlert.get(deviceId, metric),
    addAlert: (a) => Number(q.addAlert.run(
      a.deviceId, a.metric, a.type, a.value, a.threshold, a.ts).lastInsertRowid),
    endAlert: (id, ts) => q.endAlert.run(ts, id),
    alerts: (deviceId, onlyActive, limit) => q.alerts.all(deviceId, Number(onlyActive), limit),
    thresholds: () => Object.fromEntries(
      q.thresholds.all().map(({ metric, min, max }) => [metric, { min, max }])),
    setThreshold: (metric, { min, max }) => q.setThreshold.run(min, max, metric),
    close: () => db.close(),
  };
}

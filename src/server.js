import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createApi } from './api.js';
import { openDb } from './db.js';
import { connectMqtt } from './mqtt.js';

export async function startServer({ port, databaseUrl, dbPath, mqtt: mqttConfig, apiKey, trustProxy, defaultDeviceId }) {
  const db = await openDb({ databaseUrl, path: dbPath });
  const mqtt = connectMqtt(mqttConfig, db);
  const http = createApi({ db, mqtt, apiKey, trustProxy, defaultDeviceId }).listen(port);
  await once(http, 'listening');
  return {
    dbKind: db.kind,
    port: http.address().port,
    async close() {
      http.closeAllConnections();
      http.close();
      await mqtt.close();
      await db.close();
    },
  };
}

if (import.meta.main ?? process.argv[1]?.endsWith('server.js')) {
  const { env } = process;
  // Quên đặt API_KEY thì tạo khóa tạm thay vì để ngỏ server.
  const apiKey = env.API_KEY || randomBytes(16).toString('hex');
  const server = await startServer({
    port: Number(env.PORT || 3000),
    databaseUrl: env.DATABASE_URL,
    dbPath: env.DB_PATH || 'data/smarthome.db',
    mqtt: {
      url: env.MQTT_URL || 'mqtt://localhost:1883',
      username: env.MQTT_USERNAME,
      password: env.MQTT_PASSWORD,
    },
    apiKey,
    trustProxy: Boolean(env.RENDER), // Render tự đặt biến này
    defaultDeviceId: env.DEVICE_ID || 'esp32-01',
  });
  console.log(`[http] http://localhost:${server.port}/api/health`);
  console.log(`[db] ${server.dbKind}`);
  if (!env.API_KEY) console.warn(`[http] Chưa đặt API_KEY, dùng khóa tạm cho lần chạy này: ${apiKey}`);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => server.close().finally(() => process.exit(0)));
  }
}

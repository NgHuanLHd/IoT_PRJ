import { once } from 'node:events';
import { createApi } from './api.js';
import { openDb } from './db.js';
import { connectMqtt } from './mqtt.js';

export async function startServer({ port, databaseUrl, dbPath, mqtt: mqttConfig, apiKey, defaultDeviceId }) {
  const db = await openDb({ databaseUrl, path: dbPath });
  const mqtt = connectMqtt(mqttConfig, db);
  const http = createApi({ db, mqtt, apiKey, defaultDeviceId }).listen(port);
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
  const server = await startServer({
    port: Number(env.PORT || 3000),
    databaseUrl: env.DATABASE_URL,
    dbPath: env.DB_PATH || 'data/smarthome.db',
    mqtt: {
      url: env.MQTT_URL || 'mqtt://localhost:1883',
      username: env.MQTT_USERNAME,
      password: env.MQTT_PASSWORD,
    },
    apiKey: env.API_KEY,
    defaultDeviceId: env.DEVICE_ID || 'esp32-01',
  });
  console.log(`[http] http://localhost:${server.port}/api/health`);
  console.log(`[db] ${server.dbKind}`);
  if (!env.API_KEY) console.warn('[http] CẢNH BÁO: chưa đặt API_KEY, ai gọi được server cũng điều khiển được nhà');
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => server.close().finally(() => process.exit(0)));
  }
}

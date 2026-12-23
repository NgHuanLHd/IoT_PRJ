// Broker MQTT nội bộ để phát triển khi chưa có tài khoản cloud. Không có mật khẩu nên chỉ mở cho máy này.
import { once } from 'node:events';
import { createServer } from 'node:net';
import { Aedes } from 'aedes';

export async function startBroker(port = 1883) {
  const aedes = await Aedes.createBroker();
  // aedes bỏ bản tin đến sai thứ tự vì coi là trùng, nên "state" (retain, lưu chậm hơn) bị mất khi "access" gửi ngay sau.
  // Lọc trùng chỉ cần khi chạy nhiều broker; ở đây tắt bằng cách không ghi nhớ số thứ tự.
  aedes.on('client', (client) => { client.duplicates = new Proxy({}, { set: () => true }); });
  const server = createServer(aedes.handle).listen(port, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `mqtt://127.0.0.1:${server.address().port}`,
    close: () => new Promise((done) => aedes.close(() => server.close(done))),
  };
}

if (import.meta.main ?? process.argv[1]?.endsWith('broker.js')) {
  const broker = await startBroker();
  console.log(`[broker] đang chạy ở ${broker.url}`);
}

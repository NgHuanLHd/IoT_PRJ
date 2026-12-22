# Nhà thông minh – Backend, Dữ liệu & Tích hợp

Phần việc của Thành viên 2. Chuẩn dữ liệu chung: [docs/DATA_CONTRACT.md](docs/DATA_CONTRACT.md).

## Chạy thử trên máy (chưa cần tài khoản cloud)

Cần Node.js 22.13 trở lên. Mở 3 cửa sổ terminal:

```powershell
npm install
npm run broker
```
```powershell
npm start
```
```powershell
npm run mock
```

Mở http://localhost:3000/api/latest để xem dữ liệu. Chạy `npm test` để kiểm thử toàn luồng.

## Chuyển sang broker cloud (EMQX Cloud Serverless)

Không dùng HiveMQ Cloud: gói Serverless miễn phí ngừng hoạt động ngày 31/12/2026 và không cho tạo cluster mới.

1. Đăng ký ở https://accounts.emqx.com/signup, rồi vào https://cloud-intl.emqx.com/console/.
2. **New Deployment** → **Serverless** → giữ **Spend Limit = 0** → **Deploy**, chờ trạng thái **Running**.
3. **Access Control > Authentication** → **Add**: tạo tài khoản riêng cho backend và cho mạch.
4. Copy `.env.example` thành `.env`, điền `MQTT_URL=mqtts://<Address>:8883`, username, password của backend.
5. Chạy lại `npm start` và `npm run mock`; không cần `npm run broker` nữa.

Gói miễn phí mỗi tháng: 1 triệu phút kết nối và 1 GB dữ liệu; hết hạn mức thì deployment dừng.

Gửi cho TV1 và TV3 qua tin nhắn riêng, không đưa lên GitHub:

| | TV1 (ESP32) | TV3 (web/app) |
|---|---|---|
| host | Address trong trang Overview | dùng REST API, không cần MQTT |
| port | `8883` (bắt buộc TLS, dùng `WiFiClientSecure`) | |
| username / password | tài khoản cho mạch | `API_KEY` nếu có đặt |
| chứng chỉ CA | tải ở trang Overview, nạp bằng `setCACert()` | |

Khi mạch thật đã chạy thì **tắt mock**: hai bên cùng gửi vào `esp32-01` sẽ trộn dữ liệu.

## Đưa ra Internet

**Khuyên dùng khi demo: máy cá nhân + Cloudflare Tunnel.** Đặt `API_KEY` trong `.env` trước, rồi:

```powershell
cloudflared tunnel --url http://localhost:3000
```

Lệnh in ra một địa chỉ `https://....trycloudflare.com` để gửi TV3. Địa chỉ đổi mỗi lần chạy lại.

**Render/Railway:** build `npm install`, start `npm start`, khai báo các biến như trong `.env`. Kiểm tra hai điểm trước khi chọn gói miễn phí:
- Dịch vụ có thể tự ngủ khi không có ai gọi web; lúc ngủ backend không nghe MQTT nên lịch sử bị hụt.
- Ổ đĩa có thể bị xóa khi deploy lại, làm mất file SQLite. Cần ổ đĩa gắn thêm hoặc chuyển sang PostgreSQL.

`API_KEY` nằm trong mã web thì người dùng web vẫn xem được. Mức này đủ cho bài tập, không đủ cho sản phẩm thật.

## Cấu trúc

| File | Vai trò |
|---|---|
| `src/contract.js` | tên biến, topic, ngưỡng mặc định |
| `src/mqtt.js` | nghe broker, lưu DB, gửi lệnh |
| `src/alerts.js` | kiểm tra ngưỡng |
| `src/api.js` | REST API |
| `src/db.js` | SQLite |
| `scripts/mock.js` | giả lập mạch |
| `scripts/broker.js` | broker nội bộ để phát triển |

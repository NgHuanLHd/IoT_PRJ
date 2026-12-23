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

Mở http://localhost:3000/api/latest?deviceId=mock-01 để xem dữ liệu. Chạy `npm test` để kiểm thử toàn luồng.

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

Mock dùng mã `mock-01`, mạch thật dùng `esp32-01`, nên hai bên không lẫn dữ liệu. Muốn đổi mã của mock thì đặt `MOCK_DEVICE_ID`.

## Deploy lên Render (link cố định)

1. **New > Postgres**: Region **Singapore**, gói **Free**. Copy **Internal Database URL**.
2. **New > Web Service** > **Public Git Repository**: Region **Singapore**, Language **Node**, Build `npm install`, Start `npm start`, gói **Free**.
3. Biến môi trường (không đặt giá trị trong dấu nháy, không cần `PORT`):

| Biến | Giá trị |
|---|---|
| `NODE_VERSION` | `24.24.0` |
| `DATABASE_URL` | Internal Database URL ở bước 1 |
| `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD` | giống `.env` |
| `API_KEY` | chuỗi ngẫu nhiên, bắt buộc |

4. Cho một dịch vụ giám sát (ví dụ UptimeRobot) gọi `https://<tên>.onrender.com/api/health` mỗi 5 phút. Gói miễn phí tự ngủ sau 15 phút không có ai gọi, lúc đó backend không nghe MQTT.

Lưu ý:
- PostgreSQL miễn phí hết hạn sau 30 ngày kể từ lúc tạo.
- Dán link repo công khai thì không tự deploy khi có code mới: vào service, chọn **Manual Deploy**.
- Chỉ chạy một backend: khi đã có bản trên Render thì không chạy `npm start` với cùng broker cloud, nếu không cảnh báo sẽ bị gửi trùng.
- Giao diện phải cho người dùng nhập `API_KEY`. Ghi khóa vào mã web thì ai mở web cũng xem được.
- Code mới không dùng được database kiểu cũ (v1): backend sẽ dừng và báo lỗi. Khi đó tạo database mới, hoặc xóa file SQLite trong `data/`.

Chỉ cần link tạm từ máy cá nhân thì dùng `cloudflared tunnel --url http://localhost:3000`.

## Cấu trúc

| File | Vai trò |
|---|---|
| `src/contract.js` | tên biến, topic, ngưỡng mặc định |
| `src/mqtt.js` | nghe broker, lưu DB, gửi lệnh |
| `src/alerts.js` | kiểm tra ngưỡng |
| `src/api.js` | REST API |
| `src/db.js` | SQLite trên máy, PostgreSQL khi có `DATABASE_URL` |
| `scripts/mock.js` | giả lập mạch |
| `scripts/broker.js` | broker nội bộ để phát triển |
| `firmware/` | code ESP32 của TV1 |

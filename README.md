# Nhà thông minh – IoT Smart Home

Hệ thống theo dõi môi trường, điều khiển đèn và kiểm soát cửa ra vào cho gia đình nhiều người, dùng mạch ESP32, MQTT, backend Node.js, trang web và ứng dụng Android.

Bài tập lớn học phần IT4735 – IoT và ứng dụng, Nhóm 17.

| Thành phần | Địa chỉ |
| --- | --- |
| Web | <https://iot-prj-smarthome-web.onrender.com> |
| Backend | <https://iot-prj-smarthome.onrender.com> ([kiểm tra trạng thái](https://iot-prj-smarthome.onrender.com/api/health)) |

## 1. Thành viên

| Thành viên | Phụ trách | Mã nguồn |
| --- | --- | --- |
| Hoàng Viết Trung | Phần cứng, firmware ESP32 | `firmware/` |
| Nguyễn Đức Huân | Backend, cơ sở dữ liệu, MQTT, triển khai | `src/`, `scripts/`, `test/` |
| Trần Danh Chính | Giao diện web, ứng dụng Android | `frontend/` |

## 2. Tổng quan

### 2.1. Kiến trúc

```mermaid
flowchart TD
    A[ESP32 hoặc mạch giả lập] <-->|MQTT| B[MQTT Broker]
    B <-->|MQTT| C[Backend Node.js]
    C <--> D[(PostgreSQL hoặc SQLite)]
    C <-->|REST API| E[Web React]
    C <-->|REST API| F[Ứng dụng Android - Capacitor]
```

Mạch gửi số đo và trạng thái qua MQTT. Backend lưu dữ liệu, kiểm tra ngưỡng cảnh báo, kiểm tra quyền và chuyển lệnh điều khiển tới mạch. Web và Android chỉ gọi REST API, không kết nối MQTT trực tiếp.

### 2.2. Chức năng

- **Giám sát:** nhiệt độ, độ ẩm, ánh sáng; biểu đồ 1 giờ, 24 giờ, 7 ngày.
- **Điều khiển:** đèn 3 phòng, đèn ngoài trời (bật tay hoặc tự động theo ánh sáng), cửa. Công tắc chỉ đổi khi mạch xác nhận đã làm.
- **Kịch bản:** Rời nhà, Về nhà, Đi ngủ.
- **Cửa ra vào:** mở bằng thẻ RFID, nút bấm hoặc từ xa; tự đóng sau 5 giây; nhật ký ghi ai mở, lúc nào, bằng cách nào.
- **Thẻ RFID:** thêm bằng cách quẹt thẻ mới, đặt tên, xóa; khóa đầu đọc 15 giây sau 3 lần quẹt sai.
- **Cảnh báo** khi số đo vượt ngưỡng; chủ nhà đổi được ngưỡng.
- **Tài khoản:** một chủ nhà, mời thành viên bằng link dùng một lần.
- **Khi mất mạng:** thẻ, nút bấm và đèn tự động vẫn chạy trên mạch.

### 2.3. Tài liệu

| Tài liệu | Nội dung |
| --- | --- |
| [docs/DATA_CONTRACT.md](docs/DATA_CONTRACT.md) | Chuẩn dữ liệu MQTT và REST API |
| [docs/KIEN_TRUC.md](docs/KIEN_TRUC.md) | Kiến trúc và luồng điều khiển |
| [docs/KIEM_THU_GHEP_NOI.md](docs/KIEM_THU_GHEP_NOI.md) | Các bước kiểm thử với mạch thật |
| [firmware/README.md](firmware/README.md) | Sơ đồ chân, cách nạp và chức năng của mạch |
| [frontend/README.md](frontend/README.md) | Chi tiết về web và ứng dụng Android |

## 3. Chạy thử trên máy

Không cần mạch thật hay tài khoản cloud. Cần Node.js 22.13 trở lên.

**Bước 1.** Cài thư viện tại thư mục gốc:

```bash
npm ci
```

Không cần tạo file `.env`. Nếu đã có `.env` trỏ tới broker cloud, hãy đổi `MQTT_URL` về `mqtt://localhost:1883` và để trống `DATABASE_URL` trước khi chạy.

**Bước 2.** Mở 3 terminal tại thư mục gốc, chạy lần lượt:

```bash
npm run broker   # Terminal 1: MQTT broker nội bộ
npm start        # Terminal 2: backend, cổng 3000
npm run mock     # Terminal 3: mạch ESP32 giả lập, mã mock-01
```

Backend dùng SQLite, lưu tại `data/smarthome.db`. Khi chưa đặt `API_KEY`, backend in ra một khóa tạm ở terminal 2.

**Bước 3.** Mở terminal thứ 4 để chạy web:

```bash
cd frontend
npm ci
npm run dev
```

**Bước 4.** Mở <http://localhost:5173>:

1. Mở mục **Dành cho người lắp đặt**, nhập địa chỉ `http://localhost:3000` và mã thiết bị `mock-01`, rồi bấm **Lưu và kết nối**.
2. Tạo tài khoản chủ nhà, nhập khóa ở bước 2.
3. Mời thêm người tại **Tài khoản → Thành viên**.

Muốn xem nhanh giao diện mà không chạy backend: mở **Dành cho người lắp đặt → Xem bản demo**.

### Kiểm thử tự động

```bash
npm test
```

Lệnh này tự mở broker, backend và mạch giả lập riêng, nên không cần chạy các bước trên. Bộ kiểm thử có 28 ca: số đo, điều khiển, thẻ, nhật ký, cảnh báo, tài khoản và phân quyền.

## 4. Triển khai lên Internet

### 4.1. MQTT broker (EMQX Cloud Serverless)

1. Đăng ký tại <https://accounts.emqx.com/signup>, tạo deployment **Serverless** với **Spend Limit = 0**.
2. Vào **Access Control → Authentication**, tạo hai tài khoản riêng: một cho backend, một cho mạch.
3. Địa chỉ kết nối có dạng `mqtts://<Address>:8883` (TLS).

### 4.2. Backend và cơ sở dữ liệu (Render)

1. Tạo **Postgres**, vùng Singapore. Sao chép **Internal Database URL**.
2. Tạo **Web Service** từ repository này, cùng vùng Singapore: Build Command `npm install`, Start Command `npm start`.
3. Đặt biến môi trường, không để giá trị trong dấu nháy:

| Biến | Giá trị |
| --- | --- |
| `NODE_VERSION` | `24.24.0` |
| `DATABASE_URL` | Internal Database URL ở bước 1 |
| `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD` | Địa chỉ broker và tài khoản MQTT của backend |
| `API_KEY` | Chuỗi ngẫu nhiên dài, dùng để tạo tài khoản chủ nhà và lấy lại mật khẩu chủ nhà |

Tạo `API_KEY`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

4. Đặt một dịch vụ giám sát (ví dụ UptimeRobot) gọi `/api/health` mỗi 5 phút. Gói miễn phí của Render tự ngủ sau 15 phút không có truy cập; khi ngủ, backend không ghi được số đo và nhật ký cửa.

### 4.3. Web (Render)

Tạo **Static Site** từ repository này:

| Mục | Giá trị |
| --- | --- |
| Root Directory | `frontend` |
| Build Command | `npm ci && npm run build` |
| Publish Directory | `dist` |
| `NODE_VERSION` | `24.24.0` |
| `VITE_API_BASE_URL` | Địa chỉ backend ở mục 4.2 |

Mở web ngay sau khi triển khai và tạo tài khoản chủ nhà bằng `API_KEY`. Mỗi nhà chỉ có một chủ nhà.

### 4.4. Lưu ý

- Chỉ chạy **một** backend với mỗi broker. Khi đã có bản trên Render thì không chạy thêm `npm start` trên máy với cùng broker, vì dữ liệu sẽ bị ghi trùng.
- PostgreSQL miễn phí của Render có thời hạn. Khi tạo database mới, cần tạo lại tài khoản chủ nhà.
- Backend không dùng được database của phiên bản v1 và sẽ báo lỗi khi khởi động. Khi đó tạo database mới, hoặc xóa file SQLite trong `data/`.

## 5. Mạch ESP32

Sơ đồ chân, thư viện cần cài và cách nạp chương trình nằm trong [firmware/README.md](firmware/README.md).

Mạch thật dùng mã `esp32-01`, mạch giả lập dùng `mock-01`, nên dữ liệu hai bên không lẫn nhau. Đổi mã đang xem tại **Dành cho người lắp đặt** ở màn hình đăng nhập, hoặc **Tài khoản → Cài đặt kỹ thuật** (chủ nhà).

## 6. Ứng dụng Android

Ứng dụng dùng chung mã nguồn với web, đóng gói bằng Capacitor. Cần Android Studio, Android SDK và Node.js.

```bash
cd frontend
npm ci
npm run build
npx cap sync android
npx cap open android
```

Trong Android Studio, chờ Gradle Sync xong, chọn điện thoại đã bật **Gỡ lỗi USB** rồi nhấn **Run**.

Tạo file APK trên Windows, sau khi đã chạy `npx cap sync android`:

```powershell
cd android
.\gradlew.bat assembleDebug
```

File APK nằm tại `frontend/android/app/build/outputs/apk/debug/app-debug.apk`.

Người được mời mở link bằng trình duyệt, hoặc bấm **Tôi có link mời** trong ứng dụng rồi dán link. Mỗi lần sửa giao diện cần chạy lại `npm run build` và `npx cap sync android` trước khi cài.

## 7. REST API

Các API cần đăng nhập nhận mã phiên trong header `Authorization: Bearer <mã phiên>`.

| Phương thức | Đường dẫn | Chức năng | Quyền |
| --- | --- | --- | --- |
| GET | `/api/health` | Kiểm tra backend và kết nối MQTT | Công khai |
| GET | `/api/auth/status` | Nhà đã có chủ nhà chưa | Công khai |
| POST | `/api/auth/setup`, `/api/auth/recover` | Tạo chủ nhà, lấy lại mật khẩu chủ nhà | Có `API_KEY` |
| POST | `/api/auth/login` | Đăng nhập | Công khai |
| POST | `/api/auth/invite`, `/api/auth/accept` | Xem và nhận lời mời | Có link mời |
| POST, PUT | `/api/auth/logout`, `/api/auth/password` | Đăng xuất, đổi mật khẩu | Đã đăng nhập |
| GET | `/api/latest` | Số đo và trạng thái mới nhất | Đã đăng nhập |
| GET | `/api/history` | Lịch sử số đo | Đã đăng nhập |
| POST | `/api/commands` | Gửi lệnh; thêm, xóa thẻ cần chủ nhà | Đã đăng nhập |
| GET | `/api/commands/{cmdId}` | Trạng thái lệnh | Đã đăng nhập |
| GET | `/api/access` | Nhật ký cửa | Đã đăng nhập |
| GET | `/api/alerts` | Danh sách cảnh báo | Đã đăng nhập |
| GET, PUT | `/api/thresholds` | Xem ngưỡng; đổi ngưỡng cần chủ nhà | Đã đăng nhập |
| GET, PUT | `/api/cards`, `/api/cards/{uid}` | Danh sách thẻ, đặt tên thẻ | Chủ nhà |
| GET, POST, DELETE | `/api/members/...` | Mời, xóa, đặt lại mật khẩu thành viên | Chủ nhà |

Ví dụ nội dung gửi tới `/api/commands` để bật đèn phòng 1:

```json
{ "target": "room1", "value": true }
```

Tham số, kiểu dữ liệu và mã lỗi: xem [docs/DATA_CONTRACT.md](docs/DATA_CONTRACT.md).

## 8. Bảo mật

- Mật khẩu được băm bằng scrypt; mã phiên và mã mời chỉ lưu bản băm. Nhập sai nhiều lần thì bị tạm khóa.
- Xóa thành viên thì mọi thiết bị của người đó bị đăng xuất ngay.
- Backend kiểm tra quyền ở từng API, không dựa vào giao diện.
- Không đưa mật khẩu MQTT, `API_KEY` hoặc `DATABASE_URL` vào mã nguồn. Các file `.env` và `secrets.h` đã nằm trong `.gitignore`.
- Không đặt thông tin bí mật vào biến `VITE_...`, vì chúng xuất hiện trong bản build của web.

## 9. Hạn chế

- Kết nối giữa mạch và broker có mã hóa TLS, nhưng firmware chưa kiểm tra chứng chỉ của broker.
- Thẻ RFID chỉ được nhận theo mã thẻ nên có thể bị sao chép.
- Mạch không lưu tạm số đo khi mất mạng, nên lịch sử sẽ trống ở khoảng đó.
- Cảnh báo chỉ hiện khi mở web hoặc ứng dụng, chưa có thông báo đẩy.

## 10. Cấu trúc thư mục

```text
IoT_PRJ/
├── firmware/              Chương trình ESP32
│   ├── esp32.ino
│   └── secrets.example.h  Mẫu cấu hình Wi-Fi, MQTT
├── src/                   Backend
│   ├── server.js          Đọc cấu hình, khởi động và tắt
│   ├── contract.js        Tên biến, topic, kiểm tra bản tin và lệnh
│   ├── mqtt.js            Nhận dữ liệu từ mạch, gửi lệnh
│   ├── alerts.js          Cảnh báo vượt ngưỡng
│   ├── auth.js            Tài khoản, phiên, lời mời, phân quyền
│   ├── api.js             REST API
│   ├── db.js              SQLite hoặc PostgreSQL
│   └── errors.js          Lỗi HTTP
├── scripts/
│   ├── broker.js          MQTT broker nội bộ
│   └── mock.js            Mạch ESP32 giả lập
├── test/                  Kiểm thử tự động
├── frontend/              Web và ứng dụng Android
│   ├── src/               Mã nguồn React
│   ├── public/            Icon, PWA
│   └── android/           Dự án Android (Capacitor)
├── docs/                  Tài liệu
├── .env.example           Mẫu cấu hình backend
└── package.json
```

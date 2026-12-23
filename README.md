# Nhà thông minh – IoT Smart Home

Hệ thống giám sát môi trường và điều khiển thiết bị nhà thông minh sử dụng ESP32, MQTT, Backend REST API, giao diện Web và ứng dụng Android.

## 1. Phân công thành viên

| Thành viên | Phụ trách |
| --- | --- |
| TV1 | Phần cứng, cảm biến, thiết bị điều khiển và Firmware ESP32. |
| TV2 | Backend, MQTT Broker, cơ sở dữ liệu, REST API và triển khai Cloud. |
| TV3 | Giao diện Web, ứng dụng Android và tích hợp REST API. |

Chuẩn dữ liệu chung: [docs/DATA_CONTRACT.md](docs/DATA_CONTRACT.md).

Backend đã triển khai: <https://iot-prj-smarthome.onrender.com>.

## 2. Kiến trúc hệ thống

```mermaid
flowchart TD
    A[ESP32 hoặc Mock] <-->|MQTT| B[MQTT Broker]
    B <-->|MQTT| C[Backend Node.js]
    C <--> D[(SQLite hoặc PostgreSQL)]
    C <-->|REST API| E[React Web]
    C <-->|REST API| F[Android App - Capacitor]
```

ESP32 gửi dữ liệu cảm biến và trạng thái thiết bị qua MQTT. Backend tiếp nhận, lưu dữ liệu, kiểm tra ngưỡng cảnh báo và cung cấp REST API. Web và Android sử dụng cùng Backend để hiển thị dữ liệu và gửi lệnh điều khiển. Backend chuyển lệnh đến thiết bị thông qua MQTT.

## 3. Backend, dữ liệu và tích hợp (TV2)

### 3.1. Chạy thử trên máy (chưa cần tài khoản Cloud)

Yêu cầu Node.js 22.13 trở lên. Tất cả lệnh trong phần này chạy tại thư mục gốc của repository.

Nếu chưa cài dependencies:

```bash
npm install
```

Nếu đã có file `.env` trỏ đến MQTT Cloud, cần đổi sang cấu hình local phù hợp với `.env.example` trước khi chạy thử local.

Mở 3 cửa sổ terminal:

**Terminal 1 – MQTT Broker nội bộ:**

```bash
npm run broker
```

**Terminal 2 – Backend:**

```bash
npm start
```

**Terminal 3 – Giả lập ESP32:**

```bash
npm run mock
```

Mở <http://localhost:3000/api/latest?deviceId=mock-01> để xem dữ liệu.

Chạy lệnh sau để kiểm thử toàn luồng:

```bash
npm test
```

### 3.2. Chuyển sang Broker Cloud (EMQX Cloud Serverless)

Theo hướng dẫn triển khai ban đầu của TV2, không dùng HiveMQ Cloud do gói Serverless miễn phí dự kiến ngừng hoạt động ngày 31/12/2026 và không cho tạo cluster mới.

1. Đăng ký tại <https://accounts.emqx.com/signup>, sau đó vào <https://cloud-intl.emqx.com/console/>.
2. Chọn **New Deployment > Serverless**, giữ **Spend Limit = 0**, chọn **Deploy** và chờ trạng thái **Running**.
3. Vào **Access Control > Authentication > Add**, tạo tài khoản riêng cho Backend và cho mạch ESP32.
4. Copy `.env.example` tại thư mục gốc thành `.env`, điền `MQTT_URL=mqtts://<Address>:8883`, username và password của Backend.
5. Nếu chạy Backend trên máy cá nhân, chạy lại `npm start` và `npm run mock` trong hai terminal riêng; không cần `npm run broker` nữa. Nếu Backend đã chạy trên Render với cùng Broker, chỉ chạy Mock khi cần giả lập thiết bị, không chạy thêm Backend local.

Hạn mức gói miễn phí theo hướng dẫn ban đầu: 1 triệu phút kết nối và 1 GB dữ liệu mỗi tháng; hết hạn mức thì deployment dừng. Kiểm tra lại chính sách của nhà cung cấp khi tạo hoặc gia hạn dịch vụ.

Gửi thông tin kết nối cho TV1 và TV3 qua tin nhắn riêng, không đưa thông tin bí mật lên GitHub:

| Thông tin | TV1 (ESP32) | TV3 (Web/App) |
| --- | --- | --- |
| Host | Address trong trang Overview của EMQX | URL Backend REST API, không cần MQTT |
| Port | `8883` (TLS, dùng `WiFiClientSecure`) | Theo URL Backend (HTTPS khi dùng Render) |
| Username / Password | Tài khoản MQTT riêng cho mạch | Không cần tài khoản MQTT |
| API Key | Không cần cho kết nối MQTT | `API_KEY` do TV2 cung cấp nếu Backend có đặt |
| Chứng chỉ CA | Tải ở trang Overview, nạp bằng `setCACert()` | Không cần cấu hình chứng chỉ MQTT |

Mock dùng mã `mock-01`, mạch thật dùng `esp32-01`, nên hai bên không lẫn dữ liệu. Muốn đổi mã của mock thì đặt `MOCK_DEVICE_ID`.

### 3.3. Deploy Backend lên Render (link cố định)

1. Chọn **New > Postgres**: Region **Singapore**, gói **Free**. Copy **Internal Database URL**.
2. Chọn **New > Web Service > Public Git Repository**: Region **Singapore**, Language **Node**, Build Command `npm install`, Start Command `npm start`, gói **Free**. Backend nằm tại thư mục gốc của repository.
3. Cấu hình biến môi trường (không đặt giá trị trong dấu nháy, không cần đặt `PORT`):

| Biến | Giá trị |
| --- | --- |
| `NODE_VERSION` | `24.24.0` (theo cấu hình của TV2) |
| `DATABASE_URL` | Internal Database URL ở bước 1 |
| `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD` | Giống cấu hình `.env` của Backend |
| `API_KEY` | Chuỗi ngẫu nhiên, bắt buộc khi triển khai theo cấu hình này |

4. Có thể dùng dịch vụ giám sát (ví dụ UptimeRobot) để gọi `https://<ten-service>.onrender.com/api/health` mỗi 5 phút, nếu phù hợp với chính sách dịch vụ. Theo hướng dẫn ban đầu, gói miễn phí tự ngủ sau 15 phút không có request; khi Backend ngủ, Backend không nghe MQTT.

Backend hiện tại: <https://iot-prj-smarthome.onrender.com>.

Kiểm tra trạng thái: <https://iot-prj-smarthome.onrender.com/api/health>.

Kiểm tra dữ liệu: <https://iot-prj-smarthome.onrender.com/api/latest>.

Lưu ý:

- Theo hướng dẫn ban đầu, PostgreSQL miễn phí hết hạn sau 30 ngày kể từ lúc tạo. TV2 cần kiểm tra chính sách và thời hạn thực tế của dịch vụ đang sử dụng.
- Nếu triển khai bằng URL repository công khai và không có tự động deploy, vào service, chọn **Manual Deploy** khi cần cập nhật Backend.
- Chỉ chạy một Backend với cùng Broker Cloud. Khi đã có bản trên Render thì không chạy thêm `npm start` với cùng Broker, tránh xử lý dữ liệu và gửi cảnh báo trùng.
- Code mới không dùng được database kiểu cũ (v1): backend sẽ dừng và báo lỗi. Khi đó tạo database mới, hoặc xóa file SQLite trong `data/`.
- Không ghi `API_KEY`, mật khẩu MQTT hoặc `DATABASE_URL` thật vào mã nguồn.
- Chỉ cần link tạm từ máy cá nhân thì có thể dùng `cloudflared tunnel --url http://localhost:3000` (cần cài cloudflared trước).
- Các thông tin về gói dịch vụ, hạn mức, giao diện quản trị và phiên bản Node.js ở trên được giữ theo hướng dẫn của TV2; cần kiểm tra lại khi triển khai mới.

## 4. Web và ứng dụng Android (TV3)

Mã nguồn Frontend được đặt trong thư mục `frontend/`, tách riêng với Backend ở thư mục gốc.

### 4.1. Công nghệ sử dụng

- React và Vite: xây dựng giao diện Web.
- Capacitor Android: đóng gói giao diện thành ứng dụng Android.
- Recharts: hiển thị biểu đồ lịch sử dữ liệu cảm biến.
- Lucide React: biểu tượng giao diện.
- REST API: giao tiếp với Backend.
- PWA (Progressive Web App): hỗ trợ cài đặt ứng dụng Web trên thiết bị tương thích.

### 4.2. Chức năng

- Giám sát nhiệt độ, độ ẩm và ánh sáng.
- Theo dõi trạng thái kết nối và trạng thái thiết bị.
- Điều khiển đèn 3 phòng, đèn ngoài trời (bật tay hoặc tự động) và cửa.
- Hiển thị biểu đồ lịch sử dữ liệu cảm biến.
- Theo dõi cảnh báo và cấu hình ngưỡng cảnh báo.
- Cấu hình địa chỉ Backend, mã thiết bị và API Key tại màn hình Kết nối.
- Đồng bộ dữ liệu và trạng thái thiết bị giữa Web và ứng dụng Android thông qua Backend chung.

### 4.3. Chạy giao diện Web

Yêu cầu: Node.js và npm (nên dùng phiên bản tương thích với cả Backend và Frontend).

Từ thư mục gốc của repository, chạy:

```bash
cd frontend
npm ci
npm run dev
```

Mở <http://localhost:5173> hoặc địa chỉ Vite hiển thị trong terminal nếu cổng mặc định đang được sử dụng.

Backend mặc định của Frontend:

```text
https://iot-prj-smarthome.onrender.com
```

Vào mục **Kết nối** trên giao diện:

1. Kiểm tra URL Backend (chỉ nhập URL gốc, không thêm `/api`).
2. Chọn mã thiết bị: `esp32-01` cho mạch thật, `mock-01` khi thử với Mock.
3. Nhập API Key do TV2 cung cấp nếu Backend yêu cầu xác thực thao tác điều khiển hoặc cập nhật ngưỡng.
4. Lưu cấu hình và kiểm tra dữ liệu tại màn hình Tổng quan.

Không cần chạy Backend local nếu đang sử dụng Backend Render.

Nếu muốn kiểm thử toàn bộ hệ thống local, chạy Backend, Broker và Mock theo mục 3.1 rồi nhập `http://localhost:3000` và mã thiết bị `mock-01` vào mục Kết nối trên Web. Backend cần cho phép request từ origin của Web nếu hai dịch vụ khác origin.

Có thể cấu hình URL mặc định bằng cách copy `frontend/.env.example` thành `frontend/.env` và chỉnh `VITE_API_BASE_URL`. Không đưa API Key thật vào biến môi trường của Vite vì các biến `VITE_` có thể xuất hiện trong bản build phía client.

Để tạo bản build Web, chạy trong thư mục `frontend/`:

```bash
npm run build
```

Kết quả build nằm trong `frontend/dist/`.

### 4.4. Chạy ứng dụng Android trên điện thoại

Yêu cầu: Android Studio, Android SDK, JDK tương thích với Gradle của project và điện thoại Android đã bật chế độ nhà phát triển, USB Debugging.

Từ thư mục gốc của repository, chạy:

```bash
cd frontend
npm ci
npm run build
npx cap sync android
npx cap open android
```

Trên điện thoại Android (ví dụ Samsung):

1. Vào **Cài đặt > Thông tin điện thoại > Thông tin phần mềm**.
2. Nhấn 7 lần vào **Số hiệu bản tạo (Build number)** để bật chế độ nhà phát triển.
3. Vào **Cài đặt > Cài đặt cho người phát triển**, bật **Gỡ lỗi USB (USB Debugging)**.
4. Kết nối điện thoại với máy tính bằng cáp USB hỗ trợ truyền dữ liệu và chấp nhận yêu cầu cho phép gỡ lỗi USB.
5. Trong Android Studio, chờ Gradle Sync hoàn tất, chọn điện thoại và nhấn **Run**.
6. Mở ứng dụng, vào mục **Kết nối**, nhập URL Backend Render và API Key nếu cần.

Sau khi cài đặt thành công, có thể ngắt cáp USB, đóng Android Studio và mở ứng dụng trực tiếp trên điện thoại. Điện thoại chỉ cần kết nối Internet nếu sử dụng Backend Render.

Nếu đã cài ứng dụng và không có thay đổi mã nguồn, không cần build hoặc cài lại khi demo.

Khi sửa code Frontend và muốn cập nhật ứng dụng Android, chạy lại trong thư mục `frontend/`:

```bash
npm run build
npx cap sync android
```

Sau đó mở Android Studio và nhấn **Run** để cài bản mới.

### 4.5. Tạo APK để cài đặt thủ công

Sau khi build Web và đồng bộ Capacitor theo mục 4.4, mở terminal PowerShell tại thư mục `frontend/` trên Windows:

```powershell
cd android
.\gradlew.bat assembleDebug
```

Nếu build thành công, file APK debug thường nằm tại:

```text
frontend/android/app/build/outputs/apk/debug/app-debug.apk
```

Có thể chuyển file APK sang điện thoại và cài đặt thủ công. Android có thể yêu cầu cho phép cài ứng dụng từ nguồn tương ứng. Chỉ cài APK được build từ mã nguồn tin cậy của nhóm.

### 4.6. REST API sử dụng trong Frontend

Thiết bị mặc định: `esp32-01`, đổi được trong mục Kết nối. Trạng thái hiện tại cập nhật mỗi 5 giây; cảnh báo và lịch sử mỗi 30 giây, để không bị Render chặn vì gọi quá dày. Màn hình Web và Android dùng chung các hàm gọi API trong `frontend/src/lib/api.js`.

| Phương thức | Endpoint | Chức năng | API Key |
| --- | --- | --- | --- |
| GET | `/api/latest?deviceId=esp32-01` | Dữ liệu và trạng thái mới nhất | Không |
| GET | `/api/history?deviceId=esp32-01&minutes=60&points=120` | Lịch sử dữ liệu cảm biến | Không |
| GET | `/api/alerts?deviceId=esp32-01&limit=50` | Danh sách cảnh báo | Không |
| GET | `/api/thresholds` | Đọc ngưỡng cảnh báo | Không |
| PUT | `/api/thresholds` | Cập nhật ngưỡng cảnh báo | Có, nếu Backend yêu cầu |
| POST | `/api/commands?deviceId=esp32-01` | Gửi lệnh điều khiển | Có, nếu Backend yêu cầu |
| GET | `/api/commands/{cmdId}` | Kiểm tra trạng thái lệnh | Không |

Ví dụ dữ liệu gửi khi bật đèn:

```json
{
  "target": "room1",
  "value": true
}
```

Các thiết bị điều khiển: `room1`, `room2`, `room3`, `outdoor`, `outdoorAuto`, `door` (tự đóng sau 5 giây).

Frontend gửi header `X-API-Key` khi gọi các API ghi dữ liệu cần xác thực. Xem [DATA_CONTRACT.md](docs/DATA_CONTRACT.md) để biết chuẩn dữ liệu chung và [Frontend README](frontend/README.md) để biết hướng dẫn chi tiết.

### 4.7. Bảo mật Frontend

- Không ghi trực tiếp API Key thật vào mã nguồn, `.env.example` hoặc bản build.
- Người dùng nhập API Key tại màn hình Kết nối. Frontend lưu Key trong phiên bằng `sessionStorage` và gửi qua header `X-API-Key` khi điều khiển thiết bị hoặc cập nhật ngưỡng.
- Không nhập mật khẩu MQTT vào Web hoặc Android.
- Sử dụng HTTPS khi kết nối Backend Render. Không gửi Key qua HTTP trên mạng không tin cậy.
- Không commit file `.env`, `node_modules/`, `dist/`, thư mục build Android, cấu hình SDK riêng của máy hoặc khóa ký ứng dụng.

API Key nhập vào trình duyệt vẫn có thể bị đọc bởi người có quyền truy cập vào phiên trình duyệt hoặc mã JavaScript chạy cùng origin. Cơ chế hiện tại phù hợp với demo học tập, chưa phải cơ chế xác thực và phân quyền hoàn chỉnh cho sản phẩm thực tế.

## 5. Hướng dẫn demo toàn hệ thống

### 5.1. Demo bằng ESP32 giả lập (Mock)

Sử dụng Backend Render và MQTT Cloud đã cấu hình bởi TV2.

1. Kiểm tra Backend tại <https://iot-prj-smarthome.onrender.com/api/health>. Nếu Backend đang ngủ, chờ dịch vụ khởi động lại.
2. Đảm bảo file `.env` tại thư mục gốc có cấu hình MQTT Cloud phù hợp do TV2 cung cấp. Không đưa file này lên GitHub.
3. Tại thư mục gốc, cài dependencies nếu chưa có, sau đó chạy Mock:

```bash
npm ci
npm run mock
```

4. Mở terminal khác tại thư mục gốc, chạy Web:

```bash
cd frontend
npm ci
npm run dev
```

5. Mở Web tại địa chỉ Vite hiển thị và mở ứng dụng Android đã cài trên điện thoại.
6. Kiểm tra cả hai cùng kết nối Backend Render, cùng mã thiết bị `mock-01`, nhập API Key nếu cần điều khiển.
7. Kiểm tra dữ liệu cảm biến, trạng thái thiết bị, biểu đồ, cảnh báo và chức năng điều khiển.
8. Thử bật/tắt đèn hoặc mở cửa từ Web, sau đó quan sát trạng thái trên Android; tiếp tục thử theo chiều ngược lại.

Trong chế độ này không cần chạy `npm run broker` hoặc `npm start` trên máy cá nhân. Mỗi lúc chỉ một người chạy Mock.

### 5.2. Demo bằng ESP32 thật

1. Đổi mã thiết bị trong mục Kết nối về `esp32-01` nếu trước đó dùng Mock.
2. Cấp nguồn cho ESP32, kiểm tra kết nối Wi-Fi và MQTT Cloud.
3. Kiểm tra Backend Render đang hoạt động và có dữ liệu từ ESP32.
4. Chạy Web theo mục 4.3 và mở ứng dụng Android trên điện thoại.
5. Kiểm tra giá trị cảm biến và trạng thái thiết bị trên cả hai giao diện.
6. Gửi lệnh điều khiển từ Web hoặc Android, quan sát thiết bị thật và trạng thái phản hồi trên giao diện còn lại.
7. Kiểm tra lịch sử dữ liệu và cảnh báo nếu có điều kiện phát sinh cảnh báo phù hợp.

Không chạy thêm Backend local với cùng MQTT Broker Cloud.

### 5.3. Các thành phần cần bật khi demo

| Thành phần | Demo Mock | Demo ESP32 thật |
| --- | --- | --- |
| MQTT Cloud | Có | Có |
| Backend Render | Có | Có |
| PostgreSQL trên Render (nếu đã cấu hình) | Có | Có |
| Script `npm run mock` | Có | Không |
| ESP32 thật | Không | Có |
| Web (`npm run dev`) | Có | Có |
| Ứng dụng Android đã cài | Có | Có |
| Backend local (`npm start`) | Không | Không |
| Broker local (`npm run broker`) | Không | Không |
| Android Studio / USB | Không cần nếu app đã cài | Không cần nếu app đã cài |

## 6. Cấu trúc repository

```text
IoT_PRJ/
├── docs/
│   └── DATA_CONTRACT.md
├── scripts/
│   ├── mock.js
│   └── broker.js
├── src/
│   ├── contract.js
│   ├── mqtt.js
│   ├── alerts.js
│   ├── api.js
│   └── db.js
├── test/
├── firmware/
├── frontend/
│   ├── android/
│   ├── public/
│   ├── src/
│   │   ├── lib/
│   │   │   └── api.js
│   │   ├── App.jsx
│   │   ├── App.css
│   │   ├── index.css
│   │   └── main.jsx
│   ├── .env.example
│   ├── .gitignore
│   ├── capacitor.config.json
│   ├── package.json
│   ├── package-lock.json
│   ├── vite.config.js
│   └── README.md
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
└── README.md
```

Các file và thư mục chính:

| File / Thư mục | Vai trò |
| --- | --- |
| `docs/DATA_CONTRACT.md` | Chuẩn dữ liệu và giao tiếp chung giữa các thành viên |
| `src/contract.js` | Tên biến, topic và ngưỡng mặc định |
| `src/mqtt.js` | Nghe Broker, lưu DB và gửi lệnh |
| `src/alerts.js` | Kiểm tra ngưỡng cảnh báo |
| `src/api.js` | REST API |
| `src/db.js` | SQLite trên máy, PostgreSQL khi có `DATABASE_URL` |
| `scripts/mock.js` | Giả lập mạch ESP32 |
| `scripts/broker.js` | Broker nội bộ để phát triển |
| `test/` | Kiểm thử Backend |
| `firmware/` | Code ESP32 của TV1 |
| `frontend/` | Mã nguồn Web và Android |
| `frontend/src/App.jsx` | Giao diện và logic ứng dụng |
| `frontend/src/App.css` | Thiết kế giao diện |
| `frontend/src/lib/api.js` | Giao tiếp với Backend REST API |
| `frontend/public/` | Tài nguyên tĩnh và PWA |
| `frontend/android/` | Native Android Project |
| `frontend/capacitor.config.json` | Cấu hình Capacitor |
| `frontend/.env.example` | Cấu hình URL Backend mẫu |
| `frontend/README.md` | Hướng dẫn chi tiết Frontend |

## 7. Quy trình làm việc nhóm với Git

Mỗi thành viên phát triển trên nhánh riêng để tránh ảnh hưởng đến nhánh `main` khi các thành viên khác đang làm việc.

Nhánh bàn giao Web và Android của TV3: `feature/member-3-frontend`.

Để lấy nhánh Frontend về máy khi đã clone repository:

```bash
git fetch origin
git switch feature/member-3-frontend
```

Nếu chưa có repository trên máy:

```bash
git clone -b feature/member-3-frontend https://github.com/NgHuanLHd/IoT_PRJ.git
cd IoT_PRJ
```

Sau khi sửa Frontend, kiểm tra trạng thái và commit đúng thư mục cần cập nhật:

```bash
git status
git add frontend
git diff --cached --stat
git commit -m "fix(frontend): update web and Android application"
git push
```

Chỉ merge vào `main` sau khi các thành viên thống nhất và kiểm tra tích hợp. Không đưa thông tin bí mật, dependencies đã cài đặt hoặc bản build lên GitHub.

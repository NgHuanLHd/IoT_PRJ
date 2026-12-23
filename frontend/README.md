# Nhà thông minh — web và Android

Giao diện web và app Android dùng chung mã nguồn React, đã ghép theo [Data Contract của backend TV2](https://github.com/NgHuanLHd/IoT_PRJ/blob/main/docs/DATA_CONTRACT.md): nhiệt độ, độ ẩm, ánh sáng; công tắc đèn 3 phòng, đèn ngoài trời, cửa; biểu đồ, cảnh báo và đổi ngưỡng. App mặc định kết nối địa chỉ Render do TV2 cung cấp; ở màn hình đăng nhập, mở **Dành cho người lắp đặt → Xem bản demo** để chạy với dữ liệu giả.

## Chạy web trên máy tính

```bash
npm install
npm run dev
```

Mở địa chỉ hiện trong terminal, thường là `http://localhost:5173`. Muốn mở web trên điện thoại trong cùng Wi-Fi, chạy `npm run dev -- --host 0.0.0.0` rồi dùng địa chỉ IP của máy tính và cổng 5173. Bản web build nằm trong `dist/` sau khi chạy `npm run build`; có thể đưa toàn bộ thư mục này lên dịch vụ lưu trữ web tĩnh. Với Vercel/Netlify, dùng thư mục gốc của dự án, lệnh build `npm run build`, output `dist`.

Web build có PWA (manifest, icon, service worker). Sau khi đưa lên HTTPS, dùng lệnh **Cài đặt ứng dụng** hoặc **Thêm vào màn hình chính** trong trình duyệt điện thoại. PWA lưu giao diện để mở được khi mất mạng, nhưng số liệu và điều khiển vẫn cần backend. APK Android là lựa chọn khác nếu cần file cài đặt trực tiếp.

## Sửa lỗi Android Studio: “No matching variant of project :capacitor-android”

Gói zip **không chứa `node_modules`**. Android Gradle trỏ đến `../node_modules/@capacitor/android/capacitor`, nên mở mỗi thư mục `android` rồi bấm Run sẽ gây lỗi trên. Không cần cập nhật Gradle để sửa lỗi này.

Trên Windows, giải nén **toàn bộ** zip, cài Node.js nếu máy chưa có, rồi nhấp đúp `setup-windows.bat` ngay trong thư mục có `package.json` và `android`. Hoặc mở PowerShell/CMD **tại thư mục gốc** và chạy:

```bat
npm ci
npm run build
npx cap sync android
```

Sau đó trong Android Studio, mở **thư mục `android`** của dự án vừa chuẩn bị, chọn **File > Sync Project with Gradle Files**, chờ tải Gradle/SDK xong và bấm **Run ▶** khi Samsung đã được chọn. Nếu trước đó đã mở đúng thư mục, có thể giữ nguyên Android Studio và bấm Sync sau khi script chạy xong. Kiểm tra có tệp `node_modules/@capacitor/android/capacitor/build.gradle` ở thư mục gốc; nếu chưa có, `npm ci` chưa chạy thành công hoặc bạn chạy sai thư mục.

## Tạo file APK debug

```bash
npm ci
npm run build
npx cap sync android
npx cap open android
```

Trong Android Studio chọn **Build > Build Bundle(s) / APK(s) > Build APK(s)**. File APK nằm tại `android/app/build/outputs/apk/debug/app-debug.apk`. Sau mỗi lần sửa giao diện, chạy `npm run build` và `npx cap sync android` tại **thư mục gốc**, rồi build lại APK. Có thể chạy `cd android` và `gradlew.bat assembleDebug` khi SDK/JDK đã sẵn sàng.

## Ghép backend của thành viên 2

Tải [repo backend](https://github.com/NgHuanLHd/IoT_PRJ) và chạy theo README của repo đó. Khi chưa có mạch, backend mở ba terminal: `npm run broker`, `npm start`, `npm run mock` (sau khi `npm install`). Kiểm tra `http://localhost:3000/api/health` có `mqttConnected: true`, rồi đổi mã thiết bị thành `mock-01` trong phần **Dành cho người lắp đặt**. Khi dùng ESP32 thật thì đổi mã về `esp32-01`.

App đã điền sẵn URL gốc `https://iot-prj-smarthome.onrender.com` do TV2 cung cấp. Mở **Dành cho người lắp đặt** ở màn hình đăng nhập để thay địa chỉ khi cần (ví dụ `http://localhost:3000` nếu web và backend chạy cùng máy), rồi bấm **Lưu và kết nối**. Không thêm `/api/latest` vào URL. Có thể đặt `VITE_API_BASE_URL` trong `.env` trước khi build; URL nhập trong app được lưu trên thiết bị và có thể thay đổi mà không cần build lại.

Người dùng đăng nhập bằng tên và mật khẩu. App lưu mã phiên trong `localStorage` và gửi header `Authorization: Bearer`. Lần đầu, màn hình **Tạo tài khoản chủ nhà** cần API key do TV2 giữ; app không lưu key này. **Không có key trong mã nguồn, file `.env.example` hoặc bản build.** Link mời có dạng `https://<web>/#invite=<mã>`; trong app Android, link được tạo theo `VITE_WEB_URL`. Không nhập mật khẩu MQTT ở đây.

App đọc `GET /api/latest` (`telemetry`, `state`, `online`) mỗi 5 giây; `/api/alerts` và `/api/thresholds` mỗi 30 giây; `/api/history` mỗi 30 giây (khoảng 1 giờ) hoặc 5 phút (24 giờ, 7 ngày) khi đang mở màn hình Lịch sử; `/api/access` mỗi 10 giây khi đang mở Nhật ký. Không nên gọi dày hơn vì Render có thể chặn (lỗi 429). Màn hình **Cảnh báo** liệt kê cảnh báo và cho phép xem/sửa giới hạn min/max; để trống là `null` (không kiểm tra ngưỡng đó). Khi bật/tắt thiết bị, app gửi `POST /api/commands`, nhận `cmdId`, hỏi `GET /api/commands/:cmdId` cho đến khi mạch xác nhận `done` hoặc lệnh `timeout`. Công tắc chỉ thay trạng thái khi backend đã nhận state thật của mạch. App chưa có nút chọn riêng từng chế độ (`mode`), chỉ hiện chế độ đang dùng; ba kịch bản đã đổi chế độ giúp người dùng.

**Android:** `localhost` trên điện thoại không trỏ về máy tính chạy backend. Dùng URL HTTPS Render mặc định hoặc URL HTTPS khác do TV2 cung cấp. Để giao diện web đã đưa lên HTTPS gọi được backend, URL backend cũng phải là HTTPS. Khi TV2 chưa bật script mô phỏng, `online: false` là bình thường; liên hệ TV2 để bật script trước lúc demo. Web/app hiển thị mất kết nối khi backend không nhận dữ liệu từ mạch hoặc API không liên lạc được quá 15 giây.

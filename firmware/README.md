# Tài liệu Kỹ thuật Firmware ESP32 & Hướng dẫn Tích hợp Backend / Web App

Tài liệu này mô tả toàn bộ chức năng của mạch **ESP32 SmartHome (`firmware/esp32.ino`)**, chuẩn dữ liệu MQTT mà ESP32 gửi/nhận, danh sách các điểm **đội Backend (TV2)** cần cập nhật để khớp 100% với phần cứng thực tế, và hướng dẫn API/UI để **đội Web App (TV3)** xây dựng giao diện điều khiển.

---

## 1. Sơ đồ chân & Các chức năng của ESP32

### 1.1. Sơ đồ chân phần cứng (GPIO Pinout)

| Linh kiện | Giao tiếp | Chân ESP32 (GPIO) | Vai trò |
|---|---|---|---|
| **DHT22** | 1-Wire Digital | `GPIO 4` | Cảm biến nhiệt độ (°C) và độ ẩm không khí (%) |
| **LDR Module** | Analog (`ADC1_CH6`) | `GPIO 34` | Cảm biến cường độ ánh sáng môi trường (`0–100%`) |
| **MFRC522 RFID** | SPI | `SS=5`, `RST=27`, `SCK=18`, `MISO=19`, `MOSI=23` | Đầu đọc thẻ từ RFID mở cửa thông minh |
| **Servo SG90** | PWM (50Hz) | `GPIO 13` | Cơ cấu đóng/mở khóa cửa (`0°` = đóng, `90°` = mở) |
| **LCD 16x2 I2C** | I2C (`0x27`) | `SDA=21`, `SCL=22` | Hiển thị thông số cảm biến, trạng thái mạng và thông báo sự kiện |
| **LED Ngoài trời** | Digital Output | `GPIO 26` | Đèn sân/ngoài trời (`outdoor`), hỗ trợ tự động theo ánh sáng |
| **LED Phòng 1** | Digital Output | `GPIO 25` | Đèn chiếu sáng phòng 1 (`room1`) |
| **LED Phòng 2** | Digital Output | `GPIO 33` | Đèn chiếu sáng phòng 2 (`room2`) |
| **LED Phòng 3** | Digital Output | `GPIO 32` | Đèn chiếu sáng phòng 3 (`room3`) |
| **Nút Phòng 1, 2, 3** | `INPUT_PULLUP` | `GPIO 14`, `16`, `17` | Công tắc vật lý bật/tắt tại chỗ đèn Phòng 1, 2, 3 (chống dội 40ms) |
| **Nút Cửa / Hệ thống** | `INPUT_PULLUP` | `GPIO 15` | Nhấn nhanh: đóng/mở cửa; Giữ `3s`: mở Wi-Fi Portal; Giữ `8s`: Factory Reset |

> **Lưu ý phần cứng:** `GPIO 34` thuộc khối `ADC1` nên hoạt động ổn định song song với Wi-Fi (không bị xung đột như `ADC2`).

---

### 1.2. Chi tiết các chức năng trên Firmware

1. **Giám sát môi trường & Tự phát hiện lỗi cảm biến:**
   - **DHT22:** Đọc mỗi `2 giây` (đúng chuẩn phần cứng DHT22). Nếu cảm biến bị rút dây hoặc lỗi đọc 2 lần liên tiếp, firmware đánh dấu lỗi và gửi `"temperature": null, "humidity": null` trong gói `telemetry` (thay vì gửi `0.0` gây sai lệch biểu đồ/cảnh báo), đồng thời hiển thị `T: --.-C H: --%` trên LCD.
   - **Cảm biến ánh sáng LDR:** Lấy trung bình 8 mẫu ADC 12-bit mỗi `500ms`, quy đổi ra phần trăm độ sáng `light` (`0–100%`, trời càng sáng số càng cao).
   - **Chẩn đoán thiết bị:** Gửi kèm cường độ sóng Wi-Fi `rssi` (dBm), thời gian chạy `uptime_s` (giây) và bộ nhớ trống `free_heap` (bytes) mỗi `3 giây`.

2. **Đèn ngoài trời tự động có trễ (Hysteresis):**
   - Khi `outdoorAuto = true`, ESP32 tự động **bật** đèn ngoài trời (`outdoor = true`) khi `light < 40%` và tự động **tắt** (`outdoor = false`) khi `light > 50%`.
   - Khoảng trễ `40%–50%` giúp đèn không bị nhấp nháy liên tục lúc chập tối hoặc có mây che.
   - Khi người dùng gửi lệnh bật/tắt `outdoor` thủ công (`true`/`false`), `outdoorAuto` sẽ tự tắt (`false`) để nhường quyền cho người dùng; có thể bật lại qua `outdoorAuto: true` hoặc gửi `outdoor: "AUTO"`.

3. **Điều khiển cửa Servo an toàn:**
   - **Tự ngắt xung chống rung/nóng:** Sau khi quay Servo tới góc mở (`90°`) hoặc đóng (`0°`) được `700ms`, firmware tự gọi `servoDoor.detach()` để ngắt xung PWM, bảo vệ Servo SG90 khi chạy 24/7.
   - **Tự động đóng cửa sau 5 giây:** Mọi thao tác mở cửa (quẹt thẻ RFID, nút bấm vật lý, lệnh từ Web App, hoặc kịch bản `welcome_home`) đều tự động đóng lại sau `5 giây`, cập nhật `state` (`"door": false`) và gửi sự kiện `AUTO_CLOSE` về Backend. Khi mất điện cấp lại, cửa luôn ở trạng thái đóng an toàn.

4. **Kiểm soát ra vào bằng thẻ từ RFID (MFRC522):**
   - Danh sách trắng (whitelist) lưu tối đa **10 thẻ** trong bộ nhớ NVS Flash (không mất khi tắt nguồn). Khởi tạo lần đầu có sẵn 2 thẻ mẫu cho Wokwi: `"01020304"` và `"11223344"`.
   - **Quẹt thẻ hợp lệ:** Mở cửa 5 giây, phát sự kiện `RFID_GRANTED` kèm mã UID. Nếu nhà đang ở chế độ `"away"` (vắng nhà), hệ thống tự động chuyển về `"home"` và kích hoạt lại `outdoorAuto = true`.
   - **Chống dò thẻ (Anti-Bruteforce Lockout):** Quẹt thẻ lạ phát sự kiện `RFID_DENIED`. Nếu quẹt sai **3 lần liên tiếp**, đầu đọc RFID tự khóa trong **15 giây** và phát cảnh báo `RFID_LOCKOUT`.
   - **Tự phục hồi phần cứng:** Mỗi `15 giây` kiểm tra thanh ghi `VersionReg` của MFRC522; nếu nhiễu nguồn làm treo chip SPI thì tự động `PCD_Init()` lại.
   - **Quản lý thẻ từ xa & cục bộ:** Hỗ trợ thêm/xóa thẻ ngay từ Web App/Backend qua lệnh MQTT (`rfidAdd`, `rfidRemove`) hoặc qua cổng Serial (`CARD ADD <uid>`, `CARD DEL <uid>`, `CARD LIST`). Danh sách thẻ hiện có được đồng bộ trực tiếp trong trường `rfidCards` của gói `state`.

5. **Chế độ hệ thống (`mode`) & Kịch bản thông minh (`scene`):**
   - **4 Chế độ (`mode`):**
     - `"home"` / `"auto"`: Tự động bật `outdoorAuto = true` và đánh giá ngay độ sáng hiện tại.
     - `"away"` / `"manual"`: Tắt điều khiển đèn ngoài trời tự động (`outdoorAuto = false`).
   - **3 Kịch bản (`scene`) + trạng thái `"none"`:**

     | Kịch bản (`scene`) | Phòng 1 | Phòng 2 | Phòng 3 | Đèn ngoài trời | `outdoorAuto` | Cửa (`door`) | Chế độ (`mode`) |
     |---|---|---|---|---|---|---|---|
     | `"leave_home"` (Rời nhà) | Tắt | Tắt | Tắt | Tắt | `false` | Đóng | `"away"` |
     | `"welcome_home"` (Về nhà) | **Bật** | *(giữ nguyên)* | *(giữ nguyên)* | Theo ánh sáng | `true` | **Mở 5s** | `"home"` |
     | `"night"` (Đi ngủ / Ban đêm) | Tắt | Tắt | Tắt | Theo ánh sáng | `true` | Đóng | `"home"` |

   - Khi người dùng bấm công tắc vật lý hoặc điều khiển lẻ từng thiết bị trên App, `scene` tự chuyển về `"none"` để giao diện phản ánh đúng thực tế.

6. **Lưu trữ NVS, Captive Portal Wi-Fi & Tự phục hồi:**
   - Trạng thái các đèn, `outdoorAuto`, `mode`, `scene`, cấu hình Wi-Fi/MQTT/DeviceID và danh sách thẻ RFID đều lưu vào NVS Flash.
   - **Captive Portal:** Nếu chưa có SSID, kết nối Wi-Fi thất bại 5 lần, hoặc nhấn giữ nút `DOOR` 3 giây, ESP32 phát Wi-Fi AP `SmartHome-Setup` (mật khẩu `smarthome2026`, địa chỉ `http://192.168.4.1`, mã PIN lưu cấu hình mặc định `admin2026`). Khi có điện thoại đang kết nối vào AP cài đặt, ESP32 tạm dừng quét kênh STA để không làm rớt trang cấu hình.
   - **Tự chọn TLS hoặc TCP theo cổng MQTT:** Cổng `8883`/`8884` tự chạy `WiFiClientSecure` (TLS cho EMQX Cloud Serverless); các cổng như `1883` tự chạy `WiFiClient` thường (tiện test với `npm run broker` trên máy tính).
   - **Hardware Watchdog 25 giây:** Tự khởi động lại mạch nếu vòng lặp bị treo cứng.

7. **Tập lệnh Serial CLI (115200 baud):**
   - `INFO` — Xem toàn bộ trạng thái mạng, cảm biến, thiết bị, số thẻ RFID và RAM trống.
   - `WIFI <ssid> <pass>` — Đổi nhanh Wi-Fi và khởi động lại.
   - `MQTT <host> <port> [user] [pass]` — Đổi MQTT broker (ví dụ `192.168.1.10 1883` hoặc EMQX `8883`).
   - `DEVICE <deviceId>` — Đổi mã thiết bị (mặc định `esp32-01`).
   - `CARD LIST` | `CARD ADD <hex_uid>` | `CARD DEL <hex_uid>` — Quản lý thẻ RFID.
   - `PORTAL` — Bật ngay Wi-Fi Captive Portal.
   - `RESET` — Xóa trắng NVS về mặc định xuất xưởng.

---

## 2. Schema MQTT ESP32 Gửi và Nhận

- **Mã thiết bị mặc định (`<deviceId>`):** `esp32-01`
- **Định dạng mọi bản tin:** Chuỗi **JSON UTF-8**
- **Thời gian (`ts`):** ESP32 không gửi timestamp; Backend tự gắn `Date.now()` (mili-giây) khi nhận bản tin.

### 2.1. Tổng hợp các MQTT Topics

| Topic | Chiều dữ liệu | QoS | Retain | Khi nào gửi / nhận |
|---|---|---|---|---|
| `smarthome/<deviceId>/status` | ESP32 → Backend | `1` (LWT) | **Có** | Gửi `{"online":true}` ngay khi kết nối; Broker tự phát Last Will `{"online":false}` khi mất điện/mạng |
| `smarthome/<deviceId>/telemetry` | ESP32 → Backend | `0` | Không | Khi vừa kết nối MQTT và định kỳ mỗi **3 giây** |
| `smarthome/<deviceId>/state` | ESP32 → Backend | `0` | **Có** | Khi vừa kết nối, sau mỗi lệnh MQTT (kèm `cmdId`), hoặc khi thay đổi cục bộ (nút bấm, RFID, tự đóng cửa, tự bật đèn sân) |
| `smarthome/<deviceId>/access` | ESP32 → Backend | `0` | Không | Tức thời khi có sự kiện quẹt thẻ RFID, mở/đóng cửa, khóa đầu đọc hoặc lỗi xác thực |
| `smarthome/<deviceId>/command` | Backend → ESP32 | `1` | **Không** | Khi người dùng thao tác trên Web App qua `POST /api/commands` |

---

### 2.2. Chi tiết Schema ESP32 GỬI LÊN (`Publish`)

#### A. `smarthome/<deviceId>/status` (Retained)
Khi online:
```json
{"online": true}
```
Khi mất kết nối / rút điện (Last Will do Broker phát):
```json
{"online": false}
```

#### B. `smarthome/<deviceId>/telemetry` (Mỗi 3 giây)
Khi cảm biến hoạt động bình thường:
```json
{
  "temperature": 28.5,
  "humidity": 65.2,
  "light": 62,
  "rssi": -54,
  "uptime_s": 360,
  "free_heap": 208640
}
```
Khi cảm biến DHT22 bị lỗi / đứt dây (`light` và thông số hệ thống vẫn gửi bình thường):
```json
{
  "temperature": null,
  "humidity": null,
  "light": 62,
  "rssi": -54,
  "uptime_s": 363,
  "free_heap": 208640
}
```

| Trường | Kiểu dữ liệu | Đơn vị / Ý nghĩa |
|---|---|---|
| `temperature` | `number \| null` | Nhiệt độ môi trường (°C), làm tròn 0.1°C; `null` nếu lỗi DHT22 |
| `humidity` | `number \| null` | Độ ẩm tương đối (%), làm tròn 0.1%; `null` nếu lỗi DHT22 |
| `light` | ` integer` (`0..100`) | Độ sáng môi trường (%), `0` = tối hoàn toàn, `100` = sáng mạnh |
| `rssi` | `integer` | Cường độ sóng Wi-Fi (dBm), ví dụ `-45` (mạnh) đến `-85` (yếu) |
| `uptime_s` | `integer` | Số giây ESP32 đã chạy liên tục kể từ lần khởi động gần nhất |
| `free_heap` | `integer` | Dung lượng RAM trống của ESP32 (bytes) |

#### C. `smarthome/<deviceId>/state` (Retained)
Gửi trạng thái thực tế của toàn bộ thiết bị trên mạch. Trường `"cmdId"` **chỉ xuất hiện** khi bản tin này là phản hồi xác nhận cho một lệnh từ `smarthome/<deviceId>/command`:
```json
{
  "outdoor": false,
  "outdoorAuto": true,
  "room1": true,
  "room2": false,
  "room3": false,
  "door": false,
  "mode": "home",
  "scene": "none",
  "rfidCards": ["01020304", "11223344"],
  "cmdId": "3f0c9a1e"
}
```

| Trường | Kiểu dữ liệu | Giá trị hợp lệ | Ý nghĩa |
|---|---|---|---|
| `outdoor` | `boolean` | `true` / `false` | Trạng thái thật của đèn ngoài trời (`true` = sáng) |
| `outdoorAuto` | `boolean` | `true` / `false` | Chế độ tự động bật/tắt đèn ngoài trời theo cảm biến ánh sáng |
| `room1` | `boolean` | `true` / `false` | Đèn phòng 1 |
| `room2` | `boolean` | `true` / `false` | Đèn phòng 2 |
| `room3` | `boolean` | `true` / `false` | Đèn phòng 3 |
| `door` | `boolean` | `true` / `false` | Trạng thái cửa (`true` = đang mở, `false` = đã đóng) |
| `mode` | `string` | `"home"`, `"away"`, `"manual"`, `"auto"` | Chế độ vận hành hiện tại của nhà |
| `scene` | `string` | `"none"`, `"leave_home"`, `"welcome_home"`, `"night"` | Kịch bản đang kích hoạt (`"none"` nếu đã chỉnh tay) |
| `rfidCards` | `string[]` | Mảng tối đa 10 chuỗi Hex in hoa | Danh sách mã UID thẻ từ RFID đang được cấp quyền trong NVS |
| `cmdId` | `string` *(tùy chọn)* | Ví dụ `"3f0c9a1e"` | Mã lệnh vừa thực thi xong để Backend đánh dấu lệnh `done` |

#### D. `smarthome/<deviceId>/access` (Sự kiện an ninh & ra vào)
```json
{
  "event": "RFID_GRANTED",
  "detail": "01020304",
  "door": true,
  "mode": "home"
}
```

Danh sách tất cả giá trị `event`:

| Mã `event` | `detail` đi kèm | Ý nghĩa |
|---|---|---|
| `RFID_GRANTED` | Mã UID thẻ (VD `"01020304"`) | Quẹt thẻ hợp lệ → mở cửa 5s (nếu đang `"away"` thì chuyển về `"home"`) |
| `RFID_DENIED` | Mã UID thẻ lạ | Cảnh báo quẹt thẻ không có trong danh sách cấp quyền |
| `RFID_LOCKOUT` | Mã UID thẻ sai lần thứ 3 | Quẹt sai 3 lần liên tiếp → khóa đầu đọc RFID trong 15 giây |
| `RFID_CARD_ADDED` | Mã UID thẻ vừa thêm | Thêm thẻ RFID mới thành công |
| `RFID_CARD_REMOVED` | Mã UID thẻ vừa xóa | Xóa thẻ RFID thành công |
| `REMOTE_OPEN` | `"MQTT"` | Mở cửa từ xa qua Web App / MQTT |
| `REMOTE_CLOSE` | `"MQTT"` | Đóng cửa từ xa qua Web App / MQTT |
| `LOCAL_OPEN` | `"BUTTON"` | Mở cửa bằng nút bấm vật lý trong nhà |
| `LOCAL_CLOSE` | `"BUTTON"` | Đóng cửa bằng nút bấm vật lý trong nhà |
| `SCENE_OPEN` | `"welcome_home"` | Mở cửa thông qua kịch bản Về nhà |
| `AUTO_CLOSE` | `"TIMER_5S"` | Cửa tự động đóng lại sau 5 giây |
| `CMD_AUTH_FAIL` | `"INVALID_TOKEN"` | Lệnh MQTT gửi kèm `token` sai bị từ chối |

---

### 2.3. Chi tiết Schema ESP32 NHẬN (`Subscribe` trên `smarthome/<deviceId>/command`)

Payload JSON chuẩn Backend gửi xuống ESP32:
```json
{
  "cmdId": "3f0c9a1e",
  "target": "room1",
  "value": true
}
```

> **Ghi chú về xác thực lệnh (`token`):** Mặc định firmware đặt `REQUIRE_CMD_TOKEN = 0` để tương thích trực tiếp với Backend hiện tại (vì kết nối MQTT tới EMQX Cloud đã mã hóa TLS 8883 và xác thực bằng tài khoản riêng, còn REST API đã có `X-API-Key`). Nếu payload có gửi kèm trường `"token"`, ESP32 vẫn kiểm tra khớp với `cmdToken`; nếu muốn bắt buộc mọi lệnh MQTT phải có `"token"`, đổi `#define REQUIRE_CMD_TOKEN 1` trong `esp32.ino`.

Bảng tất cả các lệnh `target` mà ESP32 hỗ trợ:

| `target` | Kiểu `value` chuẩn từ Backend | Các giá trị hợp lệ | Hành động của ESP32 |
|---|---|---|---|
| `"outdoor"` | `boolean` *(hoặc `"AUTO"`)* | `true`, `false` *(chấp nhận thêm `"AUTO"`)* | Bật/tắt đèn ngoài trời thủ công và đặt `outdoorAuto = false` (nếu gửi `"AUTO"` thì bật `outdoorAuto = true`) |
| `"outdoorAuto"` | `boolean` | `true`, `false` | Bật/tắt chế độ tự động điều khiển đèn ngoài trời theo cảm biến LDR |
| `"room1"` | `boolean` | `true`, `false` | Bật/tắt đèn phòng 1 |
| `"room2"` | `boolean` | `true`, `false` | Bật/tắt đèn phòng 2 |
| `"room3"` | `boolean` | `true`, `false` | Bật/tắt đèn phòng 3 |
| `"door"` | `boolean` | `true`, `false` | `true` = Mở cửa (tự đóng sau 5s), `false` = Đóng cửa ngay |
| `"mode"` | `string` | `"home"`, `"away"`, `"manual"`, `"auto"` | Chuyển chế độ hoạt động của hệ thống |
| `"scene"` | `string` | `"leave_home"`, `"welcome_home"`, `"night"`, `"none"` | Kích hoạt kịch bản thông minh |
| `"rfidAdd"` | `string` | Chuỗi Hex 4–20 ký tự chẵn (VD `"A1B2C3D4"`) | Thêm thẻ RFID vào NVS (tối đa 10 thẻ, không trùng) |
| `"rfidRemove"` | `string` | Chuỗi Hex 4–20 ký tự chẵn (VD `"A1B2C3D4"`) | Xóa thẻ RFID khỏi NVS |

**Quy tắc phản hồi (`ACK`):**
- Nếu lệnh **hợp lệ** và thực thi thành công: ESP32 lập tức publish bản tin `smarthome/<deviceId>/state` kèm `"cmdId"` nhận được → Backend cập nhật lệnh sang `"done"`.
- Nếu lệnh **sai cú pháp / sai `target` / sai kiểu `value` / thêm thẻ trùng hoặc quá 10 thẻ / xóa thẻ không tồn tại**: ESP32 bỏ qua và **không** gửi ACK `cmdId` (nên Backend cần validate đầu vào ở `POST /api/commands` trước khi gửi MQTT).

---

## 3. Các điều Đội Backend (TV2) cần sửa

Hiện tại Backend (`src/*`) đang viết theo mẫu giả định ban đầu (`lamp, fan, door, buzzer` và `temperature, humidity, gas, lux, motion`), trong khi mạch ESP32 thực tế có **4 đèn (`outdoor`, `room1`, `room2`, `room3`) + chế độ `outdoorAuto`, cửa `door`, `mode`, `scene`, đầu đọc thẻ `RFID`, cảm biến `temperature`, `humidity`, `light` (%)** và không có quạt/còi/cảm biến gas/PIR.

Firmware ESP32 đã được chuẩn hóa sang đúng cấu trúc topic `smarthome/<deviceId>/<kind>`, đúng cơ chế `status` LWT `{"online": true/false}` và đúng cơ chế xác nhận `cmdId` của Backend. Đội Backend chỉ cần cập nhật **4 file trong `src/`** (và cập nhật `mock.js` / `e2e.test.js` + `.gitignore`) theo hướng dẫn dưới đây:

### 3.1. Thêm `firmware/secrets.h` vào `.gitignore`
Mở `.gitignore` ở thư mục gốc và thêm dòng sau để tránh lộ mật khẩu EMQX Cloud lên GitHub:
```gitignore
firmware/secrets.h
```

### 3.2. Cập nhật `src/contract.js`
Thay danh sách cảm biến, thiết bị và hàm validate lệnh cho khớp với phần cứng ESP32:

```js
export const NUMERIC_SENSORS = ['temperature', 'humidity', 'light'];
export const DIAG_METRICS = ['rssi', 'uptime_s', 'free_heap'];

export const BOOL_ACTUATORS = ['outdoor', 'outdoorAuto', 'room1', 'room2', 'room3', 'door'];
export const MODES = ['home', 'away', 'manual', 'auto'];
export const SCENES = ['none', 'leave_home', 'welcome_home', 'night'];

export const TOPIC_ROOT = 'smarthome';
export const topic = (deviceId, kind) => `${TOPIC_ROOT}/${deviceId}/${kind}`;

export function parseTopic(name) {
  const [root, deviceId, kind, ...rest] = name.split('/');
  return root === TOPIC_ROOT && deviceId && kind && !rest.length ? { deviceId, kind } : null;
}

export const DEFAULT_THRESHOLDS = {
  temperature: { min: null, max: 35 },
  humidity: { min: null, max: 85 },
  light: { min: null, max: null }, // 0 - 100 (%)
};

export const HYSTERESIS = { temperature: 0.5, humidity: 2, light: 5 };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isHexUid = (v) => typeof v === 'string' && /^[0-9a-fA-F]{4,20}$/.test(v.trim()) && v.trim().length % 2 === 0;

export function parseTelemetry(data) {
  if (!isObject(data)) return null;
  const out = {};
  for (const k of NUMERIC_SENSORS) out[k] = Number.isFinite(data[k]) ? data[k] : null;
  const hasSensor = Object.values(out).some((v) => v !== null);
  for (const k of DIAG_METRICS) out[k] = Number.isFinite(data[k]) ? Math.trunc(data[k]) : null;
  return hasSensor || out.rssi !== null ? out : null;
}

export function parseState(data) {
  if (!isObject(data)) return null;
  const out = {};
  for (const k of BOOL_ACTUATORS) {
    if (typeof data[k] !== 'boolean') return null;
    out[k] = data[k];
  }
  if (!MODES.includes(data.mode) || !SCENES.includes(data.scene)) return null;
  out.mode = data.mode;
  out.scene = data.scene;
  out.rfidCards = Array.isArray(data.rfidCards)
    ? data.rfidCards.filter((c) => typeof c === 'string')
    : [];
  return out;
}

/** Kiểm tra body của POST /api/commands; trả về { target, value } hợp lệ hoặc chuỗi lỗi. */
export function validateCommand(body) {
  const { target, value } = body ?? {};
  if (BOOL_ACTUATORS.includes(target)) {
    if (typeof value !== 'boolean') return { error: `value cho "${target}" phải là true hoặc false` };
    return { target, value };
  }
  if (target === 'mode') {
    if (!MODES.includes(value)) return { error: `mode phải là một trong: ${MODES.join(', ')}` };
    return { target, value };
  }
  if (target === 'scene') {
    if (!SCENES.includes(value)) return { error: `scene phải là một trong: ${SCENES.join(', ')}` };
    return { target, value };
  }
  if (target === 'rfidAdd' || target === 'rfidRemove') {
    if (!isHexUid(value)) return { error: 'Mã thẻ UID phải là chuỗi Hex chẵn từ 4 đến 20 ký tự (VD: "01020304")' };
    return { target, value: value.trim().toUpperCase() };
  }
  return {
    error: `target phải là một trong: ${[...BOOL_ACTUATORS, 'mode', 'scene', 'rfidAdd', 'rfidRemove'].join(', ')}`,
  };
}
```

### 3.3. Cập nhật `src/db.js`
1. **Bảng `telemetry`:**
   - Đổi cột cảm biến thành `temperature DOUBLE PRECISION, humidity DOUBLE PRECISION, light DOUBLE PRECISION, rssi INTEGER, uptime_s BIGINT, free_heap BIGINT`.
   - Cập nhật `addTelemetry`, `latest`, và `history` (`AVG(temperature), AVG(humidity), AVG(light)`).
   - *Lưu ý DB cũ:* Khi phát triển local, xóa file `data/smarthome.db` cũ để tạo lại schema mới (hoặc chạy `DROP TABLE` trên PostgreSQL test nếu đã tạo bảng v1).
2. **Bảng `commands`:**
   - Đổi cột `value INTEGER NOT NULL` thành `value TEXT NOT NULL` và lưu `JSON.stringify(c.value)`, khi đọc ra dùng `JSON.parse(r.value)`. Nhờ vậy bảng `commands` lưu được cả `true`/`false` lẫn chuỗi `"home"`, `"leave_home"`, `"01020304"`.
3. **Thêm bảng `access_logs` để lưu lịch sử RFID & đóng/mở cửa:**
   ```sql
   CREATE TABLE IF NOT EXISTS access_logs (
     id ${idColumn},
     device_id TEXT NOT NULL,
     ts BIGINT NOT NULL,
     event TEXT NOT NULL,
     detail TEXT,
     door INTEGER,
     mode TEXT
   )
   ```
   Thêm 2 hàm vào object trả về của `openDb`:
   - `addAccessLog: (deviceId, ts, a) => query('INSERT INTO access_logs (device_id, ts, event, detail, door, mode) VALUES (?, ?, ?, ?, ?, ?)', [deviceId, ts, a.event, a.detail ?? null, typeof a.door === 'boolean' ? Number(a.door) : null, a.mode ?? null])`
   - `accessLogs: (deviceId, limit) => query('SELECT id, device_id AS "deviceId", ts, event, detail, door, mode FROM access_logs WHERE device_id = ? ORDER BY id DESC LIMIT ?', [deviceId, limit])` (map lại `door: toBool(r.door)`).

### 3.4. Cập nhật `src/mqtt.js`
Trong `handlers` của `src/mqtt.js`, thêm handler `access` (vì `mqtt.js` tự động subscribe tất cả `Object.keys(handlers).map(kind => 'smarthome/+/' + kind)`, chỉ cần thêm hàm này là Backend tự động nghe `smarthome/+/access`!):

```js
async access(deviceId, data, ts) {
  if (typeof data?.event !== 'string') return false;
  await db.addAccessLog(deviceId, ts, data);
}
```

### 3.5. Cập nhật `src/api.js`
1. **`POST /api/commands`:** Thay đoạn kiểm tra cứng `ACTUATORS` và `typeof value !== 'boolean'` bằng `validateCommand(req.body)`:
   ```js
   app.post('/api/commands', requireKey, async (req, res) => {
     const parsed = validateCommand(req.body);
     if (parsed.error) throw new HttpError(400, parsed.error);
     const command = {
       cmdId: randomBytes(4).toString('hex'),
       deviceId: deviceOf(req),
       target: parsed.target,
       value: parsed.value,
       ts: Date.now(),
     };
     if (!mqtt.connected) throw new HttpError(503, 'Backend chưa kết nối được MQTT broker');
     await db.addCommand(command);
     await mqtt.sendCommand(command);
     res.status(202).json(await db.command(command.cmdId));
   });
   ```
   *(Lưu ý bổ sung cho `rfidAdd`)*: Có thể kiểm tra nhanh từ `await db.device(deviceId)` nếu `state?.rfidCards?.length >= 10` hoặc đã tồn tại mã thẻ thì trả `400` luôn để người dùng Web App nhận thông báo tức thì thay vì chờ timeout 10s.
2. **Thêm API `GET /api/access`:** Để Web App hiển thị bảng nhật ký quẹt thẻ RFID và lịch sử đóng/mở cửa:
   ```js
   app.get('/api/access', async (req, res) => {
     const limit = intParam(req.query, 'limit', 50, 500);
     res.json({ logs: await db.accessLogs(deviceOf(req), limit) });
   });
   ```

### 3.6. Cập nhật `scripts/mock.js`, `test/e2e.test.js` và `docs/DATA_CONTRACT.md`
- Đổi `mock.js` sinh dữ liệu `{ temperature, humidity, light, rssi, uptime_s, free_heap }` và state `{ outdoor, outdoorAuto, room1, room2, room3, door, mode, scene, rfidCards }` để khi chưa cắm mạch thật, đội Web App chạy `npm run mock` có dữ liệu giống hệt ESP32 thật 100%.

---

## 4. Hướng dẫn cho Đội Web App (TV3) xây dựng giao diện

Sau khi đội Backend cập nhật mục 3, Web App chỉ giao tiếp qua **REST API** của Backend (không kết nối trực tiếp MQTT). Mọi API ghi (`POST`, `PUT`) cần gắn header `X-API-Key: <API_KEY>` nếu server có đặt `API_KEY`.

### 4.1. Tổng hợp dữ liệu `GET /api/latest` mà Web App sẽ nhận

```json
{
  "deviceId": "esp32-01",
  "online": true,
  "telemetry": {
    "ts": 1766400000000,
    "temperature": 28.5,
    "humidity": 65.2,
    "light": 62,
    "rssi": -54,
    "uptime_s": 360,
    "free_heap": 208640
  },
  "state": {
    "ts": 1766399995000,
    "outdoor": false,
    "outdoorAuto": true,
    "room1": true,
    "room2": false,
    "room3": false,
    "door": false,
    "mode": "home",
    "scene": "none",
    "rfidCards": ["01020304", "11223344"]
  }
}
```

### 4.2. Các phân khu giao diện (UI Modules) cần thiết kế

1. **Thanh trạng thái thiết bị (Header / Status Card):**
   - Hiển thị trạng thái `online` (`true` = Đang kết nối xanh, `false` = Mất kết nối đỏ — khi `online === false`, nên disable các nút điều khiển và hiện thông báo mạch đang offline).
   - Hiển thị vạch sóng Wi-Fi dựa trên `telemetry.rssi`, thời gian hoạt động `uptime_s`, và badge chế độ hiện tại (`state.mode`).

2. **Khu vực Giám sát Cảm biến & Biểu đồ lịch sử:**
   - **3 Thẻ thông số (Cards):** Nhiệt độ (`°C`), Độ ẩm (`%`), Ánh sáng (`%`).
   - **Xử lý cảm biến lỗi:** Nếu `telemetry.temperature === null` hoặc `humidity === null`, hiển thị `"--"` kèm nhãn cảnh báo `"Lỗi cảm biến DHT22"` (không hiển thị `0°C`).
   - **Biểu đồ thời gian thực (`GET /api/history?minutes=60&points=120`):** Vẽ 3 đường `temperature`, `humidity`, `light` với bộ lọc khoảng thời gian (15 phút, 1 giờ, 24 giờ, 7 ngày).

3. **Bảng Điều khiển Chiếu sáng & Cửa:**
   - **3 Công tắc đèn phòng:** Phòng 1 (`room1`), Phòng 2 (`room2`), Phòng 3 (`room3`).
   - **Cụm Đèn ngoài trời:**
     - Công tắc **Tự động theo ánh sáng** (`target: "outdoorAuto", value: true/false`).
     - Công tắc **Bật/Tắt đèn sân** (`target: "outdoor", value: true/false`) — ghi chú rõ trên UI: *"Bật/tắt tay sẽ tạm tắt chế độ Tự động"*.
   - **Điều khiển Cửa chính (`target: "door", value: true/false`):**
     - Hiển thị trạng thái `Đang mở` / `Đã đóng`.
     - **Lưu ý UX quan trọng:** Cửa trên ESP32 có cơ chế **tự động đóng sau 5 giây**. Khi người dùng bấm **Mở cửa** và lệnh báo `done`, UI có thể hiển thị đếm ngược `5s` và thông báo *"Cửa sẽ tự đóng sau 5 giây"*, sau đó lần poll `/api/latest` kế tiếp sẽ tự cập nhật `state.door = false`.

4. **Chế độ nhà (`mode`) & Kịch bản thông minh 1 chạm (`scene`):**
   - **Segmented Control chọn Chế độ (`target: "mode"`):**
     - `home` (Ở nhà) | `away` (Vắng nhà) | `auto` (Tự động) | `manual` (Thủ công).
   - **3 Nút Kịch bản nhanh (`target: "scene"`):**
     - **Rời nhà (`"leave_home"`):** Tắt hết toàn bộ đèn, đóng cửa, chuyển sang Vắng nhà.
     - **Về nhà (`"welcome_home"`):** Mở cửa 5s, bật đèn Phòng 1, bật tự động đèn sân, chuyển sang Ở nhà.
     - **Đi ngủ (`"night"`):** Tắt 3 đèn phòng, đóng cửa, giữ đèn sân tự động.
     - Tô sáng (highlight) kịch bản nếu `state.scene` đang khớp tên kịch bản đó.

5. **Quản lý Thẻ từ RFID & Nhật ký An ninh:**
   - **Danh sách thẻ được cấp quyền:** Lấy trực tiếp từ `state.rfidCards` (hiển thị số lượng `x / 10` thẻ).
     - Ô nhập mã Hex UID + nút **Thêm thẻ** → gọi `POST /api/commands` với `{"target": "rfidAdd", "value": "A1B2C3D4"}`.
     - Nút **Xóa** cạnh từng thẻ → gọi `POST /api/commands` với `{"target": "rfidRemove", "value": "01020304"}`.
   - **Bảng Nhật ký Ra vào (`GET /api/access?limit=30`):**
     - Hiển thị thời gian (`new Date(log.ts)`), loại sự kiện, mã thẻ/nguồn thao tác.
     - Tô màu nổi bật: Xanh lá cho `RFID_GRANTED`, Vàng cho `REMOTE_OPEN`/`LOCAL_OPEN`, **Đỏ cảnh báo** cho `RFID_DENIED` và `RFID_LOCKOUT` (có thể bật Toast/Popup cảnh báo ngay khi phát hiện `RFID_LOCKOUT` mới!).

6. **Cảnh báo vượt ngưỡng (`Thresholds` & `Alerts`):**
   - Form xem và chỉnh ngưỡng `min`/`max` cho `temperature`, `humidity`, `light` qua `GET /api/thresholds` và `PUT /api/thresholds`.
   - Danh sách cảnh báo đang diễn ra (`GET /api/alerts?active=true`) và lịch sử cảnh báo (`GET /api/alerts?limit=50`).

### 4.3. Quy trình chuẩn khi Web App gửi lệnh điều khiển

Vì lệnh đi qua chuỗi `Web App → Backend → MQTT Broker → ESP32 → MQTT Broker → Backend`, Web App **không nên** chỉ gửi `POST /api/commands` rồi đổi trạng thái UI ngay mà cần theo dõi vòng đời lệnh:

1. Người dùng bấm nút → Đặt nút đó vào trạng thái `loading` (disabled), gọi:
   ```http
   POST /api/commands
   Content-Type: application/json
   X-API-Key: <API_KEY>

   {"target": "room1", "value": true}
   ```
2. Nhận phản hồi `202 Accepted` kèm `{ "cmdId": "3f0c9a1e", "status": "sent" }`.
3. Poll `GET /api/commands/3f0c9a1e` mỗi `400ms`:
   - Nếu `status === "done"`: Gọi ngay `GET /api/latest` để đồng bộ toàn bộ `state` mới nhất lên màn hình và tắt `loading`.
   - Nếu `status === "timeout"` (quá 10 giây mạch không phản hồi): Tắt `loading`, trả nút về trạng thái cũ và hiện thông báo lỗi *"Mạch ESP32 không phản hồi lệnh"*.
4. Ở nền, duy trì polling `GET /api/latest` mỗi `2.5 – 3 giây` để giao diện luôn tự cập nhật khi có người bấm công tắc vật lý trên tường, quẹt thẻ RFID, hoặc cửa tự đóng sau 5 giây.

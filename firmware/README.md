# Firmware ESP32

Tài liệu này hướng dẫn nạp chương trình cho mạch ESP32 (`firmware/esp32.ino`), mô tả sơ đồ chân, các chức năng trên mạch và bản tin MQTT mạch gửi, nhận.

---

## 0. Cài đặt và nạp chương trình

1. Cài [Arduino IDE](https://www.arduino.cc/en/software) và gói board **esp32** của Espressif trong **Boards Manager**.
2. Cài các thư viện sau trong **Library Manager**:

   | Thư viện | Tác giả | Dùng cho |
   |---|---|---|
   | PubSubClient | Nick O'Leary | MQTT |
   | ArduinoJson (bản 7) | Benoit Blanchon | Đọc, ghi JSON |
   | DHT sensor library | Adafruit | Cảm biến DHT22 (cài kèm Adafruit Unified Sensor) |
   | LiquidCrystal I2C | Frank de Brabander | Màn hình LCD |
   | ESP32Servo | Kevin Harrington | Servo cửa |
   | MFRC522 | GithubCommunity | Đầu đọc thẻ RFID |

3. Arduino IDE yêu cầu file `.ino` nằm trong thư mục cùng tên. Tạo thư mục `esp32`, chép `esp32.ino` vào đó.
4. Chép `secrets.example.h` vào cùng thư mục, đổi tên thành `secrets.h` rồi điền Wi-Fi, địa chỉ và tài khoản MQTT của mạch. Nên đổi cả mã PIN và mật khẩu Wi-Fi cài đặt. Không đưa `secrets.h` lên GitHub.
5. Chọn board **ESP32 Dev Module**, chọn cổng COM rồi nhấn **Upload**.
6. Mở **Serial Monitor** ở tốc độ `115200`, gõ `INFO` để xem trạng thái mạch.

Mạch đã nạp chương trình thì đổi được Wi-Fi và MQTT mà không cần nạp lại: giữ nút cửa 3 giây để mở trang cài đặt (xem mục 1.2).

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

> **Ghi chú về xác thực lệnh (`token`):** Mặc định firmware đặt `REQUIRE_CMD_TOKEN = 0` để tương thích trực tiếp với Backend hiện tại (vì kết nối MQTT tới EMQX Cloud đã mã hóa TLS 8883 và xác thực bằng tài khoản riêng, còn REST API yêu cầu đăng nhập). Nếu payload có gửi kèm trường `"token"`, ESP32 vẫn kiểm tra khớp với `cmdToken`; nếu muốn bắt buộc mọi lệnh MQTT phải có `"token"`, đổi `#define REQUIRE_CMD_TOKEN 1` trong `esp32.ino`.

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

## 3. Tài liệu liên quan

- Chuẩn dữ liệu chung và REST API: [docs/DATA_CONTRACT.md](../docs/DATA_CONTRACT.md).
- Các bước kiểm thử với mạch thật: [docs/KIEM_THU_GHEP_NOI.md](../docs/KIEM_THU_GHEP_NOI.md).
- Chạy backend, web và mạch giả lập: [README chính](../README.md).

# Data Contract – Nhà thông minh (v2)

Chuẩn chung cho TV1 (mạch), TV2 (backend), TV3 (giao diện). Tên biến **phân biệt hoa thường**.
Muốn đổi phải báo cả nhóm và sửa đồng thời file này với `src/contract.js`.

> **Trạng thái:** v2 theo phần cứng TV1 đã chốt ngày 22/12/2026. Bản trên Render đã chạy v2 từ ngày 23/12/2026.
> Từ bản có đăng nhập (nhánh `feature/accounts`), mọi API trừ `/api/health` đều cần đăng nhập. Phần MQTT và firmware **không đổi**.
> Nếu `firmware/README.md` khác file này ở phần REST API thì theo file này.

## 1. Tên biến

| Cảm biến (`telemetry`) | Kiểu | Ý nghĩa |
|---|---|---|
| `temperature` | số hoặc `null` | °C, `null` khi cảm biến hỏng |
| `humidity` | số hoặc `null` | %, `null` khi cảm biến hỏng |
| `light` | số | độ sáng 0–100 (%), càng lớn càng sáng |
| `rssi` | số | sóng Wi-Fi (dBm), khoảng -45 mạnh, -85 yếu |
| `uptime_s` | số | số giây mạch đã chạy |
| `free_heap` | số | RAM còn trống (byte) |

| Trạng thái (`state`) | Giá trị | Ý nghĩa |
|---|---|---|
| `room1`, `room2`, `room3` | `true`/`false` | đèn 3 phòng |
| `outdoor` | `true`/`false` | đèn ngoài trời |
| `outdoorAuto` | `true`/`false` | đèn ngoài trời tự bật khi `light` < 40, tự tắt khi > 50 |
| `door` | `true`/`false` | cửa mở/đóng, **tự đóng sau 5 giây** |
| `mode` | `home`, `away`, `manual`, `auto` | chế độ của nhà |
| `scene` | `none`, `leave_home`, `welcome_home`, `night` | kịch bản đang bật |
| `rfidCards` | mảng chuỗi | mã thẻ được mở cửa, tối đa 10. **Chỉ có trong MQTT và `/api/cards`** |

## 2. MQTT

Mã thiết bị: mạch thật là `esp32-01`, mock là `mock-01`. Mọi payload là JSON UTF-8.

| Topic | Gửi → Nhận | QoS | Retain | Khi nào |
|---|---|---|---|---|
| `smarthome/<mã>/telemetry` | Mạch → Backend | 0 | không | mỗi 3 giây |
| `smarthome/<mã>/state` | Mạch → Backend | 0 | **có** | khi kết nối, sau mỗi lệnh, khi có thay đổi tại chỗ |
| `smarthome/<mã>/status` | Mạch → Backend | 1 (Last Will) | **có** | khi kết nối, và Last Will |
| `smarthome/<mã>/access` | Mạch → Backend | 0 | không | quẹt thẻ, mở/đóng cửa |
| `smarthome/<mã>/command` | Backend → Mạch | 1 | **không** | khi người dùng bấm nút |
| `smarthome/<mã>/alert` | Backend → ai cần | 1 | không | khi cảnh báo bắt đầu/kết thúc |

**telemetry** – không cần gửi thời gian, backend tự gắn.
```json
{"temperature": 28.5, "humidity": 65.2, "light": 62, "rssi": -54, "uptime_s": 360, "free_heap": 208640}
```

**state** – phải đủ mọi trường. Khi trả lời một lệnh phải kèm lại đúng `cmdId`.
```json
{"outdoor": false, "outdoorAuto": true, "room1": true, "room2": false, "room3": false, "door": false,
 "mode": "home", "scene": "none", "rfidCards": ["01020304"], "cmdId": "3f0c9a1e"}
```

**status** – `{"online": true}` sau khi kết nối; Last Will là `{"online": false}`.

**access**
```json
{"event": "RFID_GRANTED", "detail": "01020304", "door": true, "mode": "home"}
```

| `event` | `detail` | Ý nghĩa |
|---|---|---|
| `RFID_GRANTED`, `RFID_DENIED` | mã thẻ | thẻ đúng, cửa mở / thẻ lạ |
| `RFID_LOCKOUT` | mã thẻ | sai 3 lần liên tiếp, đầu đọc khóa 15 giây |
| `RFID_CARD_ADDED`, `RFID_CARD_REMOVED` | mã thẻ | thêm/xóa thẻ |
| `REMOTE_OPEN`, `REMOTE_CLOSE` | `MQTT` | mở/đóng từ giao diện |
| `LOCAL_OPEN`, `LOCAL_CLOSE` | `BUTTON` | mở/đóng bằng nút trên mạch |
| `SCENE_OPEN` | `welcome_home` | mở do kịch bản Về nhà |
| `AUTO_CLOSE` | `TIMER_5S` | cửa tự đóng |
| `CMD_AUTH_FAIL` | `INVALID_TOKEN` | lệnh kèm `token` sai |

**command** – mỗi lệnh một thay đổi: `{"cmdId": "3f0c9a1e", "target": "room1", "value": true}`

| `target` | `value` | Tác dụng |
|---|---|---|
| `room1`, `room2`, `room3` | `true`/`false` | bật/tắt đèn phòng |
| `outdoor` | `true`/`false` | bật/tắt đèn ngoài trời, đồng thời **tắt** `outdoorAuto` |
| `outdoorAuto` | `true`/`false` | bật/tắt chế độ tự động |
| `door` | `true`/`false` | mở (tự đóng sau 5 giây) / đóng |
| `mode` | như bảng trên | `home`, `auto` bật `outdoorAuto`; `away`, `manual` tắt |
| `scene` | như bảng trên | xem bảng dưới |
| `rfidAdd`, `rfidRemove` | mã thẻ hex, 4–20 ký tự, số ký tự chẵn | thêm/xóa thẻ |

| Kịch bản | Đèn phòng | Đèn ngoài trời | Cửa | `mode` |
|---|---|---|---|---|
| `leave_home` | tắt cả | tắt, bỏ tự động | đóng | `away` |
| `welcome_home` | bật phòng 1 | tự động | mở 5 giây | `home` |
| `night` | tắt cả | tự động | đóng | `home` |

Chỉnh tay một thiết bị thì `scene` về `none`. Lệnh sai thì mạch bỏ qua, **không trả lời**.

## 3. REST API

Địa chỉ gốc khi chạy trên máy: `http://localhost:3000`. `ts` luôn là mili-giây (`new Date(ts)` dùng được ngay).
Các API nhận thêm `?deviceId=...`; bỏ qua thì lấy `esp32-01`. **Thử với mock thì thêm `?deviceId=mock-01`.**

**Quyền truy cập.** Mọi API trong bảng đều cần đăng nhập, trừ `/api/health`. Gửi một trong hai header:

- `Authorization: Bearer <token>`: phiên đăng nhập của người dùng, lấy từ `/api/auth/login`. Web và app dùng cách này.
- `X-API-Key: <khóa>`: dành cho lệnh thử của nhóm, có quyền như chủ nhà. **Không** đưa khóa này cho người dùng.

API có dấu 👑 chỉ chủ nhà gọi được, thành viên nhận `403`.

| API | Chức năng |
|---|---|
| `GET /api/health` | server và MQTT còn sống không |
| `GET /api/latest` | dữ liệu mới nhất + trạng thái thiết bị |
| `GET /api/history?minutes=60&points=120` | dữ liệu vẽ biểu đồ |
| `POST /api/commands` | gửi lệnh điều khiển (`rfidAdd`, `rfidRemove` 👑) |
| `GET /api/commands/:cmdId` | xem lệnh đã được mạch thực hiện chưa |
| `GET /api/cards` 👑 | danh sách thẻ RFID |
| `PUT /api/cards/:uid` 👑 | đặt tên thẻ |
| `GET /api/access?limit=50` | nhật ký ra vào, mới nhất trước |
| `GET /api/alerts?active=true&limit=50` | danh sách cảnh báo, mới nhất trước |
| `GET /api/thresholds` | xem ngưỡng |
| `PUT /api/thresholds` 👑 | đổi ngưỡng |
| `/api/auth/...`, `/api/members/...` | đăng nhập và thành viên, xem mục 4 |

**GET /api/latest** – `telemetry` hoặc `state` là `null` nếu chưa từng nhận. `online` là `false` khi mạch mất kết nối hoặc quá 15 giây không có dữ liệu. Không có `rfidCards`.
```json
{
  "deviceId": "esp32-01",
  "online": true,
  "telemetry": {"ts": 1766400000000, "temperature": 28.5, "humidity": 65.2, "light": 62, "rssi": -54, "uptime_s": 360, "free_heap": 208640},
  "state": {"ts": 1766399990000, "outdoor": false, "outdoorAuto": true, "room1": true, "room2": false, "room3": false, "door": false, "mode": "home", "scene": "none"}
}
```

**GET /api/history** – `minutes` 1–10080, `points` 1–1000. Mỗi điểm là trung bình của một khoảng thời gian.
```json
{"deviceId": "esp32-01", "points": [{"ts": 1766396400000, "temperature": 28.1, "humidity": 66, "light": 60}]}
```

**POST /api/commands** – gửi `{"target": "room1", "value": true}`, nhận `202`:
```json
{"cmdId": "3f0c9a1e", "deviceId": "esp32-01", "target": "room1", "value": true, "status": "sent", "ts": 1766400000000}
```
`status`: `sent` (đã gửi) → `done` (mạch xác nhận) hoặc `timeout` (quá 10 giây không xác nhận).
Thêm thẻ trùng, thêm khi đủ 10 thẻ, hoặc xóa thẻ không có thì nhận `400` ngay.

**GET /api/cards** – `name` là `null` nếu chưa đặt tên. Đặt tên: `PUT /api/cards/01020304` với `{"name": "Thẻ của bố"}`.
```json
{"deviceId": "esp32-01", "max": 10, "cards": [{"uid": "01020304", "name": "Thẻ của bố"}]}
```

**GET /api/access** – `who` là tên người gửi lệnh hoặc tên thẻ **tại lúc đó**, `null` nếu không biết. Thành viên nhận `detail: null` ở các sự kiện thẻ, để không lộ mã thẻ.
```json
{"logs": [{"id": 12, "ts": 1766400000000, "event": "RFID_GRANTED", "detail": "01020304", "door": true, "mode": "home", "who": "Thẻ của bố"}]}
```
Backend biết ai gửi lệnh nhờ mạch luôn gửi `state` kèm `cmdId` và sự kiện do lệnh đó gây ra **sát nhau** (dưới 2 giây). Không ghép được thì `who` là `null`. Lệnh gửi bằng `X-API-Key` ghi là `Người lắp đặt`.

**GET /api/alerts** – `endedAt` là `null` khi cảnh báo còn đang diễn ra.
```json
{"alerts": [{"id": 7, "deviceId": "esp32-01", "metric": "temperature", "type": "high", "value": 36.2, "threshold": 35, "startedAt": 1766400000000, "endedAt": null}]}
```

**PUT /api/thresholds** – chỉ gửi phần cần đổi; `null` nghĩa là không kiểm tra. GET trả về cùng dạng, đủ 3 cảm biến.
```json
{"temperature": {"min": null, "max": 35}, "humidity": {"max": 85}}
```

**Lỗi** luôn có dạng `{"error": "mô tả"}`: `400` dữ liệu sai, `401` chưa đăng nhập, phiên hết hạn hoặc sai khóa, `403` không đủ quyền, `404` không tìm thấy, `409` trùng tên hoặc đã có chủ nhà, `429` thử mật khẩu sai quá nhiều, `503` backend chưa nối được broker hoặc đang bận.

## 4. Đăng nhập và thành viên

Một nhà có đúng một **chủ nhà** (`owner`), còn lại là **thành viên** (`member`).

| Việc | Chủ nhà | Thành viên |
|---|---|---|
| Xem số đo, lịch sử, cảnh báo, nhật ký cửa; bật tắt đèn; mở cửa; đổi chế độ, kịch bản | Có | Có |
| Đổi ngưỡng, quản lý thẻ, mời và xóa thành viên | Có | Không |

| API | Gửi | Ghi chú |
|---|---|---|
| `GET /api/auth/status` | | `{"hasOwner": true}`, không cần đăng nhập |
| `POST /api/auth/setup` | `{username, name, password}` + `X-API-Key` | tạo chủ nhà, chỉ được một lần |
| `POST /api/auth/recover` | `{password}` + `X-API-Key` | chủ nhà quên mật khẩu |
| `POST /api/auth/login` | `{username, password}` | |
| `POST /api/auth/invite` | `{code}` | xem link mời còn dùng được không |
| `POST /api/auth/accept` | `{code, username, password}` | nhận lời mời; link đặt lại mật khẩu thì không cần `username` |
| `POST /api/auth/logout` | | thoát phiên đang dùng |
| `PUT /api/auth/password` | `{current, password}` | các máy khác bị đăng xuất |
| `GET /api/members` 👑 | | `{members, invites}` |
| `POST /api/members/invites` 👑 | `{name}` | trả `{id, code, name, expiresAt}`, `code` chỉ hiện một lần |
| `DELETE /api/members/invites/:id` 👑 | | hủy link |
| `POST /api/members/:id/reset` 👑 | | tạo link đặt lại mật khẩu, trả như trên |
| `DELETE /api/members/:id` 👑 | | xóa thành viên, mất quyền ngay |

`setup`, `recover`, `login`, `accept` trả về `{"token": "...", "user": {"id": 1, "username": "lan", "name": "Lan", "role": "member"}}`.

- Phiên dài 30 ngày và tự gia hạn khi còn dùng. Link mời dùng một lần, hết hạn sau 24 giờ.
- Mật khẩu từ 8 ký tự, băm bằng scrypt. Token và mã mời chỉ lưu bản băm SHA-256.
- Đổi hoặc đặt lại mật khẩu thì mọi phiên cũ mất hiệu lực ngay.
- Giới hạn thử sai trong 15 phút: 5 lần cho một tài khoản từ một địa chỉ mạng, 20 lần cho một địa chỉ mạng, 50 lần cho một tài khoản. Sai API key 10 lần từ một địa chỉ thì cũng bị chặn. Phiên đang mở không bị ảnh hưởng.

## 5. Lưu ý cho giao diện

- Để mã thiết bị ở **một chỗ** trong code: `mock-01` khi thử, `esp32-01` khi chạy thật.
- `state` có thể là `null`, `temperature` có thể là `null`: hiện `--`, không hiện `0`.
- Nhận `401` thì xóa phiên và đưa về màn hình đăng nhập. Không lưu API key trong app, không ghi khóa vào code.
- Gửi lệnh xong thì hỏi `GET /api/commands/:cmdId` tới khi `done` hoặc `timeout`, rồi mới đổi nút.

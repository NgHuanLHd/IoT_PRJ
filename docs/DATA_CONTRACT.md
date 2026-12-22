# Data Contract – Nhà thông minh (v1)

Chuẩn chung cho TV1 (mạch), TV2 (backend), TV3 (giao diện). Tên biến **phân biệt hoa thường**.
Muốn đổi phải báo cả nhóm và sửa đồng thời file này với `src/contract.js`.

## 1. Tên biến

| Cảm biến | Kiểu | Đơn vị |
|---|---|---|
| `temperature` | số | °C |
| `humidity` | số | % |
| `gas` | số | giá trị ADC 0–4095 |
| `lux` | số | ánh sáng, giá trị ADC 0–4095 (càng lớn càng sáng) |
| `motion` | `true`/`false` | có người chuyển động |

| Thiết bị điều khiển | `true` | `false` |
|---|---|---|
| `lamp` | đèn bật | tắt |
| `fan` | quạt bật | tắt |
| `door` | cửa mở | đóng |
| `buzzer` | còi kêu | im |

## 2. MQTT

Mã thiết bị mặc định: `esp32-01`. Mọi payload là JSON UTF-8.

| Topic | Gửi → Nhận | QoS | Retain | Khi nào |
|---|---|---|---|---|
| `smarthome/esp32-01/telemetry` | Mạch → Backend | 0 | không | mỗi 3 giây |
| `smarthome/esp32-01/state` | Mạch → Backend | 0 | **có** | khi khởi động và sau mỗi lệnh |
| `smarthome/esp32-01/status` | Mạch → Backend | 1 | **có** | khi kết nối, và Last Will |
| `smarthome/esp32-01/command` | Backend → Mạch | 1 | **không** | khi người dùng bấm nút |
| `smarthome/esp32-01/alert` | Backend → ai cần | 1 | không | khi cảnh báo bắt đầu/kết thúc |

**telemetry** – cảm biến đọc lỗi thì gửi `null`. Không cần gửi thời gian, backend tự gắn.
```json
{"temperature": 28.5, "humidity": 65.2, "gas": 320, "lux": 1540, "motion": false}
```

**command** – mỗi lệnh điều khiển một thiết bị.
```json
{"cmdId": "3f0c9a1e", "target": "lamp", "value": true}
```

**state** – trạng thái thật của cả 4 thiết bị. Khi trả lời một lệnh phải kèm lại đúng `cmdId`; lúc khởi động thì bỏ `cmdId`.
```json
{"lamp": true, "fan": false, "door": false, "buzzer": false, "cmdId": "3f0c9a1e"}
```

**status** – sau khi kết nối gửi `{"online": true}`; đặt Last Will là `{"online": false}` trên cùng topic.

**alert**
```json
{"id": 7, "deviceId": "esp32-01", "metric": "gas", "type": "high", "value": 850, "threshold": 600, "active": true, "ts": 1766400000000}
```

## 3. REST API

Địa chỉ gốc khi chạy máy cá nhân: `http://localhost:3000`. `ts` luôn là mili-giây (`new Date(ts)` dùng được ngay).
Các API nhận thêm `?deviceId=...`; bỏ qua thì lấy `esp32-01`.
API có dấu 🔒 cần header `X-API-Key` nếu server có đặt `API_KEY`.

| API | Chức năng |
|---|---|
| `GET /api/health` | server và MQTT còn sống không |
| `GET /api/latest` | dữ liệu mới nhất + trạng thái thiết bị |
| `GET /api/history?minutes=60&points=120` | dữ liệu vẽ biểu đồ |
| `POST /api/commands` 🔒 | gửi lệnh điều khiển |
| `GET /api/commands/:cmdId` | xem lệnh đã được mạch thực hiện chưa |
| `GET /api/alerts?active=true&limit=50` | danh sách cảnh báo, mới nhất trước |
| `GET /api/thresholds` | xem ngưỡng |
| `PUT /api/thresholds` 🔒 | đổi ngưỡng |

**GET /api/latest** – `telemetry` hoặc `state` là `null` nếu chưa từng nhận. `online` là `false` khi mạch mất kết nối hoặc quá 15 giây không có dữ liệu.
```json
{
  "deviceId": "esp32-01",
  "online": true,
  "telemetry": {"ts": 1766400000000, "temperature": 28.5, "humidity": 65.2, "gas": 320, "lux": 1540, "motion": false},
  "state": {"ts": 1766399990000, "lamp": true, "fan": false, "door": false, "buzzer": false}
}
```

**GET /api/history** – `minutes` 1–10080, `points` 1–1000. Mỗi điểm là trung bình của một khoảng thời gian; `motion` là `true` nếu trong khoảng đó có chuyển động.
```json
{"deviceId": "esp32-01", "points": [{"ts": 1766396400000, "temperature": 28.1, "humidity": 66, "gas": 315, "lux": 1500, "motion": false}]}
```

**POST /api/commands** – gửi `{"target": "lamp", "value": true}`, nhận `202`:
```json
{"cmdId": "3f0c9a1e", "deviceId": "esp32-01", "target": "lamp", "value": true, "status": "sent", "ts": 1766400000000}
```
`status`: `sent` (đã gửi) → `done` (mạch xác nhận) hoặc `timeout` (quá 10 giây không xác nhận).

**GET /api/alerts** – `endedAt` là `null` khi cảnh báo còn đang diễn ra.
```json
{"alerts": [{"id": 7, "deviceId": "esp32-01", "metric": "gas", "type": "high", "value": 850, "threshold": 600, "startedAt": 1766400000000, "endedAt": null}]}
```

**PUT /api/thresholds** – chỉ gửi phần cần đổi; `null` nghĩa là không kiểm tra. GET trả về cùng dạng, đủ 4 cảm biến.
```json
{"temperature": {"min": null, "max": 35}, "gas": {"max": 600}}
```

**Lỗi** luôn có dạng `{"error": "mô tả"}`: `400` dữ liệu sai, `401` sai khóa, `404` không tìm thấy, `503` backend chưa nối được broker.

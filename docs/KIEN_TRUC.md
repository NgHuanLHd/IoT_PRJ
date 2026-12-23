# Kiến trúc hệ thống

```mermaid
flowchart LR
  subgraph TV1[TV1 - Phần cứng]
    S[Nhiệt/ẩm, ánh sáng, đầu đọc RFID, nút bấm] --> E[ESP32]
    E --> A[4 đèn, cửa servo, màn hình LCD]
  end
  subgraph TV2[TV2 - Backend]
    B[(MQTT Broker)]
    N[Node.js / Express]
    D[(PostgreSQL / SQLite)]
    N <--> D
  end
  subgraph TV3[TV3 - Giao diện]
    W[Web / App]
  end
  M[mock.js] -. thay mạch khi phát triển .-> B
  E -- telemetry, state, status, access --> B
  B -- command --> E
  B <--> N
  W -- REST API --> N
```

## Luồng điều khiển

```mermaid
sequenceDiagram
  participant W as Giao diện
  participant N as Backend
  participant B as Broker
  participant E as ESP32
  W->>N: POST /api/commands
  N->>B: command (cmdId)
  N-->>W: 202, status = sent
  B->>E: command
  E->>E: bật/tắt thiết bị
  E->>B: state (kèm cmdId)
  B->>N: state
  N->>N: đánh dấu lệnh done
  W->>N: GET /api/commands/:cmdId
  N-->>W: status = done
```

## Bảng dữ liệu

| Bảng | Nội dung |
|---|---|
| `telemetry` | mọi lần đo, kèm thời gian server nhận |
| `devices` | online/offline và trạng thái thiết bị mới nhất |
| `commands` | lệnh đã gửi và thời điểm mạch xác nhận |
| `access_logs` | quẹt thẻ, mở/đóng cửa |
| `alerts` | cảnh báo, thời điểm bắt đầu và kết thúc |
| `thresholds` | ngưỡng min/max từng cảm biến |

## Lý do thiết kế

- **Giao diện chỉ gọi REST API:** không lộ mật khẩu broker ra trình duyệt.
- **Backend gắn thời gian:** mạch không cần đồng bộ giờ.
- **`command` không retain:** mạch khởi động lại không chạy nhầm lệnh cũ, ví dụ tự mở cửa.
- **Lệnh có `cmdId`:** phân biệt "đã gửi" với "mạch đã làm".
- **Mã thẻ RFID chỉ xem được khi có khóa:** ai biết mã thẻ có thể sao chép thẻ để mở cửa.
- **Cảnh báo có khoảng trễ:** giá trị dao động quanh ngưỡng không tạo hàng loạt cảnh báo.
- **PostgreSQL khi deploy, SQLite trên máy:** ổ đĩa Render miễn phí bị xóa khi khởi động lại; còn khi phát triển thì không phải cài database.

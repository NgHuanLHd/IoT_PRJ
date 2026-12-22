# Kiểm thử ghép nối – Ngày 2

Điền kết quả thật vào cột cuối; bảng này dùng lại được cho báo cáo. Tắt `mock` trước khi bắt đầu.

| # | Thao tác | Kết quả mong đợi | Đạt? |
|---|---|---|---|
| 1 | Cấp điện cho mạch | `/api/latest` có `online: true` | |
| 2 | Chờ 10 giây | `telemetry.ts` đổi khoảng 3 giây một lần | |
| 3 | Hà hơi vào cảm biến nhiệt/ẩm | số trên giao diện tăng | |
| 4 | Bật/tắt lần lượt đèn, quạt, cửa, còi trên giao diện | thiết bị chạy đúng, lệnh thành `done` | |
| 5 | Hạ ngưỡng nhiệt độ xuống dưới nhiệt độ phòng | có đúng 1 cảnh báo mới | |
| 6 | Trả ngưỡng về cũ | cảnh báo có `endedAt` | |
| 7 | Rút một cảm biến | trường đó là `null`, trường khác vẫn chạy | |
| 8 | Rút điện mạch | `online: false` sau tối đa khoảng 15 giây | |
| 9 | Gửi lệnh khi mạch mất điện | lệnh thành `timeout`, giao diện báo lỗi | |
| 10 | Cấp điện lại | tự kết nối, thiết bị không tự chạy lệnh cũ | |
| 11 | Tắt Wi-Fi của mạch 30 giây rồi bật | tự kết nối lại | |
| 12 | Tắt rồi chạy lại backend | lịch sử cũ còn nguyên | |
| 13 | Xem biểu đồ sau 30 phút chạy | đường liền, không hụt đoạn | |

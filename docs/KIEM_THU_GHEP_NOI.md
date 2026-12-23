# Kiểm thử ghép nối – Ngày 2

Điền kết quả thật vào cột cuối; bảng này dùng lại được cho báo cáo. Dùng mạch thật với mã `esp32-01`, trên đúng mạng sẽ dùng khi demo.

| # | Thao tác | Kết quả mong đợi | Đạt? |
|---|---|---|---|
| 1 | Cấp điện cho mạch | `/api/latest` có `online: true` | |
| 2 | Chờ 10 giây | `telemetry.ts` đổi khoảng 3 giây một lần | |
| 3 | Hà hơi vào cảm biến nhiệt/ẩm | số trên giao diện tăng | |
| 4 | Bật/tắt lần lượt 3 đèn phòng và đèn ngoài trời trên giao diện | thiết bị chạy đúng, lệnh thành `done` | |
| 5 | Hạ ngưỡng nhiệt độ xuống dưới nhiệt độ phòng | có đúng 1 cảnh báo mới | |
| 6 | Trả ngưỡng về cũ | cảnh báo có `endedAt` | |
| 7 | Rút cảm biến nhiệt/ẩm | `temperature`, `humidity` là `null`, `light` vẫn chạy, mạch vẫn online | |
| 8 | Rút điện mạch | `online: false` sau tối đa khoảng 15 giây | |
| 9 | Gửi lệnh khi mạch mất điện | lệnh thành `timeout`, giao diện báo lỗi | |
| 10 | Cấp điện lại | tự kết nối, thiết bị không tự chạy lệnh cũ | |
| 11 | Tắt Wi-Fi của mạch 30 giây rồi bật | tự kết nối lại | |
| 12 | Tắt rồi chạy lại backend | lịch sử cũ còn nguyên | |
| 13 | Xem biểu đồ sau 30 phút chạy | đường liền, không hụt đoạn | |
| 14 | Mở cửa từ giao diện | cửa mở, tự đóng sau 5 giây, `door` về `false` | |
| 15 | Bật `outdoorAuto`, che rồi chiếu sáng cảm biến ánh sáng | đèn ngoài trời tự bật rồi tự tắt | |
| 16 | Bấm nút đèn trên mạch | giao diện đổi theo, `scene` về `none` | |
| 17 | Chạy 3 kịch bản | đúng bảng kịch bản trong Data Contract | |
| 18 | Quẹt thẻ đúng, rồi thẻ lạ | cửa mở; nhật ký có `RFID_GRANTED`, `RFID_DENIED` | |
| 19 | Quẹt thẻ lạ 3 lần liên tiếp | có `RFID_LOCKOUT`, đầu đọc khóa 15 giây | |
| 20 | Thêm thẻ mới rồi quẹt, xóa rồi quẹt lại | lần đầu cửa mở, lần sau bị từ chối | |

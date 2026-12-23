# Khung báo cáo và slide

## Báo cáo

1. **Giới thiệu** – bài toán, mục tiêu, phạm vi, phân công 3 thành viên
2. **Phân tích yêu cầu** – chức năng (giám sát, điều khiển, kịch bản, ra vào bằng thẻ RFID, cảnh báo, lịch sử); phi chức năng (độ trễ, tự kết nối lại, bảo mật)
3. **Thiết kế hệ thống** – sơ đồ kiến trúc và luồng điều khiển ([KIEN_TRUC.md](KIEN_TRUC.md)); chuẩn dữ liệu ([DATA_CONTRACT.md](DATA_CONTRACT.md))
4. **Phần cứng (TV1)** – linh kiện, sơ đồ nối dây, firmware
5. **Backend và dữ liệu (TV2)** – chọn MQTT, Express, PostgreSQL/SQLite và lý do; cơ sở dữ liệu; API; xử lý cảnh báo
6. **Giao diện (TV3)** – màn hình, cách gọi API
7. **Kiểm thử** – kết quả `npm test`; bảng [ghép nối](KIEM_THU_GHEP_NOI.md); độ trễ lệnh đo được
8. **Kết luận** – đã làm được, hạn chế, hướng phát triển

Hạn chế nên nêu: chưa có đăng nhập người dùng, gói Render miễn phí chỉ hợp quy mô nhỏ, firmware chưa kiểm tra chứng chỉ TLS của broker, thẻ RFID chỉ nhận theo mã nên có thể bị sao chép.

## Slide (khoảng 10 phút)

| # | Nội dung | Người trình bày |
|---|---|---|
| 1 | Tên đề tài, nhóm | |
| 2 | Vấn đề và mục tiêu | |
| 3 | Sơ đồ kiến trúc | TV2 |
| 4 | Phần cứng | TV1 |
| 5 | Luồng dữ liệu và Data Contract | TV2 |
| 6 | Backend, cơ sở dữ liệu, cảnh báo | TV2 |
| 7 | Giao diện | TV3 |
| 8 | Demo trực tiếp (quay sẵn video dự phòng) | cả nhóm |
| 9 | Kết quả kiểm thử | TV2 |
| 10 | Hạn chế và hướng phát triển | |

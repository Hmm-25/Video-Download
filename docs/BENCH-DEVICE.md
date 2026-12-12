# Đo tốc độ trên thiết bị thật (Android Kiwi, trình duyệt Android khác, Chrome/Edge desktop)

Các số đo trước đây chỉ đến từ máy ảo Linux (loopback, HTTP/1.1). KHÔNG suy ra hiệu năng Android từ đó. Hãy tự đo theo các bước sau, mỗi thiết bị/trình duyệt đo riêng.

Chuẩn bị: một URL tệp MP4 lớn (200–500 MB) hỗ trợ Range, và một nguồn HLS dài; dùng đúng mạng bạn hay dùng. Tắt các ứng dụng đang tải khác. Mỗi cấu hình đo 3 lần xen kẽ, bỏ lần đầu.

1. Cấu hình A (cũ): trong popup tắt "Tự điều chỉnh số kết nối" và "Xếp hàng & chia kết nối". Cấu hình B (mặc định): bật cả hai.
2. Với mỗi lần: bấm tải, ghi lại thời gian từ lúc bấm đến lúc "Hoàn tất" và tốc độ hiển thị ổn định giữa chừng. Tốc độ trung bình = dung lượng / thời gian.
3. Thử số kết nối 4, 8, 16 (mục "Số kết nối") trên cùng một nguồn; ghi cấu hình nào nhanh nhất.
4. Thử 3 tác vụ cùng lúc (3 video khác nhau): ghi tác vụ nào bị chậm bất thường hoặc báo lỗi.
5. Android: ghi RAM từ cài đặt hệ thống nếu xem được; ghi có bị tắt nền/mất tiến độ khi tắt màn hình không; thử tệp lưu xong có đúng đuôi .mp4 và phát được không.
6. Gửi lại bảng: thiết bị, trình duyệt + phiên bản, mạng (Wi-Fi/4G), nguồn, cấu hình, thời gian, lỗi nếu có.

Lưu ý: tiện ích chặn địa chỉ mạng nội bộ (192.168.x…), nên không thể đo bằng máy chủ trong LAN; dùng URL công khai.

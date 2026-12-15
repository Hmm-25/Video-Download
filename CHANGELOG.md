# Changelog

## 1.0.1
- Sửa nhãn công tắc "Nút tải trên video" cho đúng với biểu tượng mới; thêm kiểm tra cú pháp mọi tệp JS vào bộ kiểm thử; gỡ hai hàm không dùng.
- Giảm số lần nhắc tên tác giả: bỏ khỏi chân popup, chân trang Giới thiệu/Điều khoản, hộp thoại lần đầu, mô tả manifest và chính sách riêng tư. Tên tác giả vẫn nằm ở LICENSE, manifest (`author`), trang Điều khoản, trang Giới thiệu và README.

## 1.0.0 — Initial Release
- Nút nổi trên video là biểu tượng tải xuống nhỏ (dấu "!" khi bị chặn), **mỗi video đang hiện có một nút riêng** (tối đa 8), dính ở góc trên phải video và đi theo khi cuộn hoặc đổi cỡ cửa sổ; bấm nút nào tải đúng video đó.
- Phát hiện và tải: MP4/WebM/MKV trực tiếp (Range song song), HLS VOD (AES-128, fMP4, audio riêng), DASH không DRM (nhiều Period có bước xác nhận); ghép MP4/MKV không mã hóa lại.
- Bảng tiến trình (%, tốc độ, dung lượng, ETA), tạm dừng/tiếp tục/hủy/thử lại, khôi phục sau khi trình duyệt dừng tiện ích.
- Telegram Web: nút trên media, tải tất cả trong chat, chống trùng, chặn tải nhầm khi lệch thời lượng.
- Giao diện VI/EN; hộp thoại lần đầu chọn ngôn ngữ và đồng ý điều khoản; trang Điều khoản và trang Quyền riêng tư & giới hạn · Miễn trừ trách nhiệm.
- Nút Sao chép lỗi (popup, bảng nổi, bảng Telegram).
- Xử lý hoàn toàn trên thiết bị; không tài khoản, quảng cáo hay thống kê.
- **Giấy phép:** miễn phí; sử dụng, sao chép, chỉnh sửa, đăng lại công khai nếu ghi rõ nguồn (tên tác giả và liên kết dự án gốc).
- Kiểm thử: 86 kiểm tra đơn vị và các bộ đầu-cuối trên Chromium (mô phỏng) đạt. **Chưa xác minh trên thiết bị thật:** Chrome/Edge máy tính, Kiwi, Chrome Android, Firefox máy tính và Firefox Android, Telegram Web thật (xem `docs/TESTING.md`).
- Tệp `.xpi` do `scripts/build.sh` tạo ra là bản chưa ký; chỉ phát hành bản đã ký khi Firefox Add-ons ký xong.

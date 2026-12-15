# Video Download

**Tự phát hiện video trên trang bạn đang xem và tải về chỉ với một lần chạm. Dành cho trình duyệt nền Chromium và Firefox (128 trở lên). Mọi xử lý diễn ra ngay trên thiết bị của bạn.**

Tác giả latervipro · Miễn phí · [GitHub](https://github.com/Hmm-25/Video-Download) · [Cộng đồng Discord](https://discord.gg/Q4b7mEyHD8) · [English](README.md)

![Popup](assets/screenshots/1-popup.png)

## Tính năng
- Biểu tượng tải xuống nhỏ dính ở góc **từng video đang hiện** (đi theo video khi cuộn), bảng tiến trình (phần trăm, tốc độ, dung lượng, thời gian còn lại). Tạm dừng, tiếp tục, hủy, thử lại.
- **Tệp trực tiếp** (MP4 / WebM / MKV), tải song song theo Range nếu máy chủ cho phép.
- **HLS** (VOD; AES-128, fMP4, audio riêng) và **DASH không DRM**, ghép thành một tệp MP4 hoặc MKV không mã hóa lại khi an toàn.
- **Telegram Web** (`web`, `webk`, `webz.telegram.org`): tải từng media hoặc tất cả trong chat, bỏ qua tệp trùng, từ chối tải khi thời lượng không khớp tin nhắn.
- Giao diện tiếng Việt và tiếng Anh (mặc định theo trình duyệt).
- Nút **Sao chép lỗi** (popup, bảng nổi, bảng Telegram) tạo báo cáo đầy đủ để dán vào issue.
- Không tài khoản, không quảng cáo, không thống kê. Xem [PRIVACY.md](PRIVACY.md).

## Không làm được
Không vượt DRM (Widevine, FairPlay, PlayReady), paywall, đăng nhập hay token hết hạn. Không tải livestream, không chuyển mã, không hỗ trợ trình phát chỉ có `blob:`/MSE, không tải địa chỉ nội bộ. Chỉ tải nội dung bạn có quyền tải.

## Cài đặt
**Firefox (máy tính và Android):** cài từ [Firefox Add-ons](https://addons.mozilla.org/addon/video-download-latervipro/). Tệp `.xpi` do `scripts/build.sh` tạo ra là bản chưa ký, chỉ dùng để nộp duyệt hoặc nạp tạm ở `about:debugging`. Hỗ trợ Firefox chưa được xác minh trên thiết bị thật.

**Chrome / Edge / Chromium:** tải `video-download-<phiên bản>.zip` ở [Releases](https://github.com/Hmm-25/Video-Download/releases), giải nén vào thư mục cố định, mở `chrome://extensions`, bật *Chế độ nhà phát triển*, chọn *Tải tiện ích đã giải nén* và chọn thư mục có `manifest.json`.

**Kiwi Browser (Android):** mở `kiwi://extensions`, bật chế độ nhà phát triển, chọn *+ (from .zip/.crx/.user.js)* rồi chọn tệp zip.

**Tự đóng gói:** `bash scripts/build.sh` tạo thư mục `dist/` (cần `zip` và `python3`).

## Cách dùng
Mở trang có video và phát vài giây. Một biểu tượng tải xuống nhỏ hiện ở góc video (màu xám = chưa tải được; chạm để xem lý do). Chạm vào nó. Lần đầu bạn chọn ngôn ngữ và đồng ý [điều khoản sử dụng](ui/terms.html). Bấm biểu tượng tiện ích để xem mọi nguồn trong tab, chọn chất lượng và xem các tác vụ.

## Lưu ý
- Cần dung lượng trống khoảng **gấp đôi** kích thước video khi lưu (các phần tạm cộng với tệp lưu).
- Nếu trình duyệt dừng tiện ích, tác vụ chuyển sang *tạm dừng* và có thể tiếp tục khi dữ liệu đã tải còn dùng được.
- Lịch sử chỉ lưu tên tệp, định dạng, dung lượng, tên miền, trạng thái; không lưu URL đầy đủ, cookie hay token.

## Tình trạng kiểm thử
| Nền tảng | Tình trạng |
|---|---|
| Chromium (headless, tự động + mô phỏng; 86 kiểm tra đơn vị và bốn bộ kiểm thử đầu-cuối đạt) | Đã xác minh khi mô phỏng |
| Chrome / Edge máy tính, thiết bị thật | Chưa xác minh |
| Kiwi Browser, Chrome Android | Chưa xác minh |
| Firefox máy tính, Firefox Android | Chưa xác minh trên thiết bị thật |
| Telegram Web (chỉ dùng trang giả) | Chưa xác minh trên trang thật |

Chi tiết và lệnh chạy: [docs/TESTING.md](docs/TESTING.md). Rất mong nhận được báo cáo từ thiết bị thật.

## Đóng góp, bảo mật, hỗ trợ
[CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [CHANGELOG.md](CHANGELOG.md) · [Discord](https://discord.gg/Q4b7mEyHD8)

## Giấy phép
Miễn phí; được sử dụng, sao chép, chỉnh sửa và đăng lại công khai **với điều kiện ghi rõ nguồn** (tên tác giả và liên kết tới dự án này). Xem [LICENSE](LICENSE). Cung cấp theo hiện trạng (AS IS), không bảo đảm.

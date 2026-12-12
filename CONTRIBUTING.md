# Contributing / Đóng góp

Cảm ơn bạn quan tâm đến Video Download. / Thanks for your interest.

## Báo lỗi và đề xuất
Dùng mẫu issue. Với lỗi tải, bấm **Sao chép lỗi** trong tiện ích và dán báo cáo vào issue (hãy đọc lại trước khi dán). Hỏi nhanh: [Discord](https://discord.gg/Q4b7mEyHD8). Lỗ hổng bảo mật: xem [SECURITY.md](SECURITY.md).

## Chạy và thử
- Không có bước build: thư mục gốc là tiện ích Chrome (MV3). Nạp bằng *Load unpacked* ở `chrome://extensions`.
- Firefox: dùng `manifest.firefox.json` (đổi tên thành `manifest.json` trong một bản sao, hoặc `bash scripts/build.sh` rồi nạp `dist/*.xpi` tạm thời ở `about:debugging`).
- `bash scripts/build.sh` tạo `dist/` (zip cho Chrome, xpi chưa ký cho Firefox).

## Kiểm thử
- `node test/unit.mjs` (Node 18+, không cần trình duyệt) phải đạt trước khi gửi PR.
- Kịch bản trình duyệt (cần `playwright-core` và Chromium): `node test/e2e/fail.cjs`, `telegram.cjs`, `consent.cjs`, `buttons.cjs`. Xem [docs/TESTING.md](docs/TESTING.md).
- Khi sửa mã, ghi rõ trong PR bạn đã thử trên trình duyệt thật nào. Không tuyên bố đã kiểm thử trên thiết bị nếu chưa.

## Quy ước
- Tiếng Việt là văn bản gốc của giao diện; bản tiếng Anh nằm trong từ điển `content/i18n.js`. **Sau khi sửa `content/i18n.js`, chép nó sang `content/tg/i18n-main.js`** (hai tệp phải giống hệt; `scripts/build.sh` và bộ kiểm thử sẽ báo nếu khác).
- Sửa nhỏ, đúng chỗ; không đổi định dạng tệp không liên quan.
- Không thêm quyền mới vào manifest nếu chưa có lý do rõ ràng.
- Không gửi mã nhằm vượt DRM, paywall hay đăng nhập; không gửi dữ liệu ra ngoài máy người dùng.

## Giấy phép
Đóng góp của bạn theo cùng [giấy phép](LICENSE) của dự án (ghi rõ nguồn).

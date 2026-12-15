# Kiểm thử 1.0.1

Quy ước: **Tự động** = chạy lại được bằng lệnh bên dưới, trong Chromium headless trên Linux (tiện ích nạp thật, máy chủ thử dựng tại chỗ). **Mô phỏng** = giả lập điều kiện (ví dụ trang Telegram giả `mock.html`, dừng service worker bằng CDP). **Thiết bị thật** = chưa có kết quả.

Bộ kiểm thử nằm trong thư mục `test/` của repo (không đưa vào tệp cài đặt do `scripts/build.sh` tạo).

## Chạy lại
```
node test/unit.mjs                      # 86 kiểm tra đơn vị, không cần trình duyệt (Node >= 18)
# các bộ dưới đây cần playwright-core và Chromium (PW=/đường/dẫn/playwright-core nếu cần)
LC_ALL=C.UTF-8 node test/e2e/fail.cjs      # 19 kiểm tra kịch bản lỗi khi tải tệp trực tiếp
LC_ALL=C.UTF-8 node test/e2e/telegram.cjs  # Telegram giả lập (LANGV=en: tiếng Anh; NOCONSENT=1: chưa đồng ý điều khoản)
LC_ALL=C.UTF-8 node test/e2e/consent.cjs   # hộp thoại điều khoản lần đầu, đổi ngôn ngữ, trang điều khoản
LC_ALL=C.UTF-8 node test/e2e/buttons.cjs   # nút tải nổi: một nút mỗi video, bám khi cuộn, bấm đúng video (đọc shadow DOM đóng qua CDP)
```
Mã thoát khác 0 nếu có kiểm tra không đạt. `telegram.cjs` và `consent.cjs` in kết quả ra màn hình (đọc các dòng `summary`, `ROW`, `PASS/FAIL`), và ghi ảnh chụp vào thư mục tạm.

## Phạm vi đã kiểm tra (kết quả lần chạy cuối)
| Bộ | Loại | Nội dung | Kết quả |
|---|---|---|---|
| unit.mjs | Tự động | `isSafeUrl` (IPv4/IPv6/số lạ/nội bộ/giao thức), `safeName`, `friendlyError`, Referer, backoff, Retry-After, phân loại lỗi, ngân sách thử lại, hủy khi chờ, bộ lập lịch (hàng đợi, ưu tiên, hủy, chia kết nối), HLS (media/master/AES/DRM/MAP/BYTERANGE/BOM), XML MPD, trích URL | 86/86 |
| e2e/fail.cjs | Tự động | tải bình thường, 429/503 thoáng qua, ngắt kết nối giữa chừng, không có Range, Content-Range sai (phải báo lỗi, không ghép bừa), 404, 403, bấm "Tải" hai lần, hủy, tạm dừng/tiếp tục, dừng service worker rồi tiếp tục, chặn khi chưa đồng ý điều khoản | 19/19 |
| e2e/telegram.cjs | Mô phỏng | tải 1 tệp, tải tất cả (4 xong, 1 trùng bị bỏ qua, 1 lệch thời lượng bị chặn), nút Sao chép lỗi, tiếng Việt và tiếng Anh, chưa đồng ý điều khoản | đạt |
| e2e/consent.cjs | Tự động | hộp thoại lần đầu, chặn tải trước khi đồng ý, đổi VI/EN, liên kết Discord, trang điều khoản/quyền riêng tư | 16/16 |
| e2e/buttons.cjs | Tự động | hai video lớn → hai nút (video nhỏ bị bỏ), nút ở góc trên phải, bám theo khi cuộn, chỉ hiện nút của video đang thấy, bấm từng nút tải đúng video (6 MB và 7 MB) | 6/6 |
| Đo tốc độ tệp 30 MB (loopback, 9 kết nối) | Tự động | không phải số đo thực tế trên mạng thật | ~4,6 s |

## Chưa kiểm thử (không suy ra từ kết quả trên)
- **Firefox (kể cả Android)**: chưa chạy trên trình duyệt thật. Đường lưu tệp của Firefox Android chưa được xác nhận trên máy.
- **Kiwi, Chrome Android, Chrome/Edge desktop thật.**
- **Telegram thật**: chỉ có trang giả `mock.html`; giao diện và hành vi thật của Telegram Web có thể khác.
- Hộp thoại điều khoản trong trang thường và trang Telegram (shadow DOM đóng): chỉ thử bản ở popup và việc chặn ở service worker.
- HLS/DASH có ghép (mux) và kiểm tra toàn vẹn MP4/MKV: bộ kiểm thử bằng ffprobe của các bản dựng trước **không còn trong gói này**; chỉ có kiểm tra đơn vị phần phân tích playlist/MPD. Cần dựng lại nếu sửa phần ghép.
- Tệp > 3 GB hoặc thiếu dung lượng (dùng đường tải trực tiếp của trình duyệt), RAM khi ghép tệp lớn, mức tiêu thụ pin: chưa đo.
- DNS rebinding không kiểm tra được; chuyển hướng của tải native chỉ hủy theo kiểu best-effort.
- Đóng hẳn trình duyệt rồi mở lại: chỉ mô phỏng bằng dừng service worker.

## Ranh giới bảo mật đã rà
- Service worker chỉ nhận message từ chính tiện ích (`sender.id`); content script luôn dùng tab của người gửi, không tin `tabId` trong nội dung; lệnh điều khiển tác vụ kiểm tra quyền sở hữu theo tab; trang lưu tệp chỉ nhận message từ đúng `ui/save.html`.
- Telegram: cầu nối (isolated) chỉ chuyển 4 loại yêu cầu (start/cancel/stop/report) và tự đặt loại message; địa chỉ phải thuộc `web|webk|webz.telegram.org`, tab gửi cũng phải ở các trang đó.
- MAIN world (`main-fetch.js`, `vdtg.js`) chạy cùng trang nên mã của chính trang đó có thể gọi lại; quyền của chúng chỉ là GET cùng nguồn gốc của trang (đã tự truy cập được) hoặc yêu cầu qua cầu nối như trên. Việc đồng ý điều khoản chỉ ghi được từ hộp thoại (shadow DOM đóng) của tiện ích.
- URL tải: `isSafeUrl` + quy tắc DNR chặn chuyển hướng vào mạng nội bộ.

## Checklist thử thủ công trên thiết bị
1. Cài bản mới; mở một trang có video MP4 → bấm biểu tượng tải ở góc video → hộp thoại điều khoản hiện → chọn ngôn ngữ, tích đồng ý → tệp tải xong và có trong Tải xuống.
2. Trang HLS → bảng hiện %, tốc độ; tệp `.mp4` phát được (MX Player/VLC).
3. Tạm dừng → Tiếp tục; tắt/bật Wi-Fi giữa chừng → thử Tiếp tục.
4. Telegram Web: tải 1 video, tải tất cả; kiểm tra tệp mở được.
5. Nếu lỗi: bấm **Sao chép lỗi** và dán vào ticket Discord (https://discord.gg/Q4b7mEyHD8).

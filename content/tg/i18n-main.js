// Ngôn ngữ giao diện (VI/EN). Nguồn là tiếng Việt; khi chọn EN, chuỗi được dịch lúc hiển thị bằng từ điển bên dưới.
// Chuỗi dài (>= 12 ký tự) cũng được thay theo từng đoạn nên các thông báo ghép từ nhiều phần vẫn dịch được.
// Thông báo kỹ thuật sâu của bộ kiểm tra tệp MP4 giữ nguyên tiếng Việt (chỉ hiện trong ghi chú kiểm tra).
(() => {
  if (globalThis.VDI18N) return;
  const E = {
    // ---- chung / popup ----
    // ---- hộp thoại xác nhận lần đầu ----
    'Chào mừng đến Video Download': 'Welcome to Video Download', 'Chọn ngôn ngữ và xác nhận để bắt đầu tải.': 'Pick a language and confirm to start downloading.',
    'Tóm tắt:': 'Summary:', 'Miễn phí; được sao chép, sửa và đăng lại công khai nếu ghi rõ nguồn (tác giả latervipro và liên kết dự án gốc); chỉ tải nội dung bạn có quyền tải; không vượt DRM; xử lý trên máy bạn, không tài khoản, không quảng cáo.': 'Free; you may copy, modify and republish it publicly if you credit the source (author latervipro and a link to the original project); only download content you have the right to; no DRM bypass; runs on your device, no accounts, no ads.',
    'Tôi đã đọc và đồng ý với ': 'I have read and agree to the ', 'điều khoản sử dụng': 'terms of use', '(không bắt buộc)': '(optional)', 'Cần tích đồng ý để tiếp tục.': 'Tick the box to continue.',
    'Xong, bắt đầu tải': 'Done, start downloading', 'Để sau': 'Not now',
    'Đang quét trang…': 'Scanning page…', 'Video': 'Video', 'Tải xuống': 'Download',
    'Nút "Tải" trên video': '"Tải" button on videos', 'Tăng tốc (nhiều kết nối song song)': 'Speed up (parallel connections)',
    'Xếp hàng & chia kết nối giữa các tác vụ': 'Queue & share connections between tasks',
    'Kiểm tra nghiêm phản hồi Range (chặn dữ liệu sai vị trí)': 'Strict Range check (block misplaced data)',
    'Kiểm tra toàn vẹn tệp sau khi tải (chỉ gắn nhãn)': 'Check file integrity after download (label only)',
    'Định dạng': 'Format', 'Số kết nối': 'Connections', 'Tự động (MP4 nếu ghép an toàn)': 'Auto (MP4 if safe to mux)', 'Giữ nguyên gốc': 'Keep original',
    'Xóa lịch sử': 'Clear history', 'Ngôn ngữ': 'Language', 'Điều khoản sử dụng': 'Terms of use', 'Quyền riêng tư & giới hạn': 'Privacy & limits',
    'Quyền riêng tư & giới hạn · Miễn trừ trách nhiệm': 'Privacy & limits · Disclaimer', 'Miễn trừ trách nhiệm': 'Disclaimer',
    'Tham gia Discord': 'Join our Discord', 'Tham gia cộng đồng Discord': 'Join the Discord community',
    'Bạn tự chịu trách nhiệm khi sử dụng.': 'You are responsible for how you use it.',
    'Đang chuẩn bị…': 'Preparing…', 'Đang phân tích…': 'Analyzing…', 'Đang tải…': 'Downloading…', 'Đang lưu…': 'Saving…', 'Hoàn tất ✓': 'Done ✓',
    'Lỗi': 'Error', 'Đã hủy': 'Canceled', 'Đã tạm dừng': 'Paused', 'Cần xác nhận': 'Needs confirmation',
    'Không bắt đầu được tác vụ tải.': 'Could not start the download task.', 'Không phân tích được: ': 'Could not analyze: ',
    'Âm thanh nằm riêng — sẽ được ghép vào cùng một tệp.': 'Audio is separate — it will be merged into the same file.',
    'Đang phân tích playlist…': 'Analyzing playlist…', 'Chất lượng': 'Quality', 'Luồng ': 'Stream ',
    'Vẫn tải': 'Download anyway', 'Hủy': 'Cancel', 'Tải các Period đã chọn': 'Download selected Periods',
    'Các Period đã chọn có cấu hình khác nhau (độ phân giải/codec/âm thanh) nên không ghép được vào một tệp. Hãy chọn các Period cùng nhóm.': 'The selected Periods have different settings (resolution/codec/audio) so they cannot be merged into one file. Pick Periods from the same group.',
    ' · dùng xlink:href — chưa hỗ trợ, không tải được': ' · uses xlink:href — not supported, cannot download',
    ' · không có luồng MP4 dùng được': ' · no usable MP4 stream',
    'Có Period dùng xlink:href (chưa hỗ trợ) — nội dung của chúng sẽ KHÔNG có trong tệp.': 'Some Periods use xlink:href (not supported) — their content will NOT be in the file.',
    'Chưa đủ bằng chứng các Period là một nội dung liền mạch (có thể có quảng cáo xen kẽ). Không Period nào bị bỏ tự động; mặc định tải tất cả.': 'Not enough evidence that the Periods are one continuous piece of content (ads may be mixed in). No Period is dropped automatically; all are downloaded by default.',
    'Trình duyệt: ': 'Browser: ', ' · loại: ': ' · type: ', 'Trạng thái: ': 'Status: ', 'Lỗi: ': 'Error: ',
    'Đã sao chép ✓': 'Copied ✓', 'Không sao chép được': 'Could not copy', 'Tạm dừng': 'Pause', 'Tiếp tục': 'Resume', 'Thử lại': 'Retry',
    'Mở thư mục': 'Open folder', 'Xóa': 'Remove', 'Sao chép thông tin lỗi': 'Copy error info', 'Sao chép lỗi': 'Copy error',
    'Hoàn tất ✓ (từ lịch sử)': 'Done ✓ (from history)', 'Chưa thấy video nào': 'No video found yet',
    'Hãy mở trang có video và bấm phát vài giây. Tiện ích sẽ tự nhận ra nguồn video.': 'Open a page with a video and play it for a few seconds. The extension will detect the video source.',
    'Chưa có tác vụ tải': 'No downloads yet', 'Các video bạn tải sẽ hiện ở đây.': 'Videos you download will appear here.', 'Đã xóa lịch sử.': 'History cleared.',
    // ---- bảng trên trang ----
    'Tải video': 'Download video', 'Không tải được': 'Cannot download', 'Thu gọn / mở rộng': 'Collapse / expand', 'Tải': 'Tải', 'Đóng': 'Close',
    'Chưa phát hiện nguồn video. Hãy phát video vài giây rồi bấm lại.': 'No video source detected yet. Play the video for a few seconds, then tap again.',
    'Video dùng nguồn blob/MSE (trang tự ghép luồng) — chưa hỗ trợ ở phiên bản này.': 'This video uses a blob/MSE source (the page builds the stream itself) — not supported in this version.',
    'Video dùng nguồn blob/MSE (trang tự ghép luồng). Chưa hỗ trợ ở phiên bản này.': 'This video uses a blob/MSE source (the page builds the stream itself). Not supported in this version.',
    'Không liên lạc được với tiện ích. Hãy tải lại trang.': 'Could not reach the extension. Reload the page.',
    'Đã bắt đầu tải. Xem tiến trình ở biểu tượng tiện ích hoặc khung trên cùng.': 'Download started. See progress on the extension icon or the top frame.',
    'Cần xác nhận Period — bấm biểu tượng tiện ích để chọn': 'Period confirmation needed — tap the extension icon to choose',
    ' kết nối': ' connections', 'Cần đồng ý điều khoản sử dụng để tải.': 'You need to accept the terms of use to download.',
    'Cần xác nhận điều khoản sử dụng trước khi tải.': 'Please confirm the terms of use before downloading.',
    // ---- Telegram ----
    'Tiện ích không phản hồi. Hãy tải lại trang Telegram.': 'The extension is not responding. Reload the Telegram page.', 'Không có phản hồi': 'No response', 'Sẵn sàng': 'Ready',
    'Đã đổi cuộc trò chuyện, bỏ qua để tránh tải nhầm.': 'The chat changed, skipped to avoid downloading the wrong media.',
    'Media đã bị gỡ khỏi trang. Hãy cuộn tới tin nhắn rồi thử lại.': 'The media was removed from the page. Scroll to the message and try again.',
    'Không mở được trình xem media': 'Could not open the media viewer', 'Không lấy được nguồn media': 'Could not get the media source',
    'Trình xem vẫn hiện media trước đó, bỏ qua để tránh tải nhầm.': 'The viewer still shows the previous media, skipped to avoid downloading the wrong one.',
    'Tỉ lệ khung hình không khớp với tin nhắn, bỏ qua để tránh tải nhầm.': 'Aspect ratio does not match the message, skipped to avoid downloading the wrong media.',
    'Không đọc được dữ liệu media (luồng phát trực tuyến).': 'Could not read the media data (streaming).', 'Không giao được cho bộ tải.': 'Could not hand over to the downloader.',
    'Chờ': 'Waiting', 'Không thấy media mới': 'No new media found', 'Đang lấy nguồn': 'Getting source', 'Đang tải': 'Downloading', ' [có thể thử lại]': ' [can retry]', 'Thử lại…': 'Retrying…',
    'Đang cuộn lên để nạp tin nhắn cũ…': 'Scrolling up to load older messages…', 'Đã quét hết các tin nhắn đang có': 'Finished scanning the loaded messages',
    'Mất theo dõi tác vụ tải': 'Lost track of the download task', 'Tải lỗi, thử lại…': 'Download failed, retrying…', 'Tác vụ báo lỗi: ': 'Task reported an error: ',
    'Hãy mở ảnh hoặc video trong trình xem trước': 'Open a photo or video in the viewer first', 'Media này đã có trong hàng đợi': 'This media is already in the queue',
    'Hãy mở một cuộc trò chuyện trước': 'Open a chat first', 'Đang quét media trong khung chat…': 'Scanning media in the chat…', 'Đã dừng theo yêu cầu': 'Stopped as requested',
    'Tải media đang mở': 'Download open media', 'Tải tất cả trong chat': 'Download all in chat', 'Dừng': 'Stop',
    'Tự cuộn lên để quét tin nhắn cũ': 'Auto-scroll up to scan older messages', 'Mở từng ảnh để lấy bản gốc': 'Open each photo to get the original',
    'Tải ngầm (ẩn trình xem khi lấy nguồn)': 'Silent download (hide the viewer while fetching)', 'Tạo thư mục con theo tên chat': 'Create a subfolder per chat name',
    'Hiện nút Tải trên tin nhắn': 'Show a Download button on messages', 'Xóa mục đã xong': 'Clear finished items', 'Đã tải': 'Downloaded', 'Lỗi, thử lại': 'Error, retry', 'Tải media này': 'Download this media',
    'Chưa kết nối được tiện ích. Hãy tải lại trang Telegram.': 'Could not connect to the extension. Reload the Telegram page.', 'Xong': 'Done',
    'Tiện ích đã được cập nhật/tắt. Hãy tải lại trang Telegram.': 'The extension was updated or turned off. Reload the Telegram page.', 'Lỗi không xác định': 'Unknown error', 'Yêu cầu không hợp lệ': 'Invalid request',
    'Chỉ dùng trên web.telegram.org, webk.telegram.org, webz.telegram.org.': 'Only works on web.telegram.org, webk.telegram.org, webz.telegram.org.',
    // ---- tasks ----
    'Bị gián đoạn — bấm Tiếp tục để tải tiếp.': 'Interrupted — tap Resume to continue.',
    'Bị gián đoạn (trình duyệt đã dừng tiện ích) — bấm Tiếp tục để tải tiếp.': 'Interrupted (the browser stopped the extension) — tap Resume to continue.',
    'Bị gián đoạn: trình duyệt đã dừng tiện ích giữa chừng. Bấm Thử lại.': 'Interrupted: the browser stopped the extension midway. Tap Retry.',
    'Không tìm thấy nguồn video (trang có thể đã tải lại). Hãy phát video rồi thử lại.': 'Video source not found (the page may have reloaded). Play the video and try again.',
    'Đang chờ lượt tải': 'Waiting for a download turn', 'Đã hủy.': 'Canceled.', 'Đã tạm dừng. Dữ liệu đã tải được giữ lại.': 'Paused. Downloaded data is kept.',
    'Đang tải qua trang…': 'Downloading via the page…', 'Địa chỉ nguồn không được phép tải.': 'This source address is not allowed.', 'Đang kết nối…': 'Connecting…',
    'Máy chủ chuyển hướng yêu cầu của tiện ích — đang tải qua trang…': 'The server redirected the extension request — downloading via the page…',
    'Trình duyệt không bắt đầu được tải: ': 'The browser could not start the download: ', 'không rõ lý do': 'unknown reason',
    'Máy chủ từ chối tải trực tiếp, đang thử lại với Referer của trang…': 'The server refused a direct download, retrying with the page Referer…', 'Nguồn không được hỗ trợ.': 'This source is not supported.',
    'Không đủ dung lượng lưu trữ tạm để tải video này (cần khoảng gấp đôi dung lượng video).': 'Not enough temporary storage for this video (about twice the video size is needed).',
    'Hoàn tất. Bước kiểm tra gặp lỗi bất ngờ và đã được bỏ qua (tệp không bị ảnh hưởng). Chưa kiểm tra giải mã/phát hình.': 'Done. The check hit an unexpected error and was skipped (the file is unaffected). Decoding/playback was not checked.',
    'Đang lưu vào bộ nhớ…': 'Saving to storage…', 'Trang lưu tệp không phản hồi. Bấm Tiếp tục/Thử lại để lưu lại.': 'The save page is not responding. Tap Resume/Retry to save again.',
    'Lưu tệp thất bại.': 'Saving the file failed.', 'Trang lưu tệp bị đóng giữa chừng. Bấm Tiếp tục để lưu lại (không phải tải lại).': 'The save page was closed midway. Tap Resume to save again (no re-download).',
    'Trang lưu tệp bị đóng giữa chừng. Bấm Thử lại.': 'The save page was closed midway. Tap Retry.', 'Đã tạm dừng.': 'Paused.',
    'Máy chủ không cho tiếp tục tải (liên kết hết hạn hoặc không hỗ trợ). Hãy dùng Thử lại để tải lại từ đầu.': 'The server does not allow resuming (link expired or unsupported). Use Retry to start over.',
    'Đang tiếp tục…': 'Resuming…', 'Tác vụ không ở trạng thái chờ xác nhận thời lượng.': 'The task is not waiting for duration confirmation.', 'Tác vụ không ở trạng thái chờ xác nhận.': 'The task is not waiting for confirmation.',
    'Hãy chọn ít nhất một Period.': 'Pick at least one Period.', 'Bị chuyển hướng tới địa chỉ không được phép (mạng nội bộ) — đã chặn.': 'Redirected to a disallowed address (internal network) — blocked.',
    'Bị từ chối (HTTP 403). Liên kết có thể đã hết hạn hoặc cần đăng nhập.': 'Denied (HTTP 403). The link may have expired or require sign-in.', 'Cần đăng nhập (HTTP 401).': 'Sign-in required (HTTP 401).',
    'Nguồn không còn tồn tại (HTTP 404).': 'The source no longer exists (HTTP 404).', 'Máy chủ trả lỗi.': 'The server returned an error.', 'Mất kết nối mạng.': 'Network connection lost.',
    'Hết thời gian chờ mạng.': 'Network timeout.', 'Hết dung lượng lưu trữ.': 'Out of storage space.', 'Không có quyền ghi tệp.': 'No permission to write the file.', 'Tệp quá lớn cho ổ lưu trữ.': 'The file is too large for the storage.',
    'Tên tệp quá dài.': 'The file name is too long.', 'Tệp bị chặn vì nghi nhiễm mã độc.': 'The file was blocked as suspected malware.', 'Tải bị gián đoạn': 'Download interrupted', 'Trình duyệt không còn tác vụ tải này.': 'The browser no longer has this download task.',
    'Lỗi không xác định.': 'Unknown error.', 'Máy chủ giới hạn số lần tải (HTTP 429). Hãy thử lại sau.': 'The server is rate limiting downloads (HTTP 429). Try again later.',
    'Mất kết nối mạng hoặc máy chủ chặn truy cập.': 'Network connection lost or the server blocked access.',
    'Yêu cầu không hợp lệ.': 'Invalid request.', 'Nguồn gửi không hợp lệ.': 'Invalid sender.', 'Thiếu tab.': 'Missing tab.', 'Không có quyền.': 'No permission.', 'Không còn dữ liệu tác vụ này.': 'No data left for this task.', 'Không có tab.': 'No tab.', 'Yêu cầu không được hỗ trợ.': 'Unsupported request.',
    // ---- direct / page fetch ----
    'Địa chỉ không được phép (mạng nội bộ hoặc giao thức không hỗ trợ).': 'Address not allowed (internal network or unsupported protocol).', 'Bị chuyển hướng tới địa chỉ không được phép.': 'Redirected to a disallowed address.',
    'Máy chủ trả về trang web thay vì dữ liệu video.': 'The server returned a web page instead of video data.', 'Máy chủ không hỗ trợ tải theo vùng (Range).': 'The server does not support ranged downloads (Range).',
    'Máy chủ bỏ qua yêu cầu Range và trả cả tệp lớn.': 'The server ignored the Range request and returned the whole large file.', 'Dữ liệu trả về ngắn hơn vùng yêu cầu.': 'The data returned is shorter than the requested range.',
    'Mất kết nối: không nhận được dữ liệu trong ': 'Connection lost: no data received within ', 'Máy chủ trả về vùng dữ liệu không đúng (Range).': 'The server returned the wrong data range (Range).',
    'Máy chủ trả về vùng dữ liệu không đúng (Range): ': 'The server returned the wrong data range (Range): ', 'Tệp trên máy chủ đã thay đổi trong lúc tải.': 'The file on the server changed during download.',
    'Máy chủ liên tục trả đoạn ngắn hơn yêu cầu.': 'The server keeps returning chunks shorter than requested.', 'Dữ liệu tải về không liền mạch (thiếu hoặc chồng vùng).': 'The downloaded data is not contiguous (gap or overlap).',
    'Máy chủ trả về trang web thay vì video.': 'The server returned a web page instead of a video.', 'Mất kết nối với trang: không nhận được dữ liệu trong ': 'Lost connection with the page: no data received within ',
    ' [Nhật ký: ': ' [Log: ', '; đã nhận ': '; received ', 'phần đầu': 'the first part', 'chưa có phần đầu': 'no first part yet', ' khối, ': ' chunks, ',
    ' [Trang không phản hồi yêu cầu: kiểm tra tab Telegram còn mở và đang hoạt động]': ' [The page did not respond: check that the Telegram tab is open and active]',
    'Trang đã đóng hoặc tải lại giữa chừng. Hãy mở lại trang và thử lại.': 'The page was closed or reloaded midway. Reopen the page and try again.', 'Trang trả về trang web thay vì video.': 'The page returned a web page instead of a video.',
    'Tải qua trang thất bại: ': 'Download via the page failed: ', 'Trang không trả về dữ liệu.': 'The page returned no data.',
    // ---- save ----
    'Đang lưu tệp…': 'Saving the file…', 'Vui lòng chưa đóng tab này. Tab sẽ tự đóng khi xong.': 'Please keep this tab open. It will close by itself when done.', 'Đóng tab': 'Close tab',
    'Lưu tệp thất bại': 'Saving the file failed', 'Tệp tạm rỗng.': 'The temporary file is empty.', 'Không đọc được tệp tạm: ': 'Could not read the temporary file: ', 'Trình duyệt không lưu được tệp: ': 'The browser could not save the file: ',
    'Đã gửi tệp cho trình duyệt': 'File sent to the browser', 'Hãy kiểm tra mục Tải xuống của trình duyệt. Có thể đóng tab này sau khi tệp được lưu.': 'Check your browser Downloads. You can close this tab once the file is saved.',
    'Hãy kiểm tra mục Tải xuống của trình duyệt.': 'Check your browser Downloads.', 'Không đọc được trạng thái tải.': 'Could not read the download status.', 'Tác vụ lưu của trình duyệt đã biến mất.': 'The browser save task has disappeared.', 'Lưu tệp bị gián đoạn (': 'Saving was interrupted (',
    // ---- HLS / DASH / stream / mux ----
    'Không phân tích được.': 'Could not analyze.', 'Không phải playlist HLS hợp lệ.': 'Not a valid HLS playlist.', 'Master playlist không có luồng nào.': 'The master playlist has no streams.', 'Playlist quá lớn.': 'The playlist is too large.',
    'Playlist HLS không đọc được: ': 'Could not read the HLS playlist: ', 'Playlist chứa địa chỉ không được phép (mạng nội bộ/giao thức lạ) — đã chặn.': 'The playlist contains disallowed addresses (internal network/unknown protocol) — blocked.',
    'Playlist lồng nhiều tầng chưa được hỗ trợ.': 'Nested multi-level playlists are not supported.', 'Playlist không có đoạn video nào.': 'The playlist has no video segments.',
    'Đây là livestream (chưa kết thúc) — livestream chưa được hỗ trợ.': 'This is a live stream (not ended) — live streams are not supported.', 'Nguồn có mã hóa/DRM (SAMPLE-AES/KEYFORMAT) — không thể tải.': 'The source is encrypted/DRM (SAMPLE-AES/KEYFORMAT) — cannot download.',
    'Âm thanh riêng không tải được (': 'Separate audio could not be downloaded (', ') — tệp sẽ không có tiếng.': ') — the file will have no sound.', 'Không đọc được playlist âm thanh riêng — tệp sẽ không có tiếng.': 'Could not read the separate audio playlist — the file will have no sound.',
    'MPD quá lớn.': 'The MPD is too large.', 'SegmentTemplate thiếu thuộc tính media.': 'SegmentTemplate is missing the media attribute.', 'MPD có quá nhiều đoạn.': 'The MPD has too many segments.',
    'SegmentTemplate thiếu duration/SegmentTimeline.': 'SegmentTemplate is missing duration/SegmentTimeline.', 'Không xác định được số đoạn của MPD.': 'Could not determine the number of MPD segments.', 'Kiểu phân đoạn của MPD này chưa được hỗ trợ.': 'This MPD segmentation type is not supported.',
    'Không phải tệp MPD hợp lệ.': 'Not a valid MPD file.', 'Đây là livestream DASH (dynamic) — chưa được hỗ trợ.': 'This is a DASH live stream (dynamic) — not supported.', 'Nguồn DASH có mã hóa/DRM (ContentProtection) — không thể tải.': 'The DASH source is encrypted/DRM (ContentProtection) — cannot download.',
    'MPD không có Period nào.': 'The MPD has no Period.', 'Các Period dùng xlink:href (nạp từ xa) — chưa được hỗ trợ.': 'Periods that use xlink:href (remote) are not supported.', 'DASH dạng WebM chưa được hỗ trợ (chỉ hỗ trợ MP4/fMP4).': 'WebM DASH is not supported (MP4/fMP4 only).',
    'MPD không có luồng video/âm thanh nào dùng được.': 'The MPD has no usable video/audio stream.', 'Chưa chọn Period nào để tải.': 'No Period selected to download.', 'MPD nhiều Period dùng tệp liền (SegmentBase) — chưa hỗ trợ ghép nhiều Period.': 'Multi-Period MPD with single files (SegmentBase) — merging several Periods is not supported.',
    'Các Period đã chọn có cấu hình khác nhau (codec/độ phân giải/âm thanh/timescale) nên không ghép được vào một tệp. Hãy chọn các Period cùng cấu hình.': 'The selected Periods have different settings (codec/resolution/audio/timescale) so they cannot be merged into one file. Pick Periods with the same settings.',
    'Một số Period không có ': 'Some Periods have no ', 'âm thanh': 'audio', ' nên không ghép được; hãy chọn các Period cùng cấu trúc.': ' so they cannot be merged; pick Periods with the same structure.',
    'MPD chứa địa chỉ không được phép (mạng nội bộ/giao thức lạ) — đã chặn.': 'The MPD contains disallowed addresses (internal network/unknown protocol) — blocked.',
    'Khóa AES-128 không hợp lệ.': 'Invalid AES-128 key.', 'Giải mã AES-128 thất bại (khóa hoặc dữ liệu không đúng).': 'AES-128 decryption failed (wrong key or data).', 'Máy chủ trả về đoạn rỗng.': 'The server returned an empty segment.',
    'Đoạn đầu tiên không phải dữ liệu video hợp lệ (có thể liên kết hết hạn, bị chặn hoặc dữ liệu được bọc/đổi định dạng).': 'The first segment is not valid video data (the link may have expired, been blocked, or the data was wrapped/re-encoded).',
    'Không nhận ra định dạng dữ liệu đã tải.': 'Could not recognize the downloaded data format.', 'Âm thanh riêng không được ghép vào tệp gốc — chọn MP4 hoặc Auto để ghép.': 'Separate audio is not merged into the original file — choose MP4 or Auto to merge.',
    'TS gốc': 'original TS', ' gốc': ' original', 'Đang ghép thành tệp hoàn chỉnh…': 'Assembling the final file…', 'Không nhận ra định dạng dữ liệu của luồng ': 'Could not recognize the data format of the stream ',
    'Không đọc được mẫu video/âm thanh nào.': 'Could not read any video/audio samples.', 'Không ghép được MP4 (': 'Could not mux MP4 (', '). Giữ video gốc, không có âm thanh riêng.': '). Keeping the original video, without the separate audio.',
    'Không ghép được tệp: ': 'Could not assemble the file: ', 'Không ghép được MP4/MKV (': 'Could not mux MP4/MKV (', '). Giữ nguyên định dạng nguồn, không chuyển mã': '). Keeping the source format, no transcoding',
    ' — KHÔNG ĐẢM BẢO PHÁT ĐÚNG sau điểm đổi cấu hình.': ' — PLAYBACK IS NOT GUARANTEED after the configuration change.', 'Không ghi được MKV (': 'Could not write MKV (', ') — dùng MP4.': ') — use MP4.', '). Giữ định dạng gốc.': '). Keeping the original format.',
    'Không có mẫu video/âm thanh nào để ghép.': 'No video/audio samples to mux.', 'Luồng TS bị scramble/mã hóa.': 'The TS stream is scrambled/encrypted.', 'Video dùng codec trong TS (': 'The video uses a codec in TS (', ') chưa ghép được sang MP4.': ') that cannot be muxed to MP4 yet.',
    'Luồng mã hóa SAMPLE-AES.': 'SAMPLE-AES encrypted stream.', 'Âm thanh (MP3/AC-3) trong TS chưa ghép được sang MP4.': 'Audio (MP3/AC-3) in TS cannot be muxed to MP4 yet.', 'Không tìm thấy luồng video/âm thanh trong TS.': 'No video/audio stream found in TS.',
    'Cấu hình video (': 'Video configuration (', ') thay đổi giữa chừng — luồng ghép từ nhiều nguồn khác cấu hình': ') changed midway — a stream joined from sources with different settings', 'Cấu hình âm thanh (AAC: profile/tần số/kênh) thay đổi giữa chừng': 'Audio configuration (AAC: profile/frequency/channels) changed midway',
    'Tần số lấy mẫu AAC không hợp lệ.': 'Invalid AAC sampling frequency.', 'Các đoạn fMP4/DASH có phần khởi tạo (init) khác cấu hình nhau nên không ghép được thành một tệp (sẽ phát sai) — không tạo tệp: ': 'The fMP4/DASH segments have init parts with different settings so they cannot be merged into one file (it would play wrong) — no file created: ',
    'Nguồn có mã hóa DRM (CENC) — không thể tải.': 'The source uses DRM encryption (CENC) — cannot download.', 'tập luồng (track) khác nhau.': 'different sets of tracks.', 'cấu hình codec (độ phân giải/profile/âm thanh) khác nhau.': 'different codec settings (resolution/profile/audio).',
    'fMP4 không có luồng video/âm thanh.': 'The fMP4 has no video/audio stream.', 'Thiếu đoạn khởi tạo (init) của fMP4.': 'The fMP4 init segment is missing.', 'Đoạn fMP4 bị hỏng hoặc thiếu dữ liệu.': 'The fMP4 segment is damaged or missing data.',
    'Tệp MP4 không phân mảnh (progressive): không ghép được từ nhiều luồng.': 'A non-fragmented (progressive) MP4 cannot be merged from several streams.', 'Quá nhiều lần thử lại (': 'Too many retries (', ') — máy chủ hoặc mạng không ổn định.': ') — the server or network is unstable.',
    'Máy chủ chỉ cung cấp ETag yếu: không bảo đảm nội dung không đổi trong lúc tải.': 'The server only provides a weak ETag: content is not guaranteed to stay unchanged during download.',
    'Máy chủ chỉ cung cấp Last-Modified (độ phân giải 1 giây): không bảo đảm nội dung không đổi trong lúc tải.': 'The server only provides Last-Modified (1-second resolution): content is not guaranteed to stay unchanged during download.',
    'Máy chủ không cung cấp ETag/Last-Modified: không có bằng chứng nội dung ổn định trong lúc tải.': 'The server provides no ETag/Last-Modified: no evidence that the content stayed stable during download.',
    // ---- kiểm tra tệp ----
    'giải mã toàn bộ nội dung': 'decoding the full content', 'Bỏ qua bước kiểm tra vì bộ nhớ đang bận (ưu tiên cho việc tải).': 'Skipped the check because memory is busy (downloads take priority).',
    'cấu trúc container': 'container structure', 'thời lượng (có tính timescale/edit list)': 'duration (including timescale/edit list)', 'phạm vi chunk so với vùng dữ liệu': 'chunk ranges against the data area', 'thời lượng so với playlist': 'duration against the playlist', 'thời lượng so với video đang phát': 'duration against the playing video',
    'Lỗi bất ngờ trong bộ kiểm tra (đã bỏ qua, không ảnh hưởng tệp): ': 'Unexpected error in the checker (skipped, the file is unaffected): ', ' Chưa kiểm tra ': ' Not checked: ', ', nên chưa thể khẳng định video phát đầy đủ.': ', so full playback cannot be confirmed yet.',
    'Hoàn tất nhưng có dấu hiệu bất thường (chưa kết luận nguyên nhân): ': 'Done, but something looks unusual (cause not determined): ', 'Hoàn tất. Không đủ thông tin để xác thực: ': 'Done. Not enough information to verify: ', 'chưa có bước kiểm tra phù hợp.': 'no suitable check available yet.',
    'Hoàn tất. Đã kiểm tra: ': 'Done. Checked: ', ' — đạt.': ' — passed.', 'Hoàn tất.': 'Done.',
    'Không đọc được cấu hình AAC.': 'Could not read the AAC configuration.', 'Không có mẫu để ghi MKV.': 'No samples to write MKV.'
  };
  // Mẫu có số / biến: thay trên toàn chuỗi
  const R = [
    [/Đã phát hiện (\d+) nguồn trong tab này/g, 'Detected $1 source(s) in this tab'],
    [/Nguồn khác \((\d+)\) — có thể là quảng cáo\/hướng dẫn/g, 'Other sources ($1) — may be ads/tutorials'],
    [/MPD có (\d+) Period; thời lượng chỉ là ước lượng\. Khi tải, bạn sẽ được xem và chọn Period nếu chưa chắc chúng liền mạch\./g, 'The MPD has $1 Periods; the duration is only an estimate. When downloading you can review and pick Periods if unsure they are continuous.'],
    [/MPD có (\d+) Period và chưa đủ bằng chứng là một nội dung liền mạch — cần bạn xác nhận Period nào sẽ tải\./g, 'The MPD has $1 Periods and there is not enough evidence they are continuous — please confirm which Periods to download.'],
    [/MPD có (\d+) Period liền mạch \(start\/duration, timeline và cấu hình khớp\) — tải tất cả, nối theo thứ tự\./g, 'The MPD has $1 continuous Periods (start/duration, timeline and settings match) — downloading all, joined in order.'],
    [/Theo lựa chọn của bạn, chỉ tải (\d+)\/(\d+) Period \(đã bỏ: ([^)]*)\)\./g, 'As you chose, only $1/$2 Periods are downloaded (skipped: $3).'],
    [/Thời lượng không khớp: video đang phát trên trang dài (\S+), nguồn sắp tải dài (\S+)\. Có thể đây là quảng cáo hoặc nội dung khác\./g, 'Duration mismatch: the video playing on the page is $1 long, the source about to download is $2. It may be an ad or other content.'],
    [/Thời lượng không khớp: video đang phát (\S+), nguồn sắp tải (\S+) — cần bạn xác nhận\./g, 'Duration mismatch: the playing video is $1, the source about to download is $2 — please confirm.'],
    [/Period (\d+)( \([^)]*\))?: bắt đầu (\S+)( \(ước lượng\))? · dài (\S+)/g, (m, a, b, c, d, e) => 'Period ' + a + (b || '') + ': starts ' + c + (d ? ' (estimated)' : '') + ' · length ' + e],
    [/ · (\d+) đoạn · nhóm ([A-Z])/g, ' · $1 segments · group $2'],
    [/ · tạm dừng/g, ' · paused'],
    [/Đang chờ lượt tải \(vị trí (\d+)\)…/g, 'Waiting for a download turn (position $1)…'],
    [/Playlist có (\d+) điểm gián đoạn \(DISCONTINUITY\) và (\d+) phần init; nội dung chèn \(nếu có\) không bị cắt hay bỏ\./g, 'The playlist has $1 discontinuities (DISCONTINUITY) and $2 init parts; inserted content (if any) is not cut or dropped.'],
    [/Đã thêm (\d+) mục vào hàng đợi/g, 'Added $1 item(s) to the queue'], [/\(bỏ qua (\d+) mục trùng\)/g, '(skipped $1 duplicate item(s))'], [/Bỏ qua (\d+) mục đã có trong hàng đợi/g, 'Skipped $1 item(s) already in the queue'],
    [/Đã tải: (\d+) \| Lỗi: (\d+) \| Đang chờ: (\d+)/g, 'Done: $1 | Errors: $2 | Waiting: $3'],
    [/Thời lượng không khớp \(tin nhắn (\S+)s, trình xem (\S+)s\), bỏ qua để tránh tải nhầm\./g, 'Duration mismatch (message $1s, viewer $2s), skipped to avoid downloading the wrong media.'],
    [/Trùng với media đã tải: /g, 'Duplicate of media already downloaded: '], [/Máy chủ trả về mã lỗi (\d+)/g, 'Server returned error code $1'],
    [/Xong \(([^)]*)\)/g, 'Done ($1)'],
    [/Bị từ chối \(HTTP (\d+)\)\. Liên kết có thể đã hết hạn hoặc cần đăng nhập\./g, 'Denied (HTTP $1). The link may have expired or require sign-in.'],
    [/Nguồn không còn tồn tại \(HTTP (\d+)\)\./g, 'The source no longer exists (HTTP $1).'], [/Máy chủ trả lỗi HTTP (\d+)\./g, 'The server returned HTTP error $1.'],
    [/Dữ liệu thiếu \((\d+)\/(\d+) byte\)\./g, 'Data missing ($1/$2 bytes).'], [/Dữ liệu tải về không đủ \((\d+)\/(\d+) byte\)\./g, 'Downloaded data incomplete ($1/$2 bytes).'],
    [/Tệp tạm không toàn vẹn \((\d+)\/(\d+) byte\)\./g, 'The temporary file is incomplete ($1/$2 bytes).'], [/(\d+) giây\./g, '$1 seconds.'],
    [/Luồng (\d+)/g, 'Stream $1'], [/(\d+) kết nối/g, '$1 connections'], [/— đạt\./g, '— passed.'],
    [/Thời lượng tệp ([\d.]+) s khác tổng thời lượng các đoạn trong playlist ([\d.]+) s\./g, 'File duration $1 s differs from the total of the playlist segments $2 s.'],
    [/Thời lượng tệp ([\d.]+) s khác thời lượng video đang phát trên trang lúc bấm tải \((\d+) s\) — có thể đã tải nhầm nội dung \(vd quảng cáo\)\./g, 'File duration $1 s differs from the video playing on the page when you tapped download ($2 s) — the wrong content (e.g. an ad) may have been downloaded.'],
    [/Tổng kích thước các tệp tạm \((\d+)\) khác kích thước dự kiến \((\d+)\)\./g, 'The temporary files total $1 bytes, expected $2.'],
    [/Định dạng \.(\S+) chưa có bộ kiểm tra cấu trúc\./g, 'The .$1 format has no structure checker yet.']
  ];
  const keys = Object.keys(E).filter((k) => k.length >= 12).sort((a, b) => b.length - a.length);
  let cur = 'vi';
  const lead = (s) => s.match(/^\s*/)[0], trail = (s) => s.match(/\s*$/)[0];
  function tr(s, lang) {
    lang = lang || cur;
    if (lang !== 'en' || typeof s !== 'string' || !s.trim()) return s;
    const core = s.trim();
    if (Object.prototype.hasOwnProperty.call(E, core)) return lead(s) + E[core] + trail(s);
    let out = s;
    for (const [re, rep] of R) out = out.replace(re, rep);
    for (const k of keys) if (out.indexOf(k) >= 0) out = out.split(k).join(E[k]);
    return out;
  }
  // ---- DOM ----
  const nodeRec = new WeakMap(), attrRec = new WeakMap(), roots = new Set(), listeners = new Set();
  const ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];
  function doText(n, lang) {
    const rec = nodeRec.get(n);
    if (rec && n.nodeValue === rec.en) { if (lang !== 'en') { n.nodeValue = rec.vi; nodeRec.delete(n); } else { const en = ovr(n) || tr(rec.vi, lang); if (en !== rec.en) { rec.en = en; n.nodeValue = en; } } return; }
    if (lang !== 'en') return;
    const vi = n.nodeValue, en = ovr(n) || tr(vi, lang);
    if (en !== vi) { nodeRec.set(n, { vi, en }); n.nodeValue = en; }
  }
  function ovr(n) { const p = n.parentElement; return p && p.dataset && p.dataset.en && n === p.firstChild ? p.dataset.en : ''; }
  function doAttrs(el, lang) {
    for (const a of ATTRS) {
      if (!el.hasAttribute || !el.hasAttribute(a)) continue;
      const v = el.getAttribute(a); let rec = attrRec.get(el); if (!rec) { rec = {}; attrRec.set(el, rec); }
      const r = rec[a];
      if (r && v === r.en) { if (lang !== 'en') { el.setAttribute(a, r.vi); delete rec[a]; } continue; }
      if (lang !== 'en') continue;
      const en = tr(v, lang); if (en !== v) { rec[a] = { vi: v, en }; el.setAttribute(a, en); }
    }
  }
  function walk(root, lang) {
    if (!root) return;
    if (root.nodeType === 3) return doText(root, lang);
    if (root.nodeType === 1) doAttrs(root, lang);
    const w = document.createTreeWalker(root, 1 | 4);
    let n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n, lang); else { doAttrs(n, lang); if (n.shadowRoot) walk(n.shadowRoot, lang); } }
  }
  function watch(root) {
    if (!root || roots.has(root)) return;
    roots.add(root);
    walk(root, cur);
    new MutationObserver((ms) => {
      for (const m of ms) {
        if (m.type === 'characterData') doText(m.target, cur);
        else if (m.type === 'attributes') doAttrs(m.target, cur);
        else for (const a of m.addedNodes) walk(a, cur);
      }
    }).observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  function setLang(l) {
    l = l === 'en' ? 'en' : 'vi';
    if (l === cur) return;
    cur = l;
    for (const r of roots) walk(r, cur);
    if (typeof document !== 'undefined') document.documentElement.lang = cur;
    for (const f of listeners) { try { f(cur); } catch { /* bỏ */ } }
  }
  const detect = () => { try { const l = (globalThis.chrome && chrome.i18n && chrome.i18n.getUILanguage && chrome.i18n.getUILanguage()) || navigator.language || ''; return /^vi/i.test(l) ? 'vi' : 'en'; } catch { return 'en'; } };
  const hasStore = () => { try { return !!(chrome && chrome.storage && chrome.storage.local); } catch { return false; } };
  // Đọc ngôn ngữ đã lưu (hoặc theo trình duyệt) và theo dõi thay đổi
  function init(cb) {
    const done = (l) => { setLang(l); if (cb) cb(cur); };
    if (!hasStore()) return done(detect());
    try {
      chrome.storage.local.get('vd_lang', (r) => { done(r && r.vd_lang ? r.vd_lang : detect()); });
      chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.vd_lang) setLang(ch.vd_lang.newValue || detect()); });
    } catch { done(detect()); }
  }
  function save(l) { setLang(l); if (hasStore()) { try { chrome.storage.local.set({ vd_lang: l === 'en' ? 'en' : 'vi' }); } catch { /* bỏ */ } } }
  globalThis.VDI18N = { tr, watch, setLang, init, save, detect, get lang() { return cur; }, onChange: (f) => listeners.add(f), dict: E, rules: R };
})();

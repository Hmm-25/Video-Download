// Kiểm tra phản hồi Range (thuần logic, không phụ thuộc DOM/chrome; có unit test).
// Content-Range: "bytes <start>-<end>/<total|*>"

export function parseContentRange(h) {
  const m = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(h || '');
  return m ? { start: +m[1], end: +m[2], total: m[3] === '*' ? 0 : +m[3] } : null;
}

// Đối chiếu Content-Range của một chunk với yêu cầu [off, off+len) và tổng dung lượng đã biết từ lần dò đầu.
// Trả { ok, short, declared, why }: short = máy chủ trả đoạn hợp lệ nhưng NGẮN hơn yêu cầu (phần còn lại phải xin tiếp).
// Trả dư (end > off+len-1) vẫn chấp nhận (phần dư bị cắt khi ghi).
export function checkRange(cr, off, len, total) {
  if (!cr) return { ok: false, why: 'thiếu Content-Range' };
  if (cr.start !== off) return { ok: false, why: `điểm bắt đầu ${cr.start} khác yêu cầu ${off}` };
  if (cr.end < cr.start) return { ok: false, why: 'Content-Range có điểm kết thúc nhỏ hơn điểm bắt đầu' };
  if (cr.total && total && cr.total !== total) return { ok: false, why: `tổng dung lượng ${cr.total} khác lần dò đầu ${total}` };
  const t = cr.total || total;
  if (t && cr.end >= t) return { ok: false, why: `điểm kết thúc ${cr.end} vượt tổng dung lượng ${t}` };
  const declared = cr.end - cr.start + 1;
  return { ok: true, declared, short: declared < len };
}

// Mức tin cậy của validator nội dung. Chỉ 'strong' mới đủ để nói "không phát hiện thay đổi" một cách có cơ sở;
// không loại nào bảo đảm nội dung không đổi.
export function classifyValidator(etag, lm) {
  if (etag) return /^\s*W\//i.test(etag) ? 'weak' : 'strong';
  return lm ? 'lm' : 'none';
}
export const VALIDATOR_LABEL = {
  strong: '',
  weak: 'Máy chủ chỉ cung cấp ETag yếu: không bảo đảm nội dung không đổi trong lúc tải.',
  lm: 'Máy chủ chỉ cung cấp Last-Modified (độ phân giải 1 giây): không bảo đảm nội dung không đổi trong lúc tải.',
  none: 'Máy chủ không cung cấp ETag/Last-Modified: không có bằng chứng nội dung ổn định trong lúc tải.'
};

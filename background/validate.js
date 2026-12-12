// Kiểm tra sau tải. KHÔNG BAO GIỜ làm tải thất bại: chỉ cho ra nhãn kết quả.
// Các tầng: L0 truyền tải (đã có), L1 cấu trúc container, L2 metadata, L3 đối chiếu bảng mẫu/chunk với vùng dữ liệu.
// KHÔNG giải mã nội dung (L4) nên không bao giờ khẳng định video phát đầy đủ.
// Một hạn thời gian duy nhất cho toàn bộ bước này: LIMITS.timeMs (mp4scan.js). Bộ đệm đọc lấy từ ngân sách RAM chung (tryReserve).
import * as store from './storage.js';
import * as mem from './budget.js';
import { scanFile, Ctl, LIMITS } from './mp4scan.js';
import { VALIDATOR_LABEL } from './range.js';

export const NOT_CHECKED = 'giải mã toàn bộ nội dung';
const MP4_EXT = new Set(['mp4', 'm4v', 'mov', 'm4a']);
const MB = 1048576;

// opts: { pageDur (giây, video đang phát trên trang; 0 nếu không biết), names, size, ext, validator ('strong'|'weak'|'lm'|'none'|''), expectDur (giây, từ playlist; 0 nếu không biết) }
export async function validateParts(opts) {
  const t0 = Date.now();
  const out = { state: 'unknown', findings: [], checked: [], notChecked: [NOT_CHECKED], ms: 0, limits: { timeMs: LIMITS.timeMs } };
  const add = (kind, code, msg) => out.findings.push({ kind, code, msg });
  let release = null;
  try {
    release = mem.tryReserve(MB);
    if (!release) { add('insufficient', 'ram-busy', 'Bỏ qua bước kiểm tra vì bộ nhớ đang bận (ưu tiên cho việc tải).'); return finish(out, t0); }
    const blob = await store.partsBlob(opts.names);
    if (opts.size && blob.size !== opts.size) add('evidence', 'size-mismatch', `Tổng kích thước các tệp tạm (${blob.size}) khác kích thước dự kiến (${opts.size}).`);
    if (MP4_EXT.has(String(opts.ext || '').toLowerCase())) {
      const ctl = new Ctl(LIMITS);
      const res = await scanFile({ size: blob.size, read: async (o, l) => new Uint8Array(await blob.slice(o, o + l).arrayBuffer()) }, ctl);
      out.findings.push(...res.findings);
      out.checked.push('cấu trúc container');
      if (res.info.tracks && res.info.tracks.length) out.checked.push('metadata track');
      if (res.info.timing) out.checked.push('thời lượng (có tính timescale/edit list)');
      if (res.info.coverage) out.checked.push('phạm vi chunk so với vùng dữ liệu');
      out.stats = { boxes: res.info.boxes, bytesRead: ctl.hdr + ctl.tab, reads: ctl.reads };
      if (opts.expectDur > 0 && res.info.timing) {
        const got = res.info.timing.trackSec, tol = Math.max(2, opts.expectDur * 0.03);
        if (Math.abs(got - opts.expectDur) > tol) add('evidence', 'dur-vs-playlist', `Thời lượng tệp ${got.toFixed(1)} s khác tổng thời lượng các đoạn trong playlist ${opts.expectDur.toFixed(1)} s.`);
        else out.checked.push('thời lượng so với playlist');
      }
      if (opts.pageDur > 0 && res.info.timing) {
        const got = res.info.timing.trackSec, tol = Math.max(3, opts.pageDur * 0.05);
        if (Math.abs(got - opts.pageDur) > tol) add('evidence', 'dur-vs-page', `Thời lượng tệp ${got.toFixed(1)} s khác thời lượng video đang phát trên trang lúc bấm tải (${opts.pageDur} s) — có thể đã tải nhầm nội dung (vd quảng cáo).`);
        else out.checked.push('thời lượng so với video đang phát');
      }
    } else add('insufficient', 'format', `Định dạng .${opts.ext || '?'} chưa có bộ kiểm tra cấu trúc.`);
    for (const f of opts.extra || []) add(f.kind, f.code, f.msg);
    if (opts.validator && VALIDATOR_LABEL[opts.validator]) add('info', 'validator-' + opts.validator, VALIDATOR_LABEL[opts.validator]);
  } catch (e) {
    add('insufficient', 'internal', 'Lỗi bất ngờ trong bộ kiểm tra (đã bỏ qua, không ảnh hưởng tệp): ' + (e && e.message));
  } finally { if (release) release(); }
  return finish(out, t0);
}

function finish(out, t0) {
  out.ms = Date.now() - t0;
  const ev = out.findings.filter((f) => f.kind === 'evidence'), ins = out.findings.filter((f) => f.kind === 'insufficient');
  out.state = ev.length ? 'suspect' : ins.length || !out.checked.length ? 'unknown' : 'ok';
  return out;
}

// Văn bản hiển thị (một nơi duy nhất để giao diện và test dùng chung).
export function describe(ig) {
  if (!ig) return null;
  const msgs = (k, n) => ig.findings.filter((f) => f.kind === k).slice(0, n).map((f) => f.msg);
  const notes = ig.findings.filter((f) => f.kind === 'info' && (f.code.startsWith('validator-') || f.code.startsWith('hls-'))).map((f) => f.msg);
  const tail = ' Chưa kiểm tra ' + NOT_CHECKED + ', nên chưa thể khẳng định video phát đầy đủ.';
  if (ig.state === 'suspect') return ['Hoàn tất nhưng có dấu hiệu bất thường (chưa kết luận nguyên nhân): ' + msgs('evidence', 3).join(' ') + tail, ...notes].join(' ');
  if (ig.state === 'unknown') return ['Hoàn tất. Không đủ thông tin để xác thực: ' + (msgs('insufficient', 2).join(' ') || 'chưa có bước kiểm tra phù hợp.') + tail, ...notes].join(' ');
  return ['Hoàn tất. Đã kiểm tra: ' + ig.checked.join(', ') + ' — đạt.' + tail, ...notes].join(' ');
}

// Global Memory Manager: ngân sách RAM dùng chung cho buffer của MỌI tác vụ (bộ đệm ghi Range, đoạn HLS/DASH chờ ghi, giải mã).
// reserve() chờ khi hết chỗ (backpressure) nhưng không bao giờ bế tắc: luôn cấp khi không còn ai giữ chỗ,
// và hàng đợi ưu tiên số nhỏ trước (đoạn cần ghi kế tiếp có priority 0).

const MB = 1048576;
const android = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
export const DEFAULT_MB = android ? 64 : 128;

let total = DEFAULT_MB * MB, used = 0, peak = 0, seq = 0;
const waiters = [];

export function configure(mb) { total = Math.max(16, +mb || DEFAULT_MB) * MB; pump(); }
export const stats = () => ({ total, used, peak, waiting: waiters.length });
export function resetStats() { peak = used; }

function grant(n) { used += n; if (used > peak) peak = used; let done = false; return () => { if (!done) { done = true; used -= n; pump(); } }; }

function pump() {
  waiters.sort((a, b) => a.prio - b.prio || a.seq - b.seq);
  while (waiters.length) {
    const w = waiters[0];
    if (!(used + w.n <= total || used === 0)) break; // đầu hàng chưa vừa: chờ (giữ thứ tự ưu tiên)
    waiters.shift();
    if (w.sig) w.sig.removeEventListener('abort', w.onAbort);
    w.res(grant(w.n));
  }
}

// Cấp thử ngay, không chờ: trả release hoặc null nếu hết chỗ / đang có người chờ trước (giữ công bằng).
export function tryReserve(n) {
  n = Math.max(0, Math.round(n));
  if (!n) return () => {};
  return !waiters.length && (used + n <= total || used === 0) ? grant(n) : null;
}

// Trả về Promise<release>. n <= 0 -> cấp ngay (release no-op).
// o.force: cấp ngay dù vượt ngân sách (chỉ dành cho đoạn cần ghi kế tiếp — nếu phải chờ sẽ bế tắc vì ngân sách đang đầy bởi các đoạn chờ nó).
export function reserve(n, o = {}) {
  n = Math.max(0, Math.round(n));
  if (!n) return Promise.resolve(() => {});
  if (o.force) return Promise.resolve(grant(n));
  const sig = o.signal;
  if (sig && sig.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  if (!waiters.length && (used + n <= total || used === 0)) return Promise.resolve(grant(n));
  return new Promise((res, rej) => {
    const w = { n, prio: o.priority ?? 1, seq: seq++, res, sig };
    w.onAbort = () => { const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1); rej(new DOMException('Aborted', 'AbortError')); pump(); };
    if (sig) sig.addEventListener('abort', w.onAbort, { once: true });
    waiters.push(w);
    pump();
  });
}

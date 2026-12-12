// Scheduler toàn cục: (1) tối đa N tác vụ chạy mạng cùng lúc (còn lại xếp hàng FIFO),
// (2) tổng số kết nối của mọi tác vụ <= maxConns, chia theo max-min fairness (tác vụ cần ít thì nhường phần dư cho tác vụ cần nhiều).

const android = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
export const DEFAULTS = { maxTasks: android ? 2 : 3, maxConns: android ? 12 : 24 };
const cfg = { ...DEFAULTS };
const running = new Set();
const queue = [];                 // { id, res, rej, sig, onAbort, prio }
const members = new Map();        // id -> () => nhu cầu kết nối hiện tại
let seq = 0;
const listeners = new Set();

export function configure(o = {}) {
  if (Number.isInteger(o.maxTasks) && o.maxTasks >= 1) cfg.maxTasks = Math.min(12, o.maxTasks);
  if (Number.isInteger(o.maxConns) && o.maxConns >= 2) cfg.maxConns = Math.min(64, o.maxConns);
  pump();
}
export const config = () => ({ ...cfg });
export const stats = () => ({ running: running.size, queued: queue.length, members: members.size });
export const onChange = (f) => { listeners.add(f); return () => listeners.delete(f); };

function pump() {
  queue.sort((a, b) => a.prio - b.prio || a.seq - b.seq);
  while (queue.length && running.size < cfg.maxTasks) {
    const w = queue.shift();
    if (w.sig) w.sig.removeEventListener('abort', w.onAbort);
    running.add(w.id);
    w.res(() => { if (running.delete(w.id)) pump(); });
  }
  for (const f of listeners) { try { f(); } catch { /* bỏ */ } }
}

// Trả về Promise<release>. prio nhỏ chạy trước (tác vụ đang tiếp tục = 0). Gọi release() khi hết giai đoạn dùng mạng.
export function acquireSlot(id, o = {}) {
  if (o.signal && o.signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((res, rej) => {
    const w = { id, res, rej, sig: o.signal, prio: o.priority ?? 1, seq: seq++ };
    w.onAbort = () => { const i = queue.indexOf(w); if (i >= 0) queue.splice(i, 1); rej(new DOMException('Aborted', 'AbortError')); };
    if (o.signal) o.signal.addEventListener('abort', w.onAbort, { once: true });
    queue.push(w);
    pump();
  });
}
export const queuePosition = (id) => { const i = queue.findIndex((w) => w.id === id); return i < 0 ? 0 : i + 1; };

// Đăng ký nhu cầu kết nối của một tác vụ đang chạy.
export function join(id, demand) { members.set(id, demand); return () => members.delete(id); }

// Số kết nối tác vụ id được dùng ngay lúc này (>= 1). Max-min fairness trên ngân sách maxConns.
export function allowed(id) {
  const ds = [...members].map(([k, f]) => [k, Math.max(1, Math.round(f() || 1))]);
  if (!ds.length) return cfg.maxConns;
  let left = cfg.maxConns, pending = ds.slice().sort((a, b) => a[1] - b[1]);
  const share = new Map();
  while (pending.length) {
    const fair = Math.floor(left / pending.length);
    const [k, d] = pending[0];
    if (d <= fair) { share.set(k, d); left -= d; pending.shift(); }
    else { for (const [kk] of pending) share.set(kk, Math.max(1, fair)); break; }
  }
  return share.get(id) ?? cfg.maxConns;
}

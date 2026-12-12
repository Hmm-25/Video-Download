// Tải byte có kiểm soát (timeout khi treo mạng, retry có backoff, kiểm tra chuyển hướng) và
// tải tệp lớn theo nhiều kết nối song song bằng HTTP Range, ghi thành các tệp phần trong OPFS (có thể tiếp tục).

import { parseContentRange, checkRange, classifyValidator } from './range.js';
import { isSafeUrl, UserError, HttpError, hostOf, sleepAbortable } from './util.js';
import * as mem from './budget.js';
import * as store from './storage.js';
import { withRetry as retry, parseRetryAfter } from './retry.js';
export { RetryBudget } from './retry.js';

export const STALL_MS = 25000;
// Máy chủ bỏ qua Range và đang trả cả tệp: không phải lỗi, mà là tín hiệu để đổi sang đường tải khác.
export class NoRangeError extends UserError {
  constructor(msg) { super(msg); this.name = 'NoRangeError'; }
}
export class NetError extends Error {
  constructor(msg) { super(msg); this.name = 'NetError'; this.userMessage = msg; }
}

// range: {off,len} | null. Trả về { buf, status, total, etag, lm }.
export async function getBytes(url, o = {}) {
  if (!isSafeUrl(url)) throw new UserError('Địa chỉ không được phép (mạng nội bộ hoặc giao thức không hỗ trợ).');
  const ctl = new AbortController();
  const parent = o.signal;
  const onAbort = () => ctl.abort();
  if (parent) { if (parent.aborted) throw new DOMException('Aborted', 'AbortError'); parent.addEventListener('abort', onAbort, { once: true }); }
  let stalled = false, timer = null;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; ctl.abort(); }, o.stallMs || STALL_MS); };
  let got = 0;
  try {
    arm();
    const headers = {};
    if (o.range) headers.Range = `bytes=${o.range.off}-${o.range.off + o.range.len - 1}`;
    const r = await fetch(url, { signal: ctl.signal, credentials: 'include', headers, cache: 'no-store' });
    if (!r.ok) throw new HttpError(r.status, parseRetryAfter(r.headers.get('retry-after')));
    if (!isSafeUrl(r.url)) throw new UserError('Bị chuyển hướng tới địa chỉ không được phép.');
    if (/text\/html/i.test(r.headers.get('content-type') || '')) throw new UserError('Máy chủ trả về trang web thay vì dữ liệu video.');
    const cr = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(r.headers.get('content-range') || '');
    const info = { status: r.status, total: cr && cr[3] !== '*' ? +cr[3] : 0, start: cr ? +cr[1] : 0, etag: r.headers.get('etag') || '', lm: r.headers.get('last-modified') || '' };
    if (o.range && r.status === 200) {
      const cl = +r.headers.get('content-length') || 0;
      if (o.expectRange) throw new NoRangeError('Máy chủ không hỗ trợ tải theo vùng (Range).');
      if (cl > 64 * 1048576) throw new NoRangeError('Máy chủ bỏ qua yêu cầu Range và trả cả tệp lớn.');
    }
    const rd = r.body.getReader();
    const parts = [];
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      parts.push(value); got += value.length;
      if (o.onBytes) o.onBytes(value.length);
      arm();
    }
    let buf;
    if (parts.length === 1) buf = parts[0];
    else { buf = new Uint8Array(got); let p = 0; for (const x of parts) { buf.set(x, p); p += x.length; } }
    if (o.range && r.status === 200) {
      if (buf.length < o.range.off + o.range.len) throw new UserError('Dữ liệu trả về ngắn hơn vùng yêu cầu.');
      buf = buf.subarray(o.range.off, o.range.off + o.range.len);
    }
    if (o.range && r.status === 206 && buf.length !== o.range.len && !(info.total && o.range.off + buf.length === info.total)) throw new NetError(`Dữ liệu thiếu (${buf.length}/${o.range.len} byte).`);
    return { buf, ...info };
  } catch (e) {
    if (o.onBytes && got) o.onBytes(-got);
    if (stalled && !(parent && parent.aborted)) throw new NetError('Mất kết nối: không nhận được dữ liệu trong ' + Math.round((o.stallMs || STALL_MS) / 1000) + ' giây.');
    throw e;
  } finally {
    clearTimeout(timer);
    if (parent) parent.removeEventListener('abort', onAbort);
  }
}

// Giữ chữ ký cũ; thực thi ở retry.js (backoff mũ + jitter, Retry-After, phân loại lỗi, ngân sách, ngắt mạch).
export const withRetry = (fn, signal, tries = 5, opts = {}) => retry(fn, signal, tries, opts);

// Tùy chọn thử lại dùng chung cho tác vụ: khóa theo máy chủ, ngân sách, báo hiệu 429/503 cho bộ điều khiển kết nối.
export const ropts = (h, url) => ({ key: hostOf(url), budget: h && h.budget, onRate: h && h.onRate, onRetry: h && h.onRetry });

const MB = 1048576;
const BUF = 1 * MB; // bộ đệm ghi mỗi kết nối (2 bộ: nhận dữ liệu trong lúc ghi bộ kia)
const BUF_FAST = 4 * MB; // kết nối rất nhanh (≥ 8 MB/s): ghi lô lớn hơn để giảm số lần ghi OPFS
const bufFor = (sizer) => (sizer && sizer.rate >= 8 * MB ? BUF_FAST : BUF);
const hex = (n, w) => n.toString(16).padStart(w, '0');
// Tên tệp chunk tự mô tả: c<offset 10 hex>_<độ dài dự kiến hex>. Kích thước THẬT của tệp (đã đóng) cho biết phần đã có:
// tệp bị ngắt giữa chừng vẫn giữ phần đầu hợp lệ [offset, offset + size).
const CHUNK_RE = /c([0-9a-f]{10})_([0-9a-f]+)$/;

// Chọn kích thước chunk theo tốc độ đo thật của từng kết nối (mục tiêu ~3 giây/chunk, giữ trong 4–16 MB),
// bù độ trễ đầu (TTFB) và chia nhỏ phần đuôi để mọi kết nối cùng kết thúc.
export class ChunkSizer {
  constructor(total, conns, fixedMB = 0) { this.total = total; this.conns = conns; this.fixed = fixedMB * MB; this.rate = 0; this.ttfb = 0; }
  record(bytes, ms, ttfbMs) {
    const dt = ms - ttfbMs;
    if (bytes < 256 * 1024 || dt < 300) return;
    const r = bytes / (dt / 1000);
    this.rate = this.rate ? this.rate * 0.7 + r * 0.3 : r;
    this.ttfb = this.ttfb ? this.ttfb * 0.7 + ttfbMs * 0.3 : ttfbMs;
  }
  base() {
    if (this.fixed) return this.fixed;
    if (this.total <= 24 * MB) return Math.max(512 * 1024, Math.ceil(this.total / this.conns));
    if (!this.rate) return 6 * MB;
    const byTime = this.rate * 3;                           // ~3 s mỗi chunk
    const byOverhead = this.rate * (this.ttfb / 1000) * 8;  // overhead TTFB < ~12%
    return Math.max(4 * MB, Math.min(16 * MB, Math.round(Math.max(byTime, byOverhead) / MB) * MB));
  }
  next(remaining, active) {
    const b = this.base();
    const n = Math.max(1, active || this.conns);
    if (remaining <= b * n) return Math.max(Math.min(remaining, MB), Math.min(b, Math.ceil(remaining / n / MB) * MB)); // đuôi
    return b;
  }
}

const bufPool = [];
const takeBuf = (n) => { const i = bufPool.findIndex((b) => b.length === n); return i >= 0 ? bufPool.splice(i, 1)[0] : new Uint8Array(n); };
const putBuf = (b) => { if (bufPool.length < 64) bufPool.push(b); };

// Một lần thử tải [off, off+len) vào tệp OPFS, ghi streaming (không giữ cả chunk trong RAM).
// Luôn đóng tệp (kể cả khi lỗi/hủy) để phần đã nhận được giữ lại; lỗi mang e.partial = số byte đã ghi.
async function fetchToFile(h, url, prefix, off, len, ctx) {
  const root = await navigator.storage.getDirectory();
  const name = prefix + 'c' + hex(off, 10) + '_' + hex(len, 1);
  const BS = bufFor(ctx.sizer);
  const release = await mem.reserve(2 * BS, { signal: ctx.signal, priority: 1 });
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  ctx.signal.addEventListener('abort', onAbort, { once: true });
  let stalled = false, timer = null;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; ctl.abort(); }, STALL_MS); };
  let w = null, got = 0, bufA = takeBuf(BS), bufB = takeBuf(BS), cur = bufA, fill = 0, pending = Promise.resolve();
  const t0 = Date.now();
  let ttfb = 0;
  const flush = async () => {
    if (!fill) return;
    await pending;
    const view = cur.subarray(0, fill);
    pending = w.write(view);
    got += fill; fill = 0;
    cur = cur === bufA ? bufB : bufA;
  };
  try {
    arm();
    const r = await fetch(url, { signal: ctl.signal, credentials: 'include', headers: { Range: `bytes=${off}-${off + len - 1}` }, cache: 'no-store' });
    if (!r.ok) throw new HttpError(r.status, parseRetryAfter(r.headers.get('retry-after')));
    if (!isSafeUrl(r.url)) throw new UserError('Bị chuyển hướng tới địa chỉ không được phép.');
    if (/text\/html/i.test(r.headers.get('content-type') || '')) throw new UserError('Máy chủ trả về trang web thay vì dữ liệu video.');
    const cr = parseContentRange(r.headers.get('content-range'));
    let declared = len, short = false;
    if (r.status !== 206 || !cr || cr.start !== off) throw new NoRangeError('Máy chủ trả về vùng dữ liệu không đúng (Range).');
    if (ctx.strict) { // cờ rangeStrict: kiểm Content-Range đầy đủ (điểm kết thúc, tổng dung lượng) và nhận phản hồi ngắn hợp lệ
      const ck = checkRange(cr, off, len, ctx.total);
      if (!ck.ok) throw new NoRangeError('Máy chủ trả về vùng dữ liệu không đúng (Range): ' + ck.why + '.');
      if (ck.short) { declared = ck.declared; short = true; }
    }
    const et = r.headers.get('etag') || '';
    if (et && ctx.etag && et !== ctx.etag) throw new UserError('Tệp trên máy chủ đã thay đổi trong lúc tải.');
    const lm = r.headers.get('last-modified') || '';
    if (lm && ctx.lm && lm !== ctx.lm) throw new UserError('Tệp trên máy chủ đã thay đổi trong lúc tải.');
    ttfb = Date.now() - t0;
    w = await (await root.getFileHandle(name, { create: true })).createWritable();
    const rd = r.body.getReader();
    let read = 0;
    for (;;) {
      const rr = await rd.read();
      if (rr.done) break;
      arm();
      let value = rr.value, p = 0;
      if (read + value.length > declared) value = value.subarray(0, declared - read); // máy chủ trả dư: bỏ phần thừa
      while (p < value.length) {
        const n = Math.min(value.length - p, BS - fill);
        cur.set(value.subarray(p, p + n), fill);
        fill += n; p += n;
        if (fill >= BS) await flush();
      }
      read += value.length;
      if (ctx.onBytes) ctx.onBytes(value.length);
      if (read >= declared) { rd.cancel().catch(() => {}); break; }
    }
    await flush(); await pending;
    await w.close(); w = null;
    ctx.sizer.record(got, Date.now() - t0, ttfb);
    return { got, short: short && got === declared };
  } catch (e) {
    let err = e;
    if (w) { try { await flush(); await pending; await w.close(); } catch { try { await w.abort(); } catch { /* bỏ */ } got = 0; } w = null; }
    if (!got) await store.removeMany([name]);
    if (stalled && !ctx.signal.aborted) err = new NetError('Mất kết nối: không nhận được dữ liệu trong ' + STALL_MS / 1000 + ' giây.');
    err.partial = got;
    throw err;
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', onAbort);
    putBuf(bufA); putBuf(bufB);
    release();
  }
}

// Tải song song theo Range. Trả về null nếu máy chủ không hỗ trợ Range/không biết kích thước (gọi bên ngoài dùng đường khác).
// h: { signal, progress(loaded,total), threads, budget, onRate, precheck, onProbe, target?() (số kết nối được phép), chunkMB? }
// prefix: tiền tố tệp OPFS, resume: {etag, lm, total} | null
export async function rangedDownload(h, url, prefix, resume) {
  const sig = h.signal;
  // Lỗi mạng/bị chặn (kể cả redirect tới địa chỉ nội bộ) được ném ra ngoài, KHÔNG âm thầm đổi sang đường tải khác.
  let probe;
  try { probe = await withRetry(() => getBytes(url, { signal: sig, range: { off: 0, len: 1 }, stallMs: 15000 }), sig, 3, ropts(h, url)); } catch (e) { if (e instanceof NoRangeError) return null; throw e; }
  if (probe.status !== 206 || !probe.total) return null;
  const total = probe.total;
  if (h.precheck && !(await h.precheck(total))) return null;
  if (h.onProbe) h.onProbe({ total, etag: probe.etag, lm: probe.lm });
  if (resume && (resume.total !== total || (resume.etag && probe.etag && resume.etag !== probe.etag) || (resume.lm && probe.lm && resume.lm !== probe.lm))) resume = null;
  const cap = Math.max(1, Math.min(16, h.threads || 8));
  const root = await navigator.storage.getDirectory();

  // Các đoạn đã có (tệp đã đóng): [off, end, name]
  let have = [];
  const existing = await store.listPrefix(prefix + 'c');
  if (resume) {
    for (const nm of existing) {
      const m = CHUNK_RE.exec(nm);
      if (!m) { await store.removeMany([nm]); continue; } // định dạng không nhận ra hoặc rác
      try {
        const f = await (await root.getFileHandle(nm)).getFile();
        const off = parseInt(m[1], 16);
        if (f.size > 0 && off + f.size <= total) have.push([off, off + f.size, nm]); else await store.removeMany([nm]);
      } catch { /* bỏ */ }
    }
    have.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < have.length; i++) if (have[i][0] < have[i - 1][1]) { await store.removeMany(have.map((x) => x[2])); have = []; break; } // chồng lấn: bỏ hết, tải lại
  } else await store.removeMany(existing);

  // Khoảng còn thiếu
  const gaps = [];
  { let pos = 0; for (const [a, b] of have) { if (a > pos) gaps.push([pos, a]); pos = Math.max(pos, b); } if (pos < total) gaps.push([pos, total]); }
  let loaded = have.reduce((s, x) => s + (x[1] - x[0]), 0);
  const report = () => h.progress(Math.max(0, Math.min(loaded, total)), total);
  report();

  const sizer = new ChunkSizer(total, cap, h.chunkMB || 0);
  let active = 0;
  const target = () => Math.max(1, Math.min(cap, h.target ? h.target() : cap));
  const remaining = () => gaps.reduce((s, g) => s + g[1] - g[0], 0);
  const alloc = () => {
    if (!gaps.length) return null;
    const g = gaps[0];
    const len = Math.min(sizer.next(remaining(), Math.min(target(), cap)), g[1] - g[0]);
    const c = { off: g[0], len };
    if (len >= g[1] - g[0]) gaps.shift(); else g[0] += len;
    return c;
  };
  const child = new AbortController();
  const onP = () => child.abort();
  sig.addEventListener('abort', onP, { once: true });
  const ctx = { signal: child.signal, etag: probe.etag, lm: probe.lm, total, strict: h.rangeStrict !== false, sizer, onBytes: (d) => { loaded += d; report(); } };
  const worker = async (id) => {
    for (;;) {
      while (id >= target() && gaps.length) await sleepAbortable(200, child.signal); // bị bộ điều khiển kết nối "đỗ"
      const c = alloc();
      if (!c) return;
      let { off, len } = c;
      active++;
      let stuck = 0;
      try {
        while (len > 0) {
          let shortOk = false;
          await withRetry(async () => {
            shortOk = false;
            try {
              const r = await fetchToFile(h, url, prefix, off, len, ctx);
              off += r.got; len -= r.got; // vị trí byte luôn tiến đúng số byte đã ghi: chunk kế tiếp bắt đầu đúng chỗ, không ghi trùng
              if (len > 0) { if (r.short) shortOk = true; else throw new NetError('Dữ liệu thiếu (' + len + ' byte).'); }
            } catch (e) { if (e.partial) { off += e.partial; len -= e.partial; } if (len <= 0) return; throw e; }
          }, child.signal, 5, ropts(h, url));
          // 206 hợp lệ nhưng ngắn: xin tiếp phần còn lại ngay (không backoff, không tính retry); chặn vòng lặp không tiến triển
          if (shortOk && len > 0) { if (++stuck > 512) throw new NetError('Máy chủ liên tục trả đoạn ngắn hơn yêu cầu.'); } else stuck = 0;
        }
      } finally { active--; }
    }
  };
  try {
    await Promise.all(Array.from({ length: cap }, (_, i) => worker(i).catch((e) => { child.abort(); throw e; })));
  } finally { sig.removeEventListener('abort', onP); }

  // Kiểm tra toàn vẹn: các tệp phải ghép kín [0, total) không hở, không chồng
  const all = [];
  for (const nm of await store.listPrefix(prefix + 'c')) {
    const m = CHUNK_RE.exec(nm);
    if (!m) continue;
    const f = await (await root.getFileHandle(nm)).getFile();
    all.push({ off: parseInt(m[1], 16), size: f.size, name: nm });
  }
  all.sort((a, b) => a.off - b.off);
  let pos = 0;
  for (const x of all) { if (x.off !== pos) throw new UserError('Dữ liệu tải về không liền mạch (thiếu hoặc chồng vùng).'); pos += x.size; }
  if (pos !== total) throw new UserError(`Dữ liệu tải về không đủ (${pos}/${total} byte).`);
  return { names: all.map((x) => x.name), size: total, etag: probe.etag, lm: probe.lm, validator: classifyValidator(probe.etag, probe.lm), chunks: all.length, sizer: { rate: sizer.rate, ttfb: sizer.ttfb } };
}

// Dự phòng khi máy chủ không hỗ trợ Range: một kết nối, ghi nối tiếp thành tệp phần (không tiếp tục được).
export async function streamDownload(h, url, prefix) {
  const sig = h.signal;
  if (!isSafeUrl(url)) throw new UserError('Địa chỉ nguồn không được phép tải.');
  await store.removeMany(await store.listPrefix(prefix));
  const ctl = new AbortController();
  const onP = () => ctl.abort();
  sig.addEventListener('abort', onP, { once: true });
  let stalled = false, timer = null;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; ctl.abort(); }, STALL_MS); };
  const parts = new store.Parts(prefix + 'p');
  try {
    arm();
    const r = await fetch(url, { signal: ctl.signal, credentials: 'include' });
    if (!r.ok) throw new HttpError(r.status);
    if (!isSafeUrl(r.url)) throw new UserError('Bị chuyển hướng tới địa chỉ không được phép.');
    if (/text\/html/i.test(r.headers.get('content-type') || '')) throw new UserError('Máy chủ trả về trang web thay vì video.');
    const total = +r.headers.get('content-length') || 0;
    const rd = r.body.getReader();
    let loaded = 0;
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      await parts.write(value); await parts.endItem();
      loaded += value.length; h.progress(loaded, total);
      arm();
    }
    await parts.close();
    if (total && loaded !== total) throw new UserError(`Dữ liệu tải về không đủ (${loaded}/${total} byte).`);
    return { names: parts.names(), size: loaded };
  } catch (e) {
    await parts.abort();
    if (stalled && !sig.aborted) throw new NetError('Mất kết nối: không nhận được dữ liệu trong ' + STALL_MS / 1000 + ' giây.');
    throw e;
  } finally { clearTimeout(timer); sig.removeEventListener('abort', onP); }
}

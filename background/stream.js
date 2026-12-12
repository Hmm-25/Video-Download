// Engine cho nguồn dạng đoạn (HLS/DASH): tải các luồng (video, audio riêng) ra tệp phần OPFS theo thứ tự,
// rồi ghép thành MP4/MKV (không mã hóa lại) hoặc giữ định dạng gốc. Có tạm dừng/tiếp tục theo mục (segment).
//
// h: { task, signal, prefix, settings, rs, save(), phase(status,msg), progress(loaded,total,est,pct) }
// rs (trạng thái tiếp tục): { sig, streams:[{ parts:[{name,size}], sizes:[], done, file? }], dl:boolean }

import { UserError, sleepAbortable } from './util.js';
import * as store from './storage.js';
import { getBytes, withRetry, rangedDownload, streamDownload, ropts } from './direct.js';
import { Collector, TsDemux, Fmp4Demux, splitFmp4File, buildMp4Header, sniff, RemuxUnsupported } from './mux.js';
import { writeMkv } from './mkv.js';
import * as mem from './budget.js';

const WINDOW = 64; // giới hạn cứng số đoạn chạy trước đoạn cần ghi (RAM do bộ quản lý toàn cục giữ)

export const planSig = (plan) => plan.streams.map((s) => (s.file ? 'f' : s.items.length)).join(',');

function ivOf(key, seq) {
  const iv = new Uint8Array(16);
  if (key.iv) {
    const hx = key.iv.padStart(32, '0');
    for (let k = 0; k < 16; k++) iv[k] = parseInt(hx.substr(k * 2, 2), 16);
  } else new DataView(iv.buffer).setUint32(12, seq >>> 0);
  return iv;
}

async function dlItems(h, si, s, st, tally, share) {
  const sig = h.signal;
  const items = s.items, n = items.length;
  const parts = new store.Parts(h.prefix + 's' + si + '_', st.parts || []);
  const sizes = (st.sizes || []).slice();
  const persist = () => { st.parts = parts.parts.map((p) => ({ ...p })); st.sizes = sizes.slice(); h.save(); };
  parts.onRotate = persist;
  let nextI = sizes.length, nextW = sizes.length;
  tally.item(nextW, sizes.reduce((a, b) => a + b, 0));
  const child = new AbortController();
  const onP = () => child.abort();
  sig.addEventListener('abort', onP, { once: true });
  const csig = child.signal;
  const bufs = new Map();
  const held = new Map(); // chỉ số đoạn -> hàm trả chỗ RAM
  let avg = 1.5 * 1048576, nAvg = 0;
  const keys = new Map();
  const getKey = (u) => {
    if (!keys.has(u)) {
      keys.set(u, withRetry(() => getBytes(u, { signal: csig }), csig, 4, ropts(h, u)).then((r) => {
        if (r.buf.length !== 16) throw new UserError('Khóa AES-128 không hợp lệ.');
        return crypto.subtle.importKey('raw', r.buf, 'AES-CBC', false, ['decrypt']);
      }));
    }
    return keys.get(u);
  };
  const firstMedia = items.findIndex((x) => !x.init);
  const fetchItem = async (i) => {
    const it = items[i];
    let buf = (await withRetry(() => getBytes(it.u, { signal: csig, range: it.br, onBytes: (d) => tally.bytes(d) }), csig, 4, ropts(h, it.u))).buf;
    if (it.key) {
      try { buf = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: ivOf(it.key, it.seq) }, await getKey(it.key.uri), buf)); } catch (e) {
        if (e.name === 'AbortError' || e instanceof UserError || e.name === 'HttpError' || e.name === 'NetError') throw e;
        throw new UserError('Giải mã AES-128 thất bại (khóa hoặc dữ liệu không đúng).');
      }
    }
    if (!buf.length) throw new UserError('Máy chủ trả về đoạn rỗng.');
    if (!it.init && !sniff(buf)) buf = unwrapTs(buf); // đoạn TS bị bọc sau một phần đầu giả (ví dụ ảnh PNG): bỏ phần đầu, giữ nguyên dữ liệu
    if (i === firstMedia && !sniff(buf)) {
      // Kèm vài byte đầu để biết máy chủ trả gì (JSON lỗi, ảnh, dữ liệu bọc...), không đoán nguyên nhân.
      const head = Array.from(buf.subarray(0, 12), (x) => x.toString(16).padStart(2, '0')).join(' ');
      const txt = String.fromCharCode(...buf.subarray(0, 40)).replace(/[^\x20-\x7e]/g, '.');
      throw new UserError(`Đoạn đầu tiên không phải dữ liệu video hợp lệ (có thể liên kết hết hạn, bị chặn hoặc dữ liệu được bọc/đổi định dạng). Dài ${buf.length} byte, byte đầu: ${head} | "${txt}".`);
    }
    return buf;
  };
  let chain = Promise.resolve();
  const flush = () => (chain = chain.then(async () => {
    while (bufs.has(nextW)) {
      const b = bufs.get(nextW);
      bufs.delete(nextW);
      await parts.write(b);
      { const r = held.get(nextW); if (r) { held.delete(nextW); r(); } }
      sizes.push(b.length);
      await parts.endItem();
      nextW++;
      tally.item(1, b.length, true);
    }
  }));
  // Xin chỗ RAM cho đoạn i: đoạn cần ghi kế tiếp luôn được cấp (tránh bế tắc); đoạn khác chờ tới khi có chỗ.
  const reserveFor = async (i, bytes) => {
    for (;;) {
      if (i <= nextW) return mem.reserve(bytes, { force: true });
      if (i - nextW < WINDOW) { const r = mem.tryReserve(bytes); if (r) return r; }
      await sleepAbortable(30, csig);
    }
  };
  const worker = async (wid) => {
    for (;;) {
      while (wid >= share() && nextI < n) await sleepAbortable(200, csig); // bị bộ chia kết nối "đỗ"
      const i = nextI++;
      if (i >= n) return;
      const it = items[i];
      const est = it.br && it.br.len ? it.br.len : avg;
      const r0 = await reserveFor(i, est);
      let buf;
      try { buf = await fetchItem(i); } catch (e) { r0(); throw e; }
      r0();
      avg = nAvg ? avg * 0.8 + buf.length * 0.2 : buf.length; nAvg++;
      held.set(i, await mem.reserve(buf.length, { force: true }));
      bufs.set(i, buf);
      await flush();
    }
  };
  const threads = Math.max(1, Math.min(16, h.settings.connections || 8));
  try {
    await Promise.all(Array.from({ length: Math.max(1, Math.min(threads, n - nextI)) }, (_, w) => worker(w).catch((e) => { child.abort(); throw e; })));
    await chain;
    st.done = true;
  } finally {
    sig.removeEventListener('abort', onP);
    try { await chain.catch(() => {}); await parts.close(); persist(); } catch { /* ignore */ }
    for (const r of held.values()) r();
    held.clear(); bufs.clear();
  }
}

function makeTally(h, plan) {
  const t = { items: 0, itemsTotal: 0, loaded: 0, fileLoaded: 0, fileTotal: 0, hasFile: false };
  for (const s of plan.streams) { if (s.file) t.hasFile = true; else t.itemsTotal += s.items.length; }
  const out = {
    item(c, bytes, live) { t.items += c; if (!live) t.loaded += bytes; else t.loaded += 0; out.report(); },
    bytes(d) { t.loaded += d; out.report(); },
    file(l, tot) { t.fileLoaded = l; t.fileTotal = tot; out.report(); },
    report() {
      const loaded = t.loaded + t.fileLoaded;
      if (t.hasFile && !t.itemsTotal) { h.progress(loaded, t.fileTotal, false); return; }
      const pct = t.itemsTotal ? (t.items / t.itemsTotal) * 100 : 0;
      const est = t.items > 0 ? Math.round((t.loaded / t.items) * t.itemsTotal) : 0;
      h.progress(loaded, est, true, pct);
    }
  };
  return out;
}

const cum = (sizes, i) => { let o = 0; for (let k = 0; k < i; k++) o += sizes[k]; return o; };
const extOf = { ts: 'ts', fmp4: 'mp4', packed: 'aac' };

export async function runPlan(h, plan) {
  const sig = h.signal;
  const sgn = planSig(plan);
  let rs = h.rs;
  if (rs && rs.finalized && rs.result) return rs.result;
  if (!rs || rs.sig !== sgn) {
    if (rs) await store.removeMany(await store.listPrefix(h.prefix));
    rs = h.rs = { sig: sgn, streams: plan.streams.map(() => ({ parts: [], sizes: [], done: false })), dl: false };
  }
  const tally = makeTally(h, plan);

  if (!rs.dl) {
    h.phase('running', 'Đang tải…');
    // Các luồng (video, âm thanh riêng) tải ĐỒNG THỜI, chia chung số kết nối được phép của tác vụ.
    const ctl = new AbortController();
    const onP = () => ctl.abort();
    sig.addEventListener('abort', onP, { once: true });
    const hh = Object.create(h, { signal: { value: ctl.signal } });
    const cap = Math.max(1, Math.min(16, h.settings.connections || 8));
    const todo = new Set();
    plan.streams.forEach((_, si) => { if (!rs.streams[si].done) todo.add(si); });
    const share = () => Math.max(1, Math.floor(Math.min(cap, h.target ? h.target() : cap) / Math.max(1, todo.size)));
    const one = async (si) => {
      const s = plan.streams[si], st = rs.streams[si];
      if (s.file) {
        const fh = { signal: ctl.signal, budget: h.budget, onRate: h.onRate, threads: h.settings.connections, target: share, progress: (l, t) => tally.file(l, t) };
        const r = await rangedDownload(fh, s.file, h.prefix + 's' + si + '_', st.file || null)
          || await streamDownload({ signal: ctl.signal, progress: (l, t) => tally.file(l, t) }, s.file, h.prefix + 's' + si + '_');
        st.file = { names: r.names, size: r.size, etag: r.etag || '', lm: r.lm || '', total: r.size };
        st.done = true; h.save();
      } else await dlItems(hh, si, s, st, tally, share);
      todo.delete(si);
    };
    try {
      await Promise.all([...todo].map((si) => one(si).catch((e) => { ctl.abort(); throw e; })));
    } finally { sig.removeEventListener('abort', onP); }
    rs.dl = true; h.save();
  }
  return finalize(h, plan, rs);
}

// Một số máy chủ đặt dữ liệu TS sau một phần đầu giả (ảnh PNG/JPEG/GIF). Dữ liệu video không bị mã hóa: tìm điểm bắt đầu của
// chuỗi gói TS (byte 0x47 lặp mỗi 188 byte, ít nhất 5 gói liên tiếp, không cờ lỗi/scramble) trong 4 MB đầu và bỏ phần đứng trước. Không thấy thì giữ nguyên.
function unwrapTs(buf) {
  const lim = Math.min(buf.length - 188 * 5, 4 << 20);
  for (let i = 1; i < lim; i++) {
    if (buf[i] !== 0x47) continue;
    let ok = true;
    for (let k = 0; k <= 4; k++) { const o = i + 188 * k; if (buf[o] !== 0x47 || buf[o + 1] & 0x80 || buf[o + 3] >> 6) { ok = false; break; } } // đồng bộ 0x47, không lỗi (TEI), không scramble
    if (ok) return buf.subarray(i);
  }
  return buf;
}

async function finalize(h, plan, rs) {
  const r = await finalizeInner(h, plan, rs);
  if (r && plan.boundaries) r.boundaries = plan.boundaries;
  return r;
}

async function finalizeInner(h, plan, rs) {
  const sig = h.signal;
  const names = (si) => (plan.streams[si].file ? rs.streams[si].file.names : rs.streams[si].parts.map((p) => p.name));
  const raws = [];
  for (let si = 0; si < plan.streams.length; si++) {
    const blob = await store.partsBlob(names(si));
    const head = new Uint8Array(await blob.slice(0, 400).arrayBuffer());
    raws.push({ blob, kind: sniff(head) });
  }
  const kind0 = raws[0].kind;
  const want = h.settings.format || 'auto';
  const dash = plan.proto === 'dash';
  let warn = plan.warn || '';
  const origResult = (why, err) => {
    if (!kind0) throw new UserError('Không nhận ra định dạng dữ liệu đã tải.');
    if (plan.streams.length > 1 && plan.streams[1].role === 'audio') warn = (warn ? warn + ' ' : '') + 'Âm thanh riêng không được ghép vào tệp gốc — chọn MP4 hoặc Auto để ghép.';
    if (why) warn = (warn ? warn + ' ' : '') + why;
    return { parts: names(0), size: rs.streams[0].file ? rs.streams[0].file.size : rs.streams[0].parts.reduce((a, p) => a + p.size, 0), ext: extOf[kind0], fmtLabel: kind0 === 'ts' ? 'TS gốc' : 'gốc', warn,
      suspect: err && err.configChange ? { code: 'config-change', msg: err.message + '; tệp được giữ ở dạng nối thô nên có thể không phát đúng (chưa kiểm chứng trên mọi trình phát).' } : undefined };
  };
  if (want === 'original' && !dash) return origResult('');

  h.phase('running', 'Đang ghép thành tệp hoàn chỉnh…', 'mux');
  h.progress(0, 0, false, 0);
  const data = new store.Parts(h.prefix + 'm');
  const col = new Collector(data);
  const total = plan.streams.reduce((a, s) => a + (s.file ? 1 : s.items.length), 0);
  let doneN = 0;
  const tick = () => { doneN++; if (!(doneN & 7)) h.progress(0, 0, false, Math.min(99, (doneN / total) * 100)); if (sig.aborted) throw new DOMException('Aborted', 'AbortError'); };
  try {
    for (let si = 0; si < plan.streams.length; si++) {
      const s = plan.streams[si], kind = raws[si].kind;
      if (si > 0 && s.role === 'audio' && col.tracks.some((t) => t.type === 'audio')) continue; // video đã có âm thanh
      if (!kind) throw new UserError('Không nhận ra định dạng dữ liệu của luồng ' + (s.role === 'audio' ? 'âm thanh' : 'video') + '.');
      const blob = raws[si].blob;
      if (kind === 'ts' || kind === 'packed') {
        const d = new TsDemux(col);
        let off = 0;
        const sizes = rs.streams[si].sizes;
        for (let i = 0; i < s.items.length; i++) {
          const b = new Uint8Array(await blob.slice(off, off + sizes[i]).arrayBuffer());
          off += sizes[i];
          if (kind === 'packed') await d.packed(b); else await d.push(b);
          await col.flush(); await data.endItem(); tick();
        }
        await d.flush();
      } else {
        const d = new Fmp4Demux(col);
        if (s.file) {
          await splitFmp4File(blob, async (a, b) => { await d.segment(new Uint8Array(await blob.slice(a, b).arrayBuffer())); await col.flush(); await data.endItem(); tick(); });
        } else {
          let off = 0;
          const sizes = rs.streams[si].sizes;
          for (let i = 0; i < s.items.length; i++) {
            await d.segment(new Uint8Array(await blob.slice(off, off + sizes[i]).arrayBuffer()));
            off += sizes[i];
            await col.flush(); await data.endItem(); tick();
          }
        }
      }
    }
    if (!col.totalSamples) throw new RemuxUnsupported('Không đọc được mẫu video/âm thanh nào.');
    await col.close();
  } catch (e) {
    await data.abort();
    if (e instanceof RemuxUnsupported) {
      if (dash) { // DASH: giữ video gốc (fMP4 nối liền) nếu có thể
        if (raws[0].kind === 'fmp4' && !plan.streams[0].file) return origResult('Không ghép được MP4 (' + e.message + '). Giữ video gốc, không có âm thanh riêng.');
        throw new UserError('Không ghép được tệp: ' + e.message);
      }
      return origResult('Không ghép được MP4/MKV (' + e.message + '). Giữ nguyên định dạng nguồn, không chuyển mã' + (e.configChange ? ' — KHÔNG ĐẢM BẢO PHÁT ĐÚNG sau điểm đổi cấu hình.' : '.'), e);
    }
    throw e;
  }

  const rawNames = [...new Set(raws.flatMap((_, si) => names(si)))];
  let result = null;
  if (want === 'mkv') {
    const mk = new store.Parts(h.prefix + 'k');
    try {
      const dblob = await store.partsBlob(data.names());
      const r = await writeMkv(col, (a, b) => store.readRange(dblob, a, b), { bytes: 0, async write(buf) { await mk.write(buf); this.bytes += buf.length; await mk.endItem(); } });
      await mk.close();
      await store.writeSmall(h.prefix + 'kh', r.head);
      await store.writeSmall(h.prefix + 'kt', r.tail);
      await store.removeMany(data.names());
      result = { parts: [h.prefix + 'kh', ...mk.names(), h.prefix + 'kt'], size: r.head.length + mk.bytes + r.tail.length, ext: 'mkv', fmtLabel: 'MKV', warn };
    } catch (e) {
      await mk.abort(); await store.removeMany([h.prefix + 'kh', h.prefix + 'kt']);
      if (!(e instanceof RemuxUnsupported)) { await data.abort(); throw e; }
      warn = (warn ? warn + ' ' : '') + 'Không ghi được MKV (' + e.message + ') — dùng MP4.';
    }
  }
  if (!result) {
    try {
      const { header } = buildMp4Header(col, data.bytes);
      await store.writeSmall(h.prefix + 'hdr', header);
      const expectDur = (plan.streams[0].items || []).reduce((x, it) => x + (it.init ? 0 : it.dur || 0), 0);
      result = { parts: [h.prefix + 'hdr', ...data.names()], size: header.length + data.bytes, ext: 'mp4', fmtLabel: 'MP4', warn, expectDur };
    } catch (e) {
      await data.abort();
      if (e instanceof RemuxUnsupported) return origResult('Không ghép được MP4 (' + e.message + '). Giữ định dạng gốc.');
      throw e;
    }
  }
  // giải phóng dữ liệu thô trước khi lưu (giảm đỉnh dung lượng)
  await store.removeMany(rawNames);
  for (const st of rs.streams) { st.parts = []; st.sizes = []; if (st.file) st.file.names = []; }
  rs.finalized = true; rs.result = result; h.save();
  return result;
}

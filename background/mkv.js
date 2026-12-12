// Ghi Matroska (MKV) từ bảng mẫu của Collector + tệp data (không mã hóa lại).
// Hỗ trợ: H.264 (avc1/avc3), HEVC (hvc1/hev1), AAC (mp4a). Codec khác -> RemuxUnsupported (giữ MP4/gốc).

import { RemuxUnsupported } from './mux.js';

const te = new TextEncoder();
const cat = (list) => {
  let n = 0;
  for (const x of list) n += x.length;
  const o = new Uint8Array(n);
  let p = 0;
  for (const x of list) { o.set(x, p); p += x.length; }
  return o;
};
const idb = (id) => { const a = []; let v = id; while (v > 0) { a.unshift(v & 255); v = Math.floor(v / 256); } return Uint8Array.from(a); };
const vint = (n) => {
  let l = 1;
  while (n >= 2 ** (7 * l) - 1) l++;
  const b = new Uint8Array(l);
  let v = n;
  for (let i = l - 1; i >= 0; i--) { b[i] = v % 256; v = Math.floor(v / 256); }
  b[0] |= 0x80 >> (l - 1);
  return b;
};
const size8 = (n) => { const b = new Uint8Array(8); b[0] = 1; let v = n; for (let i = 7; i >= 1; i--) { b[i] = v % 256; v = Math.floor(v / 256); } return b; };
const el = (id, ...p) => { const body = cat(p); return cat([idb(id), vint(body.length), body]); };
const uint = (n) => { const a = []; let v = n; do { a.unshift(v % 256); v = Math.floor(v / 256); } while (v > 0); return Uint8Array.from(a); };
const elu = (id, n) => el(id, uint(n));
const els = (id, s) => el(id, te.encode(s));
const f64 = (x) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, x); return b; };

function findBox(u, type, from = 0) {
  const t = te.encode(type);
  for (let i = from; i + 4 <= u.length; i++) if (u[i] === t[0] && u[i + 1] === t[1] && u[i + 2] === t[2] && u[i + 3] === t[3]) return i;
  return -1;
}
function codecInfo(t) {
  const e = t.entry;
  if (t.type === 'video') {
    for (const [fourcc, cid, cfg] of [['avcC', 'V_MPEG4/ISO/AVC', 'avcC'], ['hvcC', 'V_MPEGH/ISO/HEVC', 'hvcC']]) {
      const i = findBox(e, cfg, 36);
      if (i >= 4) { const sz = new DataView(e.buffer, e.byteOffset + i - 4, 4).getUint32(0); return { cid, priv: e.subarray(i + 4, i - 4 + sz) }; }
    }
    throw new RemuxUnsupported('Codec video (' + (t.codec || '?') + ') chưa hỗ trợ trong MKV.');
  }
  const i = findBox(e, 'esds', 28);
  if (i < 0) throw new RemuxUnsupported('Codec âm thanh (' + (t.codec || '?') + ') chưa hỗ trợ trong MKV.');
  // tìm DecoderSpecificInfo (tag 0x05)
  let p = i + 4 + 4;
  for (; p + 2 < e.length; p++) {
    if (e[p] === 0x05) {
      let l = 0, q = p + 1;
      while (e[q] & 0x80) { l = (l << 7) | (e[q] & 0x7f); q++; }
      l = (l << 7) | (e[q] & 0x7f); q++;
      if (l > 0 && l < 64 && q + l <= e.length) return { cid: 'A_AAC', priv: e.subarray(q, q + l) };
    }
  }
  throw new RemuxUnsupported('Không đọc được cấu hình AAC.');
}

// out: { write(buf), bytes } nhận các cluster; trả về {head, tail} để ghép thành [head, ...cluster, tail].
// readData(a, b) -> Promise<Uint8Array> đọc từ dữ liệu mẫu.
export async function writeMkv(col, readData, out) {
  const tr = col.tracks.filter((t) => t.n > 0);
  if (!tr.length) throw new RemuxUnsupported('Không có mẫu để ghi MKV.');
  const infos = tr.map(codecInfo);
  tr.forEach((t, i) => { t.mk = infos[i]; t.num = i + 1; });
  const origin = Math.min(...tr.map((t) => t.startSec + (t.minCts || 0) / t.timescale));

  // bảng offset từng mẫu + thời gian (ms)
  const S = tr.map((t) => {
    const off = new Float64Array(t.n);
    let s = 0;
    for (let c = 0; c < t.chunkOff.n; c++) { let o = t.chunkOff.a[c]; for (let k = 0; k < t.chunkCnt.a[c]; k++) { off[s] = o; o += t.sizes.a[s]; s++; } }
    return { t, off, i: 0, dts: 0 };
  });
  const decodeMs = (x) => (x.t.startSec - origin) * 1000 + (x.dts / x.t.timescale) * 1000;
  const durationMs = Math.max(...S.map((x) => (x.t.startSec - origin) * 1000 + (x.t.sumDur / x.t.timescale) * 1000));

  // phần đầu
  const ebml = el(0x1a45dfa3, elu(0x4286, 1), elu(0x42f7, 1), elu(0x42f2, 4), elu(0x42f3, 8), els(0x4282, 'matroska'), elu(0x4287, 4), elu(0x4285, 2));
  const info = el(0x1549a966, elu(0x2ad7b1, 1000000), els(0x4d80, 'Video Download'), els(0x5741, 'Video Download'), el(0x4489, f64(durationMs)));
  const tracks = el(0x1654ae6b, ...tr.map((t) => el(0xae, elu(0xd7, t.num), elu(0x73c5, t.num), elu(0x83, t.type === 'video' ? 1 : 2), elu(0x9c, 0), els(0x86, t.mk.cid), el(0x63a2, t.mk.priv),
    t.type === 'video' ? el(0xe0, elu(0xb0, t.w || 0), elu(0xba, t.h || 0)) : el(0xe1, el(0xb5, f64(t.rate || t.timescale)), elu(0x9f, t.channels || 2)))));
  // SeekHead kích thước cố định (vị trí 8 byte) nên độ dài phần đầu biết trước; phần đầu/đuôi được ghi thành tệp riêng,
  // các cluster nằm ở giữa -> không cần vá tệp đã đóng.
  const fixed8 = (n) => { const b = new Uint8Array(8); let v = n; for (let i = 7; i >= 0; i--) { b[i] = v % 256; v = Math.floor(v / 256); } return b; };
  const seekEntryF = (id, pos) => el(0x4dbb, el(0x53ab, idb(id)), el(0x53ac, fixed8(pos)));
  const mkSeek = (pi, pt, pc) => el(0x114d9b74, seekEntryF(0x1549a966, pi), seekEntryF(0x1654ae6b, pt), seekEntryF(0x1c53bb6b, pc));
  const seekLen = mkSeek(0, 0, 0).length;
  const posInfo = seekLen, posTracks = seekLen + info.length;
  const headRel = seekLen + info.length + tracks.length; // độ dài phần Segment trước cluster đầu tiên

  const cues = []; // {ms, pos}
  let cur = null;
  const flushCluster = async () => {
    if (!cur || !cur.blocks.length) return;
    const tc = Math.max(0, Math.floor(Math.min(...cur.blocks.map((b) => b.pts))));
    // đọc dữ liệu theo từng track (một lần mỗi track)
    const spans = new Map();
    for (const b of cur.blocks) {
      const s = spans.get(b.x) || { a: Infinity, b: 0 };
      if (b.off < s.a) s.a = b.off;
      if (b.off + b.size > s.b) s.b = b.off + b.size;
      spans.set(b.x, s);
    }
    const bufs = new Map();
    for (const [x, s] of spans) bufs.set(x, { a: s.a, d: await readData(s.a, s.b) });
    const parts = [elu(0xe7, tc)];
    for (const b of cur.blocks) {
      const bf = bufs.get(b.x);
      const data = bf.d.subarray(b.off - bf.a, b.off - bf.a + b.size);
      const rel = Math.round(b.pts) - tc;
      const hdr = new Uint8Array(4);
      hdr[0] = 0x80 | b.x.t.num; hdr[1] = (rel >> 8) & 255; hdr[2] = rel & 255; hdr[3] = b.key ? 0x80 : 0;
      parts.push(cat([idb(0xa3), vint(4 + data.length), hdr, data]));
    }
    const body = cat(parts);
    const c = cat([idb(0x1f43b675), vint(body.length), body]);
    const pos = headRel + out.bytes;
    if (cur.cue != null) cues.push({ ms: tc, pos });
    await out.write(c);
    cur = null;
  };

  const hasVideo = S.some((x) => x.t.type === 'video');
  for (;;) {
    let best = null, bt = Infinity;
    for (const x of S) if (x.i < x.t.n) { const m = decodeMs(x); if (m < bt) { bt = m; best = x; } }
    if (!best) break;
    const t = best.t, i = best.i;
    const key = t.type === 'video' ? t.keys.n === t.n || bsearch(t.keys, i + 1) : true;
    const pts = (t.startSec - origin) * 1000 + ((best.dts + t.cts.a[i]) / t.timescale) * 1000;
    if (cur && ((t.type === 'video' && key && bt - cur.t0 >= 4000) || (!hasVideo && bt - cur.t0 >= 5000) || cur.blocks.length > 20000)) await flushCluster();
    if (!cur) cur = { t0: bt, blocks: [], cue: null };
    if (t.type === 'video' && key && cur.cue == null) cur.cue = true;
    cur.blocks.push({ x: best, off: best.off[i], size: t.sizes.a[i], pts, key });
    best.dts += t.durs.a[i];
    best.i++;
  }
  await flushCluster();

  const cueBody = cues.map((c) => el(0xbb, elu(0xb3, c.ms), el(0xb7, elu(0xf7, (tr.find((t) => t.type === 'video') || tr[0]).num), elu(0xf1, c.pos))));
  const cuesPos = headRel + out.bytes;
  const tail = cues.length ? el(0x1c53bb6b, ...cueBody) : new Uint8Array(0);
  const total = headRel + out.bytes + tail.length;
  const head = cat([ebml, idb(0x18538067), size8(total), mkSeek(posInfo, posTracks, cues.length ? cuesPos : 0), info, tracks]);
  return { head, tail, durationSec: durationMs / 1000 };
}
function bsearch(vec, v) {
  let lo = 0, hi = vec.n - 1;
  while (lo <= hi) { const m = (lo + hi) >> 1; const x = vec.a[m]; if (x === v) return true; if (x < v) lo = m + 1; else hi = m - 1; }
  return false;
}

// Remux không mã hóa lại: MPEG-TS (H.264 + AAC), AAC thô (ADTS), fMP4 (mọi codec, không mã hóa DRM) -> MP4 phẳng.
// Dữ liệu mẫu (sample) ghi thẳng ra tệp "data" trong OPFS; bảng mẫu nằm trong RAM (vài MB) và được ghi thành
// tệp "header" (ftyp+moov+mdat-header). Tệp cuối = header + data (ui/save.js ghép lazily bằng Blob, không sao chép).
// Thứ gì không ghép an toàn được thì ném RemuxUnsupported để bên gọi giữ nguyên định dạng gốc.

import { UserError } from './util.js';

export class RemuxUnsupported extends Error {
  constructor(msg) { super(msg); this.name = 'RemuxUnsupported'; this.userMessage = msg; }
}

// Cấu hình codec thay đổi giữa chừng (SPS/PPS/ASC): không ghép được thành MP4 một cấu hình. Bên gọi giữ TS gốc + cảnh báo.
export class MuxConfigChange extends RemuxUnsupported {
  constructor(msg) { super(msg); this.name = 'MuxConfigChange'; this.configChange = true; }
}

const te = new TextEncoder();
const cat = (list) => {
  let n = 0;
  for (const x of list) n += x.length;
  const o = new Uint8Array(n);
  let p = 0;
  for (const x of list) { o.set(x, p); p += x.length; }
  return o;
};
const be = (n, v) => { const b = new Uint8Array(n); let x = v; for (let i = n - 1; i >= 0; i--) { b[i] = x % 256; x = Math.floor(x / 256); } return b; };
const str = (s) => te.encode(s);
const box = (type, ...p) => {
  const body = cat(p);
  const b = new Uint8Array(8 + body.length);
  new DataView(b.buffer).setUint32(0, b.length);
  b.set(str(type), 4);
  b.set(body, 8);
  return b;
};
const fbox = (type, ver, flags, ...p) => box(type, be(4, ver * 16777216 + flags), ...p);

export class Vec {
  constructor(T = Uint32Array) { this.T = T; this.a = new T(256); this.n = 0; }
  push(v) {
    if (this.n === this.a.length) { const b = new this.T(this.n * 2); b.set(this.a); this.a = b; }
    this.a[this.n++] = v;
  }
  last() { return this.n ? this.a[this.n - 1] : 0; }
}

// ---------- SPS H.264 ----------
class Bits {
  constructor(u) { this.u = u; this.p = 0; }
  bit() { const v = (this.u[this.p >> 3] >> (7 - (this.p & 7))) & 1; this.p++; return v; }
  bits(n) { let v = 0; while (n--) v = v * 2 + this.bit(); return v; }
  ue() { let z = 0; while (!this.bit() && z < 32) z++; return z ? (2 ** z - 1) + this.bits(z) : 0; }
  se() { const k = this.ue(); return k & 1 ? (k + 1) / 2 : -k / 2; }
}
function unescapeNal(n) {
  const o = [];
  for (let i = 0; i < n.length; i++) { if (i >= 2 && n[i] === 3 && n[i - 1] === 0 && n[i - 2] === 0) continue; o.push(n[i]); }
  return Uint8Array.from(o);
}
// id của SPS (type 7) hoặc PPS (type 8) — dùng để so cùng id nhưng khác nội dung
function paramId(nal) {
  const r = new Bits(unescapeNal(nal.subarray(1)));
  if ((nal[0] & 0x1f) === 7) { r.bits(24); return r.ue(); }
  return r.ue();
}
export function parseSps(nal) {
  const r = new Bits(unescapeNal(nal.subarray(1)));
  const profile = r.bits(8); r.bits(8); r.bits(8); r.ue();
  let chroma = 1;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
    chroma = r.ue();
    if (chroma === 3) r.bit();
    r.ue(); r.ue(); r.bit();
    if (r.bit()) {
      for (let i = 0; i < (chroma !== 3 ? 8 : 12); i++) {
        if (r.bit()) { let last = 8, next = 8; for (let j = 0; j < (i < 6 ? 16 : 64); j++) { if (next !== 0) next = (last + r.se() + 256) % 256; last = next === 0 ? last : next; } }
      }
    }
  }
  r.ue();
  const poc = r.ue();
  if (poc === 0) r.ue();
  else if (poc === 1) { r.bit(); r.se(); r.se(); const n = r.ue(); for (let i = 0; i < n; i++) r.se(); }
  r.ue(); r.bit();
  const wm = r.ue(), hm = r.ue(), fmo = r.bit();
  if (!fmo) r.bit();
  r.bit();
  let cl = 0, cr = 0, ct = 0, cb = 0;
  if (r.bit()) { cl = r.ue(); cr = r.ue(); ct = r.ue(); cb = r.ue(); }
  const cux = chroma === 0 || chroma === 3 ? 1 : 2;
  const cuy = (chroma === 1 ? 2 : 1) * (2 - fmo);
  return { w: (wm + 1) * 16 - cux * (cl + cr), h: (2 - fmo) * (hm + 1) * 16 - cuy * (ct + cb) };
}

// ---------- Collector: ghi mẫu + bảng ----------
export class Collector {
  constructor(out) { this.out = out; this.pos = 0; this.buf = []; this.bufN = 0; this.tracks = []; this.last = null; }
  addTrack(info) {
    const t = {
      ...info, id: this.tracks.length + 1, sizes: new Vec(), durs: new Vec(), cts: new Vec(Int32Array), keys: new Vec(),
      chunkOff: new Vec(Float64Array), chunkCnt: new Vec(), n: 0, minCts: Infinity, sumDur: 0, startSec: 0
    };
    this.tracks.push(t);
    return t;
  }
  async sample(t, bytes, cts, key) {
    if (this.last !== t) { t.chunkOff.push(this.pos); t.chunkCnt.push(0); this.last = t; }
    t.chunkCnt.a[t.chunkCnt.n - 1]++;
    t.sizes.push(bytes.length);
    t.cts.push(cts);
    if (cts < t.minCts) t.minCts = cts;
    if (key) t.keys.push(t.n + 1);
    t.n++;
    this.buf.push(bytes); this.bufN += bytes.length; this.pos += bytes.length;
    if (this.bufN >= (1 << 20)) await this.flush();
  }
  dur(t, d) { t.durs.push(d); t.sumDur += d; }
  async flush() {
    if (!this.buf.length) return;
    const b = cat(this.buf);
    this.buf = []; this.bufN = 0;
    await this.out.write(b);
  }
  async close() {
    await this.flush();
    for (const t of this.tracks) while (t.durs.n < t.n) this.dur(t, t.durs.last() || (t.type === 'video' ? 3000 : 1024));
    await this.out.close();
  }
  get totalSamples() { return this.tracks.reduce((a, t) => a + t.n, 0); }
}

// ---------- Dựng ftyp + moov + mdat header ----------
function tableBox(type, ver, flags, count, entrySize, fill) {
  const b = new Uint8Array(8 + 8 + count * entrySize);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, b.length); b.set(str(type), 4);
  dv.setUint32(8, ver * 16777216 + flags); dv.setUint32(12, count);
  fill(dv, 16);
  return b;
}
function rle(vec) {
  const out = [];
  for (let i = 0; i < vec.n;) { let j = i + 1; while (j < vec.n && vec.a[j] === vec.a[i]) j++; out.push([j - i, vec.a[i]]); i = j; }
  return out;
}

function trackTiming(t, origin) {
  const ts = t.timescale;
  const m = t.n ? t.minCts : 0;
  const mediaTime = Math.max(m, 0);
  const presStart = t.startSec + m / ts;
  const emptyMs = Math.max(0, Math.round((presStart - origin) * 1000));
  // Khoảng trình chiếu kết thúc ở max(dts + cts + dur) (khung B có thể kéo dài quá tổng thời lượng media); cắt ngắn hơn sẽ mất khung cuối.
  let dts = 0, end = 0;
  for (let i = 0; i < t.n; i++) { const e = dts + t.cts.a[i] + t.durs.a[i]; if (e > end) end = e; dts += t.durs.a[i]; }
  const segMs = Math.max(0, Math.round(((Math.max(end, t.sumDur) - mediaTime) / ts) * 1000));
  return { m, mediaTime, shift: Math.min(m, 0), emptyMs, segMs, presStart };
}

function buildMoov(col, base, co64) {
  const tr = col.tracks.filter((t) => t.n > 0);
  const timing = new Map();
  const origin = Math.min(...tr.map((t) => t.startSec + (t.minCts || 0) / t.timescale));
  for (const t of tr) timing.set(t, trackTiming(t, origin));
  const movieMs = Math.max(...tr.map((t) => timing.get(t).emptyMs + timing.get(t).segMs));
  const matrix = cat([be(4, 0x10000), be(4, 0), be(4, 0), be(4, 0), be(4, 0x10000), be(4, 0), be(4, 0), be(4, 0), be(4, 0x40000000)]);

  const traks = tr.map((t) => {
    const tm = timing.get(t);
    const isV = t.type === 'video';
    const trackMs = tm.emptyMs + tm.segMs;
    const tkhd = fbox('tkhd', 0, 7, be(4, 0), be(4, 0), be(4, t.id), be(4, 0), be(4, trackMs), be(8, 0), be(2, 0), be(2, 0), be(2, isV ? 0 : 0x100), be(2, 0), matrix, be(4, isV ? (t.w || 0) * 65536 : 0), be(4, isV ? (t.h || 0) * 65536 : 0));
    const elst = [];
    if (tm.emptyMs > 0) elst.push(be(4, tm.emptyMs), be(4, 0xffffffff), be(4, 0x10000));
    elst.push(be(4, tm.segMs), be(4, tm.mediaTime), be(4, 0x10000));
    const edts = box('edts', fbox('elst', 0, 0, be(4, elst.length / 3), ...elst));
    const mdhd = fbox('mdhd', 0, 0, be(4, 0), be(4, 0), be(4, t.timescale), be(4, t.sumDur), be(2, 0x55c4), be(2, 0));
    const hdlr = fbox('hdlr', 0, 0, be(4, 0), str(isV ? 'vide' : 'soun'), new Uint8Array(12), str(isV ? 'VideoHandler\0' : 'SoundHandler\0'));
    const mhd = isV ? fbox('vmhd', 0, 1, new Uint8Array(8)) : fbox('smhd', 0, 0, be(4, 0));
    const dinf = box('dinf', fbox('dref', 0, 0, be(4, 1), fbox('url ', 0, 1)));
    const stsd = fbox('stsd', 0, 0, be(4, 1), t.entry);
    const stts = (() => { const r = rle(t.durs); return tableBox('stts', 0, 0, r.length, 8, (dv, o) => r.forEach(([c, d], i) => { dv.setUint32(o + i * 8, c); dv.setUint32(o + i * 8 + 4, d); })); })();
    const parts = [stsd, stts];
    let anyCts = false;
    for (let i = 0; i < t.cts.n; i++) if (t.cts.a[i] !== 0) { anyCts = true; break; }
    if (anyCts) {
      const c = new Vec(Uint32Array);
      for (let i = 0; i < t.cts.n; i++) c.push((t.cts.a[i] - tm.shift) >>> 0);
      const r = rle(c);
      parts.push(tableBox('ctts', 0, 0, r.length, 8, (dv, o) => r.forEach(([cn, d], i) => { dv.setUint32(o + i * 8, cn); dv.setUint32(o + i * 8 + 4, d); })));
    }
    if (isV && t.keys.n && t.keys.n < t.n) parts.push(tableBox('stss', 0, 0, t.keys.n, 4, (dv, o) => { for (let i = 0; i < t.keys.n; i++) dv.setUint32(o + i * 4, t.keys.a[i]); }));
    // stsc: gộp các chunk liên tiếp có cùng số mẫu
    const sc = [];
    for (let i = 0; i < t.chunkCnt.n; i++) if (!sc.length || sc[sc.length - 1][1] !== t.chunkCnt.a[i]) sc.push([i + 1, t.chunkCnt.a[i]]);
    parts.push(tableBox('stsc', 0, 0, sc.length, 12, (dv, o) => sc.forEach(([f, n], i) => { dv.setUint32(o + i * 12, f); dv.setUint32(o + i * 12 + 4, n); dv.setUint32(o + i * 12 + 8, 1); })));
    const stsz = new Uint8Array(20 + t.n * 4);
    { const dv = new DataView(stsz.buffer); dv.setUint32(0, stsz.length); stsz.set(str('stsz'), 4); dv.setUint32(12, 0); dv.setUint32(16, t.n); for (let i = 0; i < t.n; i++) dv.setUint32(20 + i * 4, t.sizes.a[i]); }
    parts.push(stsz);
    if (co64) parts.push(tableBox('co64', 0, 0, t.chunkOff.n, 8, (dv, o) => { for (let i = 0; i < t.chunkOff.n; i++) { const v = base + t.chunkOff.a[i]; dv.setUint32(o + i * 8, Math.floor(v / 4294967296)); dv.setUint32(o + i * 8 + 4, v % 4294967296); } }));
    else parts.push(tableBox('stco', 0, 0, t.chunkOff.n, 4, (dv, o) => { for (let i = 0; i < t.chunkOff.n; i++) dv.setUint32(o + i * 4, base + t.chunkOff.a[i]); }));
    return box('trak', tkhd, edts, box('mdia', mdhd, hdlr, box('minf', mhd, dinf, box('stbl', ...parts))));
  });
  const mvhd = fbox('mvhd', 0, 0, be(4, 0), be(4, 0), be(4, 1000), be(4, movieMs), be(4, 0x10000), be(2, 0x100), be(2, 0), be(8, 0), matrix, new Uint8Array(24), be(4, col.tracks.length + 1));
  return { moov: box('moov', mvhd, ...traks), movieMs };
}

export function buildMp4Header(col, dataLen) {
  if (!col.tracks.some((t) => t.n > 0)) throw new RemuxUnsupported('Không có mẫu video/âm thanh nào để ghép.');
  const ftyp = box('ftyp', str('isom'), be(4, 512), str('isom'), str('iso2'), str('avc1'), str('mp41'));
  const co64 = dataLen + (1 << 24) > 0xffffffff;
  const big = dataLen + 8 > 0xffffffff;
  const mdatHdr = big ? cat([be(4, 1), str('mdat'), be(8, dataLen + 16)]) : cat([be(4, dataLen + 8), str('mdat')]);
  const probe = buildMoov(col, 0, co64).moov;
  const base = ftyp.length + probe.length + mdatHdr.length;
  const { moov, movieMs } = buildMoov(col, base, co64);
  return { header: cat([ftyp, moov, mdatHdr]), durationSec: movieMs / 1000 };
}

// ---------- Demux MPEG-TS ----------
const SR = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const ts33 = (d, o) => (d[o] & 0x0e) * 536870912 + d[o + 1] * 4194304 + (d[o + 2] >> 1) * 32768 + d[o + 3] * 128 + (d[o + 4] >> 1);

function esds(asc) {
  const dsi = cat([u8(0x05, asc.length), asc]);
  const dcd = cat([u8(0x04, 13 + dsi.length, 0x40, 0x15, 0, 0, 0), be(4, 0), be(4, 0), dsi]);
  const es = cat([u8(0x03, 3 + dcd.length + 3, 0, 0, 0), dcd, u8(0x06, 1, 2)]);
  return fbox('esds', 0, 0, es);
}
const u8 = (...v) => Uint8Array.from(v);

function avc1Entry(sps, pps, w, h) {
  const avcC = box('avcC', u8(1, sps[1], sps[2], sps[3], 0xff, 0xe1), be(2, sps.length), sps, u8(1), be(2, pps.length), pps);
  return box('avc1', new Uint8Array(6), be(2, 1), new Uint8Array(16), be(2, w), be(2, h), be(4, 0x480000), be(4, 0x480000), be(4, 0), be(2, 1), new Uint8Array(32), be(2, 0x18), be(2, 0xffff), avcC);
}
function mp4aEntry(asc, ch, sr) {
  return box('mp4a', new Uint8Array(6), be(2, 1), new Uint8Array(8), be(2, ch), be(2, 16), be(2, 0), be(2, 0), be(4, sr * 65536), esds(asc));
}

export class TsDemux {
  constructor(col) {
    this.col = col; this.pmtPid = null; this.pids = new Map();
    this.vt = null; this.at = null; this.sps = null; this.pps = null; this.spsMap = new Map(); this.ppsMap = new Map();
    this.lastDts = null; this.lastDur = 0; this.arest = null; this.asfi = -1; this.vwrap = { raw: null, n: 0 }; this.awrap = { raw: null, n: 0 };
  }
  async push(u) {
    let i = 0;
    while (i < u.length && !(u[i] === 0x47 && (i + 188 >= u.length || u[i + 188] === 0x47))) i++;
    for (; i + 188 <= u.length; i += 188) {
      if (u[i] !== 0x47) { while (i < u.length && u[i] !== 0x47) i++; if (i + 188 > u.length) break; }
      await this.packet(u, i);
    }
  }
  async packet(u, o) {
    const pid = ((u[o + 1] & 0x1f) << 8) | u[o + 2];
    if (pid === 0x1fff) return;
    const pusi = !!(u[o + 1] & 0x40), afc = (u[o + 3] >> 4) & 3;
    if (u[o + 3] >> 6) throw new RemuxUnsupported('Luồng TS bị scramble/mã hóa.');
    let p = o + 4;
    if (afc & 2) p += 1 + u[o + 4];
    if (!(afc & 1) || p >= o + 188) return;
    const pay = u.subarray(p, o + 188);
    if (pid === 0) { if (pusi) this.pat(pay); return; }
    if (pid === this.pmtPid) { if (pusi) this.pmt(pay); return; }
    const st = this.pids.get(pid);
    if (!st) return;
    if (pusi) { await this.finishPes(st); st.chunks = []; }
    st.chunks.push(pay);
  }
  table(pay) { const t = pay.subarray(1 + pay[0]); return { t, end: 3 + (((t[1] & 15) << 8) | t[2]) - 4 }; }
  pat(pay) {
    if (this.pmtPid != null) return;
    const { t, end } = this.table(pay);
    for (let k = 8; k + 4 <= end; k += 4) { if (((t[k] << 8) | t[k + 1]) !== 0) { this.pmtPid = ((t[k + 2] & 0x1f) << 8) | t[k + 3]; break; } }
  }
  pmt(pay) {
    if (this.pids.size) return;
    const { t, end } = this.table(pay);
    let k = 12 + (((t[10] & 15) << 8) | t[11]);
    let v = null, a = null;
    while (k + 5 <= end) {
      const type = t[k], pid = ((t[k + 1] & 0x1f) << 8) | t[k + 2];
      if (type === 0x1b && v == null) v = pid;
      else if (type === 0x0f && a == null) a = pid;
      else if (type === 0x24 || type === 0x10 || type === 0x02 || type === 0x01) throw new RemuxUnsupported('Video dùng codec trong TS (' + (type === 0x24 ? 'HEVC' : 'MPEG') + ') chưa ghép được sang MP4.');
      else if (type === 0xdb || type === 0xcf || type === 0xc1) throw new RemuxUnsupported('Luồng mã hóa SAMPLE-AES.');
      else if ((type === 0x03 || type === 0x04 || type === 0x81 || type === 0x87 || type === 0x06) && a == null && type !== 0x06) throw new RemuxUnsupported('Âm thanh (MP3/AC-3) trong TS chưa ghép được sang MP4.');
      k += 5 + (((t[k + 3] & 15) << 8) | t[k + 4]);
    }
    if (v != null) this.pids.set(v, { kind: 'v', chunks: [] });
    if (a != null) this.pids.set(a, { kind: 'a', chunks: [] });
    if (!this.pids.size) throw new RemuxUnsupported('Không tìm thấy luồng video/âm thanh trong TS.');
  }
  unwrap(w, raw) { if (w.raw != null && raw < w.raw - 2 ** 32) w.n++; w.raw = raw; return raw + w.n * 2 ** 33; }
  async finishPes(st) {
    if (!st.chunks.length) return;
    const d = cat(st.chunks); st.chunks = [];
    if (d.length < 9 || d[0] || d[1] || d[2] !== 1) return;
    const fl = d[7];
    let pts = null, dts = null;
    if (fl & 0x80) {
      const pr = ts33(d, 9);
      const dr = fl & 0x40 ? ts33(d, 14) : pr;
      pts = this.unwrap(st.kind === 'v' ? this.vwrap : this.awrap, pr);
      dts = pts - ((pr - dr + 2 ** 33) % 2 ** 33);
    }
    const payload = d.subarray(9 + d[8]);
    if (st.kind === 'v') await this.video(payload, pts, dts); else await this.audio(payload, pts);
  }
  async video(pl, pts, dts) {
    if (pts == null) return;
    const nals = [];
    let start = -1;
    for (let i = 0; i + 2 < pl.length; i++) {
      if (pl[i] === 0 && pl[i + 1] === 0 && pl[i + 2] === 1) {
        if (start >= 0) { let e = i; while (e > start && pl[e - 1] === 0) e--; nals.push(pl.subarray(start, e)); }
        start = i + 3; i += 2;
      }
    }
    if (start >= 0) { let e = pl.length; while (e > start && pl[e - 1] === 0) e--; nals.push(pl.subarray(start, e)); }
    let key = false, vcl = false, size = 0;
    const keep = [];
    for (const n of nals) {
      if (!n.length) continue;
      const t = n[0] & 0x1f;
      if (t === 7 || t === 8) {
        const map = t === 7 ? this.spsMap : this.ppsMap, id = paramId(n), prev = map.get(id);
        if (prev && this.vt && !eq(prev, n)) throw new MuxConfigChange('Cấu hình video (' + (t === 7 ? 'SPS' : 'PPS') + ') thay đổi giữa chừng — luồng ghép từ nhiều nguồn khác cấu hình');
        if (!prev || !this.vt) { // trước khi có track video: lấy bản mới nhất; sau đó chỉ thêm id mới
          map.set(id, n.slice());
          const cur = t === 7 ? this.sps : this.pps;
          if (!cur || (!this.vt && paramId(cur) === id)) { if (t === 7) this.sps = n.slice(); else this.pps = n.slice(); }
        }
        continue;
      }
      if (t === 9 || t === 12) continue;
      if (t >= 1 && t <= 5) { vcl = true; if (t === 5) key = true; }
      keep.push(n); size += 4 + n.length;
    }
    if (!vcl) return;
    if (!this.vt) {
      if (!key || !this.sps || !this.pps) return;
      const { w, h } = parseSps(this.sps);
      this.vt = this.col.addTrack({ type: 'video', timescale: 90000, w, h, entry: avc1Entry(this.sps, this.pps, w, h), codec: 'avc' });
      this.vt.startSec = dts / 90000;
    }
    if (this.lastDts != null) {
      let d = dts - this.lastDts;
      if (d <= 0 || d > 900000) d = this.lastDur || 3003;
      this.col.dur(this.vt, d); this.lastDur = d;
    }
    this.lastDts = dts;
    const buf = new Uint8Array(size);
    const dv = new DataView(buf.buffer);
    let o = 0;
    for (const n of keep) { dv.setUint32(o, n.length); buf.set(n, o + 4); o += 4 + n.length; }
    await this.col.sample(this.vt, buf, pts - dts, key);
  }
  async audio(pl, pts) {
    if (this.arest) { pl = cat([this.arest, pl]); this.arest = null; }
    let i = 0;
    while (i + 7 <= pl.length) {
      if (pl[i] !== 0xff || (pl[i + 1] & 0xf6) !== 0xf0) { i++; continue; }
      const hl = pl[i + 1] & 1 ? 7 : 9;
      const fl = ((pl[i + 3] & 3) << 11) | (pl[i + 4] << 3) | (pl[i + 5] >> 5);
      if (fl < hl) { i++; continue; }
      if (i + fl > pl.length) { this.arest = pl.slice(i); return; }
      const cfg = ((pl[i + 2] >> 6) & 3) * 256 + ((pl[i + 2] >> 2) & 15) * 16 + (((pl[i + 2] & 1) << 2) | (pl[i + 3] >> 6));
      if (this.at && this.at.cfg !== cfg) throw new MuxConfigChange('Cấu hình âm thanh (AAC: profile/tần số/kênh) thay đổi giữa chừng');
      if (!this.at) {
        const aot = ((pl[i + 2] >> 6) & 3) + 1, sfi = (pl[i + 2] >> 2) & 15, ch = ((pl[i + 2] & 1) << 2) | (pl[i + 3] >> 6) || 2;
        if (sfi >= SR.length) throw new RemuxUnsupported('Tần số lấy mẫu AAC không hợp lệ.');
        const asc = u8((aot << 3) | (sfi >> 1), ((sfi & 1) << 7) | (ch << 3));
        this.at = this.col.addTrack({ type: 'audio', timescale: SR[sfi], entry: mp4aEntry(asc, ch, SR[sfi]), codec: 'aac', asc, channels: ch, rate: SR[sfi], cfg });
        this.at.startSec = (pts == null ? 0 : pts) / 90000;
      }
      await this.col.sample(this.at, pl.subarray(i + hl, i + fl), 0, true);
      this.col.dur(this.at, 1024);
      i += fl;
    }
    if (i < pl.length) this.arest = pl.slice(i);
  }
  // AAC "đóng gói" (ADTS thô, có thể có thẻ ID3 ở đầu mỗi đoạn)
  async packed(u) {
    let o = 0, pts = 0;
    while (u[o] === 0x49 && u[o + 1] === 0x44 && u[o + 2] === 0x33) {
      const sz = ((u[o + 6] & 127) << 21) | ((u[o + 7] & 127) << 14) | ((u[o + 8] & 127) << 7) | (u[o + 9] & 127);
      const tag = u.subarray(o, o + 10 + sz);
      const key = str('com.apple.streaming.transportStreamTimestamp');
      for (let k = 0; k + key.length + 9 < tag.length; k++) {
        let m = true;
        for (let j = 0; j < key.length; j++) if (tag[k + j] !== key[j]) { m = false; break; }
        if (m) { const q = k + key.length + 1; pts = ((tag[q + 3] & 1) * 2 ** 32) + tag[q + 4] * 16777216 + tag[q + 5] * 65536 + tag[q + 6] * 256 + tag[q + 7]; break; }
      }
      o += 10 + sz;
    }
    await this.audio(u.subarray(o), pts);
  }
  async flush() { for (const st of this.pids.values()) await this.finishPes(st); }
}
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// ---------- Demux fMP4 ----------
function* boxes(u, s = 0, e = u.length) {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  let p = s;
  while (p + 8 <= e) {
    let sz = dv.getUint32(p), hdr = 8;
    const type = String.fromCharCode(u[p + 4], u[p + 5], u[p + 6], u[p + 7]);
    if (sz === 1) { sz = dv.getUint32(p + 8) * 4294967296 + dv.getUint32(p + 12); hdr = 16; }
    else if (sz === 0) sz = e - p;
    if (sz < hdr || p + sz > e) { if (p + sz > e && type !== 'mdat') return; if (sz < hdr) return; }
    yield { type, start: p, body: p + hdr, end: Math.min(p + sz, e), size: sz };
    p += sz;
  }
}
const child = (u, b, type) => { for (const x of boxes(u, b.body, b.end)) if (x.type === type) return x; return null; };

const CFG_MSG = 'Các đoạn fMP4/DASH có phần khởi tạo (init) khác cấu hình nhau nên không ghép được thành một tệp (sẽ phát sai) — không tạo tệp: ';
const CFG_BOXES = new Set(['avcC', 'hvcC', 'av1C', 'vpcC', 'dvcC', 'dvvC', 'esds', 'dac3', 'dec3', 'dOps', 'dfLa', 'alac']);
// Khóa cấu hình của sample entry: loại + kích thước/kênh/tần số + nội dung các box cấu hình codec (bỏ qua box phụ như btrt/pasp).
function configKey(entry, ht) {
  const type = String.fromCharCode(entry[4], entry[5], entry[6], entry[7]);
  let k = type, at = 86;
  if (ht === 'vide') k += ':' + ((entry[32] << 8) | entry[33]) + 'x' + ((entry[34] << 8) | entry[35]);
  else { const ver = (entry[16] << 8) | entry[17]; k += ':' + ((entry[24] << 8) | entry[25]) + 'c' + ((entry[32] << 8) | entry[33]) + 'hz'; at = 36 + (ver === 1 ? 16 : ver === 2 ? 36 : 0); }
  for (const b of boxes(entry, at, entry.length)) if (CFG_BOXES.has(b.type)) k += '|' + b.type + ':' + Array.from(entry.subarray(b.body, b.end), (x) => x.toString(16)).join('');
  return k;
}
export class Fmp4Demux {
  constructor(col) { this.col = col; this.tk = new Map(); this.hasInit = false; }
  init(u, moov) {
    const again = this.hasInit, seen = new Set();
    const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
    const trex = new Map();
    const mvex = child(u, moov, 'mvex');
    if (mvex) for (const x of boxes(u, mvex.body, mvex.end)) if (x.type === 'trex') trex.set(dv.getUint32(x.body + 4), { dur: dv.getUint32(x.body + 12), size: dv.getUint32(x.body + 16), flags: dv.getUint32(x.body + 20) });
    for (const trak of boxes(u, moov.body, moov.end)) {
      if (trak.type !== 'trak') continue;
      const tkhd = child(u, trak, 'tkhd'), mdia = child(u, trak, 'mdia');
      if (!tkhd || !mdia) continue;
      const id = dv.getUint32(tkhd.body + (u[tkhd.body] === 1 ? 20 : 12));
      const mdhd = child(u, mdia, 'mdhd'), hdlr = child(u, mdia, 'hdlr'), minf = child(u, mdia, 'minf');
      if (!mdhd || !hdlr || !minf) continue;
      const ts = dv.getUint32(mdhd.body + (u[mdhd.body] === 1 ? 20 : 12));
      const ht = String.fromCharCode(...u.subarray(hdlr.body + 8, hdlr.body + 12));
      if (ht !== 'vide' && ht !== 'soun') continue;
      const stbl = child(u, minf, 'stbl'), stsd = stbl && child(u, stbl, 'stsd');
      if (!stsd) continue;
      const ent = [...boxes(u, stsd.body + 8, stsd.end)][0];
      if (!ent) continue;
      if (ent.type === 'encv' || ent.type === 'enca') throw new UserError('Nguồn có mã hóa DRM (CENC) — không thể tải.');
      const entry = u.slice(ent.start, ent.end);
      if (again) { // init lặp lại (đổi giữa các đoạn/Period): chỉ chấp nhận khi cấu hình y hệt
        seen.add(id);
        const old = this.tk.get(id), key = configKey(entry, ht);
        if (!old || old.ht !== ht) throw new UserError(CFG_MSG + 'tập luồng (track) khác nhau.');
        if (old.ts !== ts) throw new UserError(CFG_MSG + `timescale khác nhau (${old.ts} và ${ts}); chưa hỗ trợ quy đổi timescale.`);
        if (old.key !== key) throw new UserError(CFG_MSG + 'cấu hình codec (độ phân giải/profile/âm thanh) khác nhau.');
        continue;
      }
      let w = 0, h = 0;
      if (ht === 'vide') { w = (entry[32] << 8) | entry[33]; h = (entry[34] << 8) | entry[35]; }
      const t = this.col.addTrack({ type: ht === 'vide' ? 'video' : 'audio', timescale: ts, entry, w, h, codec: ent.type });
      this.tk.set(id, { t, trex: trex.get(id) || { dur: 0, size: 0, flags: 0 }, first: true, ht, ts, key: configKey(entry, ht) });
    }
    if (again) { if (seen.size !== this.tk.size) throw new UserError(CFG_MSG + 'tập luồng (track) khác nhau.'); return; }
    if (!this.tk.size) throw new RemuxUnsupported('fMP4 không có luồng video/âm thanh.');
    this.hasInit = true;
  }
  async segment(u) {
    const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
    for (const b of boxes(u)) {
      if (b.type === 'moov') this.init(u, b);
      else if (b.type === 'moof') await this.moof(u, dv, b);
    }
  }
  async moof(u, dv, moof) {
    if (!this.hasInit) throw new UserError('Thiếu đoạn khởi tạo (init) của fMP4.');
    for (const traf of boxes(u, moof.body, moof.end)) {
      if (traf.type !== 'traf') continue;
      let tfhd = null, tfdt = null;
      const truns = [];
      for (const x of boxes(u, traf.body, traf.end)) {
        if (x.type === 'tfhd') tfhd = x;
        else if (x.type === 'tfdt') tfdt = x;
        else if (x.type === 'trun') truns.push(x);
        else if (x.type === 'senc' || x.type === 'saiz' || x.type === 'saio') throw new UserError('Nguồn có mã hóa DRM (CENC) — không thể tải.');
      }
      if (!tfhd) continue;
      const fl = dv.getUint32(tfhd.body) & 0xffffff;
      const tid = dv.getUint32(tfhd.body + 4);
      const tk = this.tk.get(tid);
      if (!tk) continue;
      let p = tfhd.body + 8, baseOff = moof.start, dDur = tk.trex.dur, dSize = tk.trex.size, dFlags = tk.trex.flags;
      if (fl & 1) { baseOff = dv.getUint32(p) * 4294967296 + dv.getUint32(p + 4); p += 8; }
      if (fl & 2) p += 4;
      if (fl & 8) { dDur = dv.getUint32(p); p += 4; }
      if (fl & 0x10) { dSize = dv.getUint32(p); p += 4; }
      if (fl & 0x20) { dFlags = dv.getUint32(p); p += 4; }
      if (tk.first) {
        tk.first = false;
        let dts0 = 0;
        if (tfdt) dts0 = u[tfdt.body] === 1 ? dv.getUint32(tfdt.body + 4) * 4294967296 + dv.getUint32(tfdt.body + 8) : dv.getUint32(tfdt.body + 4);
        tk.t.startSec = dts0 / tk.t.timescale;
      }
      let cursor = baseOff;
      const isV = tk.t.type === 'video';
      for (const tr of truns) {
        const tf = dv.getUint32(tr.body) & 0xffffff, ver = u[tr.body];
        const cnt = dv.getUint32(tr.body + 4);
        let q = tr.body + 8, pos = cursor;
        if (tf & 1) { pos = baseOff + dv.getInt32(q); q += 4; }
        let first = null;
        if (tf & 4) { first = dv.getUint32(q); q += 4; }
        for (let i = 0; i < cnt; i++) {
          let dur = dDur, size = dSize, flags = i === 0 && first != null ? first : dFlags, cts = 0;
          if (tf & 0x100) { dur = dv.getUint32(q); q += 4; }
          if (tf & 0x200) { size = dv.getUint32(q); q += 4; }
          if (tf & 0x400) { flags = dv.getUint32(q); q += 4; }
          if (tf & 0x800) { cts = ver === 0 ? dv.getUint32(q) : dv.getInt32(q); q += 4; }
          if (pos + size > u.length || size <= 0) throw new UserError('Đoạn fMP4 bị hỏng hoặc thiếu dữ liệu.');
          const key = !isV || !(flags & 0x10000);
          await this.col.sample(tk.t, u.subarray(pos, pos + size), cts, key);
          this.col.dur(tk.t, dur || (isV ? 3000 : 1024));
          pos += size;
        }
        cursor = pos;
      }
    }
  }
}

// Tách tệp fMP4 liền (DASH SegmentBase / on-demand): phần đầu (init) rồi từng cặp moof+mdat theo vị trí byte.
export async function splitFmp4File(file, onPiece) {
  const total = file.size;
  let p = 0, seen = false;
  const readHdr = async (o) => {
    const b = new Uint8Array(await file.slice(o, o + 16).arrayBuffer());
    if (b.length < 8) return null;
    const dv = new DataView(b.buffer);
    let sz = dv.getUint32(0);
    if (sz === 1 && b.length >= 16) sz = dv.getUint32(8) * 4294967296 + dv.getUint32(12);
    else if (sz === 0) sz = total - o;
    return { type: String.fromCharCode(b[4], b[5], b[6], b[7]), sz };
  };
  while (p < total) {
    const h = await readHdr(p);
    if (!h || h.sz < 8) break;
    if (h.type === 'moof') {
      if (!seen) { seen = true; if (p > 0) await onPiece(0, p, 'init'); }
      const h2 = await readHdr(p + h.sz);
      const end = Math.min(total, h2 && h2.type === 'mdat' ? p + h.sz + h2.sz : p + h.sz);
      await onPiece(p, end, 'seg');
      p = end;
    } else p += h.sz;
  }
  if (!seen) throw new RemuxUnsupported('Tệp MP4 không phân mảnh (progressive): không ghép được từ nhiều luồng.');
}

export function sniff(u) {
  if (u.length >= 4 && u[0] === 0x47 && (u.length < 189 || u[188] === 0x47)) return 'ts';
  if (u[0] === 0x49 && u[1] === 0x44 && u[2] === 0x33) return 'packed';
  if (u[0] === 0xff && (u[1] & 0xf6) === 0xf0) return 'packed';
  if (u.length >= 8) { const t = String.fromCharCode(u[4], u[5], u[6], u[7]); if (['ftyp', 'moof', 'styp', 'moov', 'sidx', 'free'].includes(t)) return 'fmp4'; }
  return '';
}

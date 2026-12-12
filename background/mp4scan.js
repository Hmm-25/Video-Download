// Quét cấu trúc MP4/ISO-BMFF để KIỂM TRA (không sửa, không cắt, không từ chối).
// Mọi kết quả thuộc ba loại: 'evidence' (bất thường có căn cứ cụ thể), 'info' (không ảnh hưởng), 'insufficient' (không đủ thông tin
// để xác định: cấu trúc chưa hỗ trợ, vượt giới hạn, lỗi bất ngờ). Chỉ 'evidence' mới được coi là bất thường.
//
// Thuần logic: đọc qua reader { size, read(off, len) -> Promise<Uint8Array> } nên test được trong Node.
// Giới hạn tài nguyên thống nhất (LIMITS) dùng chung cho mọi bước; hạn thời gian là MỘT đồng hồ duy nhất (ctl.deadline).

export const LIMITS = {
  timeMs: 2000,                 // tổng thời gian cho TOÀN BỘ bộ kiểm tra (duyệt box + metadata + bảng mẫu/chunk)
  maxBoxes: 20000,              // số box cấp cao nhất tối đa được duyệt
  headerBytes: 4 * 1048576,     // tổng byte đọc cho header box + thân metadata nhỏ
  tableBytes: 16 * 1048576,     // tổng byte đọc cho các bảng stts/stsc/stsz/stco
  maxChunks: 500000,            // số chunk tối đa cho kiểm tra phạm vi chunk
  smallBody: 65536              // thân box được đọc nguyên (mvhd/tkhd/mdhd/hdlr...) tối đa
};

const T = (u, o) => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);
const u32 = (u, o) => ((u[o] << 24) | (u[o + 1] << 16) | (u[o + 2] << 8) | u[o + 3]) >>> 0;
const u64 = (u, o) => u32(u, o) * 4294967296 + u32(u, o + 4);
const u16 = (u, o) => (u[o] << 8) | u[o + 1];
const i32 = (u, o) => u32(u, o) | 0;
const i64 = (u, o) => ((u32(u, o) | 0) * 4294967296) + u32(u, o + 4);
const hex = (u, o, n) => Array.from(u.subarray(o, o + n), (x) => x.toString(16).padStart(2, '0')).join('');

export class Ctl {
  constructor(lim = LIMITS, now = () => Date.now()) { this.lim = lim; this.now = now; this.t0 = now(); this.hdr = 0; this.tab = 0; this.boxes = 0; this.reads = 0; }
  expired() { return this.now() - this.t0 > this.lim.timeMs; }
}

class Stop extends Error { constructor(why) { super(why); this.why = why; } }
const guard = (ctl, kind) => {
  if (ctl.expired()) throw new Stop('quá hạn ' + ctl.lim.timeMs + ' ms');
  if (kind === 'hdr' && ctl.hdr > ctl.lim.headerBytes) throw new Stop('vượt giới hạn byte đọc header');
  if (kind === 'tab' && ctl.tab > ctl.lim.tableBytes) throw new Stop('vượt giới hạn byte đọc bảng mẫu/chunk');
};
async function rd(r, ctl, off, len, kind) {
  guard(ctl, kind);
  if (off < 0 || off >= r.size) return new Uint8Array(0);
  len = Math.min(len, r.size - off);
  ctl[kind === 'tab' ? 'tab' : 'hdr'] += len; ctl.reads++;
  return r.read(off, len);
}

// Đọc header một box tại off (không vượt end). Trả { type, off, hdr, size, toEnd, truncated, bad, uuid }.
export async function boxAt(r, ctl, off, end) {
  const u = await rd(r, ctl, off, 32, 'hdr');
  if (u.length < 8) return { bad: 'còn ' + u.length + ' byte, không đủ một header box', off };
  let size = u32(u, 0), hdr = 8, toEnd = false;
  const type = T(u, 4);
  if (size === 1) {
    if (u.length < 16) return { bad: 'header 64-bit bị cắt', off, type };
    const hi = u32(u, 8);
    if (hi > 2097151) return { bad: 'largesize vượt 2^53', off, type };
    size = hi * 4294967296 + u32(u, 12); hdr = 16;
  } else if (size === 0) { size = end - off; toEnd = true; }
  let uuid = '';
  if (type === 'uuid') { if (u.length < hdr + 16) return { bad: 'box uuid bị cắt', off, type }; uuid = hex(u, hdr, 16); hdr += 16; }
  if (size < hdr) return { bad: `size ${size} nhỏ hơn header ${hdr}`, off, type };
  const truncated = off + size > end;
  return { type, off, hdr, size: truncated ? end - off : size, declared: size, toEnd, truncated, uuid };
}

// Duyệt các box con trong [start, end). Trả { boxes, stopped: lý do|null }. Gặp header hỏng: dừng và ghi 'bad'.
export async function walk(r, ctl, start, end, max = ctl.lim.maxBoxes) {
  const boxes = []; let off = start, stopped = null, bad = null;
  while (off < end) {
    if (boxes.length >= max) { stopped = `vượt ${max} box`; break; }
    guard(ctl, 'hdr');
    const b = await boxAt(r, ctl, off, end);
    if (b.bad) { bad = b; break; }
    boxes.push(b);
    off += b.size;
    if (b.truncated) break;
  }
  return { boxes, stopped, bad, endOff: off };
}

const readBody = async (r, ctl, b, max = ctl.lim.smallBody) => {
  const n = Math.min(b.size - b.hdr, max);
  return { u: await rd(r, ctl, b.off + b.hdr, n, 'hdr'), complete: b.size - b.hdr <= max };
};

// Luồng đọc bảng số nguyên (4/8 byte, hoặc 4/8/16 bit cho stz2) theo từng lát, bộ nhớ O(1).
class Tab {
  constructor(r, ctl, off, count, width /* bit */) { this.r = r; this.ctl = ctl; this.off = off; this.count = count; this.w = width; this.i = 0; this.buf = null; this.bo = 0; this.bytePos = 0; }
  async next() {
    if (this.i >= this.count) return null;
    const bitsPer = this.w, byteIdx = Math.floor((this.i * bitsPer) / 8);
    if (!this.buf || byteIdx - this.bo + 8 > this.buf.length) {
      const want = 262144;
      this.buf = await rd(this.r, this.ctl, this.off + byteIdx, want, 'tab'); this.bo = byteIdx;
      if (!this.buf.length) throw new Stop('bảng bị cắt');
    }
    const p = byteIdx - this.bo; let v;
    if (this.w === 32) v = u32(this.buf, p);
    else if (this.w === 64) v = u64(this.buf, p);
    else if (this.w === 16) v = u16(this.buf, p);
    else if (this.w === 8) v = this.buf[p];
    else v = (this.i * 4) % 8 === 0 ? this.buf[p] >> 4 : this.buf[p] & 15;
    if (p + (this.w >= 8 ? this.w / 8 : 1) > this.buf.length) throw new Stop('bảng bị cắt');
    this.i++;
    return v;
  }
}

const F = (kind, code, msg) => ({ kind, code, msg });
const ENC_TYPES = new Set(['encv', 'enca', 'enct', 'encs', 'encm']);
const KNOWN_TOP = new Set(['ftyp', 'styp', 'moov', 'mdat', 'moof', 'sidx', 'ssix', 'prft', 'free', 'skip', 'wide', 'pnot', 'uuid', 'meta', 'pdin', 'mfra', 'emsg', 'cmov', 'jP  ', 'junk', 'ssix']);

// Quét tệp. Trả { findings, info }. KHÔNG ném lỗi ra ngoài: mọi lỗi bất ngờ -> 'insufficient'.
export async function scanFile(r, ctl = new Ctl()) {
  const findings = [], info = { tops: {}, boxes: 0, tracks: [], timing: null, coverage: null };
  const add = (kind, code, msg) => findings.push(F(kind, code, msg));
  try {
    const top = await walk(r, ctl, 0, r.size);
    info.boxes = top.boxes.length;
    for (const b of top.boxes) info.tops[b.type] = (info.tops[b.type] || 0) + 1;
    if (top.stopped) add('insufficient', 'limit-boxes', `Chỉ duyệt được ${top.boxes.length} box đầu (${top.stopped}); phần còn lại chưa kiểm tra.`);
    if (top.bad) add('evidence', 'bad-header', `Header box không hợp lệ tại byte ${top.bad.off}: ${top.bad.bad}.`);
    if (top.boxes.length && top.boxes[top.boxes.length - 1].truncated) { const b = top.boxes[top.boxes.length - 1]; add('evidence', 'truncated', `Box '${b.type}' tại byte ${b.off} khai báo ${b.declared} byte nhưng tệp chỉ còn ${b.size} byte (bị cắt).`); }
    if (!top.bad && !top.stopped && !top.boxes.some((b) => b.truncated) && top.endOff !== r.size) add('evidence', 'tiling', `Các box không ghép kín tệp (kết thúc tại ${top.endOff}, tệp ${r.size} byte).`);

    const tp = info.tops;
    if (!tp.ftyp && !tp.styp && !tp.moov && !tp.moof) { add('insufficient', 'not-mp4', 'Không nhận ra cấu trúc MP4/ISO-BMFF; không kiểm tra thêm.'); return { findings, info }; }
    if (tp.ftyp > 1) add('evidence', 'multi-ftyp', `Có ${tp.ftyp} box 'ftyp' cấp cao nhất (chuẩn chỉ có một). Chưa kết luận nguyên nhân.`);
    else if (tp.ftyp === 1 && top.boxes[0] && top.boxes[0].type !== 'ftyp' && !tp.styp) add('info', 'ftyp-not-first', "'ftyp' không nằm đầu tệp.");
    if (tp.moov > 1) add('evidence', 'multi-moov', `Có ${tp.moov} box 'moov' cấp cao nhất (chuẩn chỉ có một). Chưa kết luận nguyên nhân.`);
    if (tp.mdat > 1) add('info', 'multi-mdat', `Có ${tp.mdat} box 'mdat' (được phép theo chuẩn).`);
    const moovB = top.boxes.find((b) => b.type === 'moov'), firstMdat = top.boxes.find((b) => b.type === 'mdat');
    if (moovB && firstMdat && moovB.off > firstMdat.off) add('info', 'moov-last', "'moov' nằm sau 'mdat' (không faststart; hợp lệ).");
    const odd = Object.keys(tp).filter((k) => !KNOWN_TOP.has(k));
    if (odd.length) add('info', 'unknown-top', 'Box cấp cao nhất chưa nhận diện (đã bỏ qua): ' + odd.slice(0, 6).join(', '));
    if (tp.meta) add('insufficient', 'top-meta', "Có box 'meta' cấp cao nhất (có thể chứa dữ liệu tham chiếu ngoài bảng mẫu); không đối chiếu phạm vi dữ liệu.");
    if (tp.cmov) add('insufficient', 'cmov', "Metadata nén ('cmov') chưa hỗ trợ.");
    if (tp.moof || tp.styp) info.fragmented = true;

    if (!moovB) { add('insufficient', 'no-moov', info.fragmented ? 'Tệp phân mảnh không có moov: không đọc được metadata.' : "Không có 'moov'; không đọc được metadata."); return { findings, info }; }
    await scanMoov(r, ctl, moovB, top.boxes, info, add);
  } catch (e) {
    add('insufficient', e instanceof Stop ? 'limit' : 'internal', e instanceof Stop ? `Dừng kiểm tra: ${e.why}.` : `Lỗi bất ngờ trong bộ kiểm tra (đã bỏ qua): ${e && e.message}`);
  }
  return { findings, info };
}

async function scanMoov(r, ctl, moovB, tops, info, add) {
  const kids = await walk(r, ctl, moovB.off + moovB.hdr, moovB.off + moovB.size);
  if (kids.bad) add('evidence', 'moov-bad-header', `Header box trong 'moov' không hợp lệ tại byte ${kids.bad.off}: ${kids.bad.bad}.`);
  if (moovB.truncated) add('evidence', 'moov-truncated', "'moov' bị cắt.");
  const mvhdB = kids.boxes.find((b) => b.type === 'mvhd');
  let movieTs = 0, movieDur = 0;
  if (!mvhdB) add('insufficient', 'no-mvhd', "Không có 'mvhd'.");
  else {
    const { u } = await readBody(r, ctl, mvhdB);
    if (u.length >= 20) { const v = u[0]; movieTs = u32(u, v === 1 ? 20 : 12); movieDur = v === 1 ? u64(u, 24) : u32(u, 16); }
    if (!movieTs) add('evidence', 'mvhd-ts0', "'mvhd' có timescale 0.");
  }
  if (kids.boxes.some((b) => b.type === 'meta')) info.moovMeta = true;
  const mvex = kids.boxes.find((b) => b.type === 'mvex');
  if (mvex) info.fragmented = true;
  const traks = kids.boxes.filter((b) => b.type === 'trak');
  if (!traks.length) add('insufficient', 'no-trak', "'moov' không có 'trak'.");
  const tracks = [];
  for (const tb of traks) tracks.push(await scanTrak(r, ctl, tb, info, add));
  info.tracks = tracks.map((t) => ({ id: t.id, handler: t.handler, ts: t.ts, mdhdDur: t.mdhdDur, sttsDur: t.sttsDur, editDur: t.editDur, entries: t.entries, nSamples: t.nSamples, nChunks: t.nChunks, encrypted: t.encrypted }));

  // So sánh thời lượng có tính đến timescale và edit list
  const tol = (s) => Math.max(1, s * 0.01);
  let maxPres = 0, anyDur = false;
  for (const t of tracks) {
    if (!t.ts) continue;
    const media = t.mdhdDur / t.ts;
    if (t.sttsDur != null) {
      anyDur = true;
      const fromTable = t.sttsDur / t.ts;
      if (Math.abs(fromTable - media) > tol(media)) add('evidence', 'dur-stts-mdhd', `Track ${t.id}: tổng thời lượng mẫu (stts) ${fromTable.toFixed(2)} s khác thời lượng khai báo trong mdhd ${media.toFixed(2)} s (timescale ${t.ts}).`);
    }
    const pres = t.editDur != null && movieTs ? t.editDur / movieTs : media;   // có edit list: thời lượng trình chiếu = tổng segment_duration / timescale phim
    if (t.editDur != null && movieTs) info.editLists = true;
    maxPres = Math.max(maxPres, pres);
  }
  if (movieTs && movieDur && maxPres && tracks.length) {
    const md = movieDur / movieTs;
    if (Math.abs(md - maxPres) > tol(Math.max(md, maxPres)) && !info.fragmented) add('evidence', 'dur-mvhd-tracks', `Thời lượng phim trong mvhd ${md.toFixed(2)} s khác thời lượng track dài nhất ${maxPres.toFixed(2)} s (đã tính timescale${info.editLists ? ' và edit list' : ''}).`);
    info.timing = { movieSec: md, trackSec: maxPres, editLists: !!info.editLists };
  } else if (!anyDur && !info.fragmented) add('insufficient', 'no-duration-check', 'Không đủ dữ liệu để so sánh thời lượng.');

  // Phạm vi chunk (chỉ tệp không phân mảnh)
  await coverage(r, ctl, tracks, tops, info, add);
}

async function scanTrak(r, ctl, tb, info, add) {
  const t = { id: 0, handler: '', ts: 0, mdhdDur: 0, sttsDur: null, editDur: null, entries: 0, nSamples: 0, nChunks: 0, encrypted: false, ok: true, cov: null };
  const kids = await walk(r, ctl, tb.off + tb.hdr, tb.off + tb.size, 200);
  const tkhd = kids.boxes.find((b) => b.type === 'tkhd');
  if (tkhd) { const { u } = await readBody(r, ctl, tkhd); if (u.length >= 20) t.id = u32(u, u[0] === 1 ? 20 : 12); }
  const edts = kids.boxes.find((b) => b.type === 'edts');
  if (edts) {
    const ek = await walk(r, ctl, edts.off + edts.hdr, edts.off + edts.size, 20);
    const elst = ek.boxes.find((b) => b.type === 'elst');
    if (elst) {
      const { u, complete } = await readBody(r, ctl, elst, 16384);
      const v = u[0], n = u32(u, 4), step = v === 1 ? 20 : 12;
      if (n * step + 8 <= u.length) { let sum = 0; for (let i = 0; i < n; i++) { const o = 8 + i * step; sum += v === 1 ? u64(u, o) : u32(u, o); } t.editDur = sum; }
      else if (!complete || n * step + 8 > u.length) add('insufficient', 'elst-big', `Track ${t.id}: edit list quá lớn/bị cắt; không dùng để so sánh thời lượng.`);
    }
  }
  const mdia = kids.boxes.find((b) => b.type === 'mdia');
  if (!mdia) { t.ok = false; add('insufficient', 'no-mdia', `Track ${t.id}: không có 'mdia'.`); return t; }
  const mk = await walk(r, ctl, mdia.off + mdia.hdr, mdia.off + mdia.size, 50);
  const mdhd = mk.boxes.find((b) => b.type === 'mdhd'), hdlr = mk.boxes.find((b) => b.type === 'hdlr'), minf = mk.boxes.find((b) => b.type === 'minf');
  if (mdhd) { const { u } = await readBody(r, ctl, mdhd); if (u.length >= 20) { const v = u[0]; t.ts = u32(u, v === 1 ? 20 : 12); t.mdhdDur = v === 1 ? u64(u, 24) : u32(u, 16); } }
  if (hdlr) { const { u } = await readBody(r, ctl, hdlr, 64); if (u.length >= 12) t.handler = T(u, 8); }
  if (!t.ts) add('evidence', 'mdhd-ts0', `Track ${t.id}: 'mdhd' thiếu hoặc timescale 0.`);
  if (!minf) { t.ok = false; add('insufficient', 'no-minf', `Track ${t.id}: không có 'minf'.`); return t; }
  const nk = await walk(r, ctl, minf.off + minf.hdr, minf.off + minf.size, 50);
  const dinf = nk.boxes.find((b) => b.type === 'dinf'), stbl = nk.boxes.find((b) => b.type === 'stbl');
  if (dinf) {
    const dk = await walk(r, ctl, dinf.off + dinf.hdr, dinf.off + dinf.size, 10);
    const dref = dk.boxes.find((b) => b.type === 'dref');
    if (dref) {
      const { u } = await readBody(r, ctl, dref, 4096); const n = u32(u, 4); let p = 8;
      for (let i = 0; i < n && p + 12 <= u.length; i++) { const sz = u32(u, p), flags = (u[p + 9] << 16) | (u[p + 10] << 8) | u[p + 11]; if (!(flags & 1)) { t.external = true; break; } p += sz || 12; }
    }
  }
  if (t.external) add('insufficient', 'dref-external', `Track ${t.id}: dữ liệu mẫu nằm ở tệp ngoài (dref); không đối chiếu phạm vi dữ liệu.`);
  if (!stbl) { t.ok = false; add('insufficient', 'no-stbl', `Track ${t.id}: không có 'stbl'.`); return t; }
  const sk = await walk(r, ctl, stbl.off + stbl.hdr, stbl.off + stbl.size, 100);
  const by = (ty) => sk.boxes.find((b) => b.type === ty);
  // stsd: nhiều sample entry, mã hóa
  const stsd = by('stsd');
  if (stsd) {
    const { u, complete } = await readBody(r, ctl, stsd, 8192);
    t.entries = u32(u, 4);
    let p = 8, tiled = true, n = 0;
    while (n < t.entries && p + 8 <= u.length) {
      const sz = u32(u, p), ty = T(u, p + 4);
      if (sz < 8) { tiled = false; break; }
      if (ENC_TYPES.has(ty)) t.encrypted = true;
      if (sz >= 16 && p + sz <= u.length) { // tìm 'sinf'/'tenc' bên trong entry (tên box con, chỉ để ghi nhận mã hóa)
        const inner = u.subarray(p, p + sz); const s = String.fromCharCode(...inner.subarray(0, Math.min(inner.length, 512)));
        if (s.includes('sinf') || s.includes('tenc')) t.encrypted = true;
      }
      p += sz; n++;
    }
    if (complete && (n < t.entries || (tiled && p !== u.length))) add('evidence', 'stsd-tiling', `Track ${t.id}: 'stsd' khai báo ${t.entries} sample entry nhưng cấu trúc không khớp (đọc được ${n}).`);
    if (t.entries > 1) add('info', 'multi-entry', `Track ${t.id}: có ${t.entries} sample entry (được phép).`);
    if (t.encrypted) add('info', 'encrypted', `Track ${t.id}: có mã hóa (CENC/'sinf'). Chỉ kiểm tra cấu trúc, không kiểm tra nội dung, không giải mã.`);
  } else add('insufficient', 'no-stsd', `Track ${t.id}: không có 'stsd'.`);
  // các bảng
  const tab = {};
  for (const ty of ['stts', 'stsc', 'stsz', 'stz2', 'stco', 'co64']) { const b = by(ty); if (b) tab[ty] = b; }
  t.tab = tab; t.skBoxes = sk.boxes;
  if (tab.stts) {
    const h = await rd(r, ctl, tab.stts.off + tab.stts.hdr, 8, 'hdr'); const n = u32(h, 4);
    if (n * 8 <= ctl.lim.tableBytes - ctl.tab && n <= 2000000) {
      const s = new Tab(r, ctl, tab.stts.off + tab.stts.hdr + 8, n * 2, 32); let cnt = 0, dur = 0;
      for (let i = 0; i < n; i++) { const c = await s.next(), d = await s.next(); cnt += c; dur += c * d; }
      t.sttsDur = dur; t.sttsCount = cnt;
    } else add('insufficient', 'stts-big', `Track ${t.id}: bảng 'stts' quá lớn; không đối chiếu thời lượng mẫu.`);
  }
  return t;
}

// Kiểm tra bảng mẫu/chunk và phạm vi chunk. Chỉ cho tệp một moov, không phân mảnh, không có tham chiếu ngoài.
async function coverage(r, ctl, tracks, tops, info, add) {
  const mdats = tops.filter((b) => b.type === 'mdat').map((b) => [b.off + b.hdr, b.off + b.size]).sort((a, b) => a[0] - b[0]);
  const why = [];
  if (info.fragmented) why.push('tệp phân mảnh (fMP4)');
  if (info.moovMeta || info.tops.meta) why.push("có 'meta' (có thể chứa dữ liệu tham chiếu ngoài bảng mẫu)");
  if ((info.tops.moov || 0) !== 1) why.push('không có đúng một moov');
  if (!mdats.length) why.push("không có 'mdat'");
  if (tracks.some((t) => t.external)) why.push('có tham chiếu dữ liệu ngoài');
  if (tracks.some((t) => !t.ok)) why.push('track thiếu cấu trúc');
  if (!tracks.length) why.push('không có track');
  if (why.length) { if (!info.fragmented) add('insufficient', 'coverage-skip', 'Không đối chiếu phạm vi dữ liệu: ' + why.join('; ') + '.'); return; }
  try {
    let R = 0, M = 0, outside = 0, nChunksAll = 0; const evid = [];
    for (const [a, b] of mdats) M += b - a;
    for (const t of tracks) {
      const tab = t.tab;
      const co = tab.stco || tab.co64, sz = tab.stsz || tab.stz2, sc = tab.stsc;
      if (!co || !sz || !sc) { add('insufficient', 'coverage-missing', `Track ${t.id}: thiếu bảng stco/co64, stsz/stz2 hoặc stsc; không đối chiếu phạm vi dữ liệu.`); return; }
      const w = tab.stco ? 32 : 64;
      const hco = await rd(r, ctl, co.off + co.hdr, 8, 'hdr'), nChunks = u32(hco, 4);
      const hsc = await rd(r, ctl, sc.off + sc.hdr, 8, 'hdr'), nRuns = u32(hsc, 4);
      let nSamples = 0, fixedSize = 0, szOff = 0, szBits = 32;
      if (tab.stsz) { const h = await rd(r, ctl, sz.off + sz.hdr, 12, 'hdr'); fixedSize = u32(h, 4); nSamples = u32(h, 8); szOff = sz.off + sz.hdr + 12; }
      else { const h = await rd(r, ctl, sz.off + sz.hdr, 12, 'hdr'); szBits = h[7]; nSamples = u32(h, 8); szOff = sz.off + sz.hdr + 12; if (![4, 8, 16].includes(szBits)) { add('insufficient', 'stz2-width', `Track ${t.id}: 'stz2' field_size ${szBits} chưa hỗ trợ.`); return; } }
      t.nSamples = nSamples; t.nChunks = nChunks; nChunksAll += nChunks;
      if (nChunksAll > ctl.lim.maxChunks) { add('insufficient', 'coverage-chunks', `Quá ${ctl.lim.maxChunks} chunk; không đối chiếu phạm vi dữ liệu.`); return; }
      if (nRuns * 12 > ctl.lim.tableBytes) { add('insufficient', 'stsc-big', 'Bảng stsc quá lớn.'); return; }
      // stsc
      const runs = []; const ts = new Tab(r, ctl, sc.off + sc.hdr + 8, nRuns * 3, 32);
      for (let i = 0; i < nRuns; i++) runs.push([await ts.next(), await ts.next(), await ts.next()]);
      let valid = nRuns > 0 && runs[0][0] === 1;
      for (let i = 0; i < nRuns && valid; i++) { if (runs[i][1] <= 0 || runs[i][2] < 1 || runs[i][2] > Math.max(1, t.entries) || (i && runs[i][0] <= runs[i - 1][0]) || runs[i][0] > nChunks) valid = false; }
      if (!valid) { if (nChunks || nSamples) add('evidence', 'stsc-invalid', `Track ${t.id}: bảng stsc không hợp lệ (first_chunk không tăng từ 1, samples_per_chunk ≤ 0, hoặc sample_description_index vượt ${t.entries} entry).`); else continue; return; }
      // tổng mẫu theo stsc phải khớp stsz (và stts)
      let implied = 0;
      for (let i = 0; i < nRuns; i++) { const last = i + 1 < nRuns ? runs[i + 1][0] - 1 : nChunks; implied += (last - runs[i][0] + 1) * runs[i][1]; }
      if (implied !== nSamples) { add('evidence', 'samples-mismatch', `Track ${t.id}: số mẫu theo stsc (${implied}) khác số mẫu trong stsz (${nSamples}).`); return; }
      if (t.sttsCount != null && t.sttsCount !== nSamples) add('evidence', 'stts-count', `Track ${t.id}: số mẫu theo stts (${t.sttsCount}) khác số mẫu trong stsz (${nSamples}).`);
      // duyệt chunk
      const cs = new Tab(r, ctl, co.off + co.hdr + 8, nChunks, w);
      const ss = fixedSize ? null : new Tab(r, ctl, szOff, nSamples, tab.stsz ? 32 : szBits);
      let run = 0, tRef = 0;
      for (let c = 1; c <= nChunks; c++) {
        while (run + 1 < nRuns && runs[run + 1][0] <= c) run++;
        const off = await cs.next(); let size = 0;
        if (fixedSize) size = fixedSize * runs[run][1];
        else for (let k = 0; k < runs[run][1]; k++) size += await ss.next();
        if ((c & 1023) === 0) guard(ctl, 'tab');
        tRef += size;
        // phạm vi chunk phải nằm trọn trong một mdat (tìm nhị phân)
        let lo = 0, hi = mdats.length - 1, found = false;
        while (lo <= hi) { const m = (lo + hi) >> 1; if (off < mdats[m][0]) hi = m - 1; else if (off >= mdats[m][1] && !(size === 0 && off === mdats[m][1])) lo = m + 1; else { found = off + size <= mdats[m][1]; break; } }
        if (!found) { outside++; if (evid.length < 3) evid.push(`chunk ${c} của track ${t.id} tại byte ${off} (${size} byte)`); }
      }
      R += tRef;
    }
    info.coverage = { referenced: R, mdatBytes: M, outside };
    if (outside) add('evidence', 'chunk-outside', `${outside} chunk tham chiếu ngoài vùng 'mdat' (ví dụ ${evid.join('; ')}).`);
    const unref = M - R;
    if (unref >= Math.max(1048576, M * 0.02)) add('evidence', 'mdat-unreferenced', `${unref} byte trong 'mdat' (${((unref / M) * 100).toFixed(1)}%) không được bảng mẫu/chunk của metadata mô tả (tham chiếu ${R} / ${M} byte).`);
    else if (!outside) add('info', 'coverage-ok', `Phạm vi chunk khớp vùng mdat (tham chiếu ${R} / ${M} byte).`);
  } catch (e) {
    if (e instanceof Stop) add('insufficient', 'coverage-limit', `Không hoàn tất đối chiếu phạm vi dữ liệu: ${e.why}.`);
    else add('insufficient', 'coverage-internal', 'Lỗi bất ngờ khi đối chiếu phạm vi dữ liệu (đã bỏ qua): ' + (e && e.message));
  }
}

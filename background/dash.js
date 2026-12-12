// DASH (MPD) không DRM, on-demand (static). Hỗ trợ SegmentTemplate (Number/Time/SegmentTimeline), SegmentList,
// SegmentBase/BaseURL (tệp fMP4 liền). Phân đoạn mp4/fMP4 (video/mp4, audio/mp4) -> ghép MP4. WebM chưa hỗ trợ.
// Nhiều Period: KHÔNG tự bỏ Period nào. Nếu không đủ bằng chứng liền mạch (C1 start/duration, C2 timeline từng luồng,
// C3 cấu hình tương thích) thì trả plan.confirm để người dùng chọn trước khi tải (mặc định giữ tất cả).
// Không hỗ trợ: dynamic (live), ContentProtection (DRM), Period dùng xlink:href (cần xác nhận, không tải được nội dung).

import { isSafeUrl, UserError, HttpError } from './util.js';

// ---- XML tối giản (service worker không có DOMParser) ----
export function parseXml(src) {
  const s = src.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (m, t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;'));
  const root = { name: '#', attrs: {}, kids: [], text: '' };
  const stack = [root];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  const ar = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const dec = (x) => x.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  let m, n = 0;
  while ((m = re.exec(s))) {
    if (++n > 200000) throw new UserError('MPD quá lớn.');
    if (m[5] !== undefined) { stack[stack.length - 1].text += dec(m[5]); continue; }
    const name = m[2].replace(/^[\w.-]+:/, '');
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    const el = { name, attrs: {}, kids: [], text: '' };
    let a;
    ar.lastIndex = 0;
    while ((a = ar.exec(m[3]))) el.attrs[a[1].replace(/^[\w.-]+:/, '')] = dec(a[2] !== undefined ? a[2] : a[3]);
    stack[stack.length - 1].kids.push(el);
    if (!m[4]) stack.push(el);
  }
  return root.kids[0] || null;
}
const kids = (e, n) => (e ? e.kids.filter((k) => k.name === n) : []);
const kid = (e, n) => kids(e, n)[0] || null;

function isoDur(s) {
  const m = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(s || '');
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
}
const tpl = (t, o) => t.replace(/\$(RepresentationID|Number|Bandwidth|Time)(?:%0(\d+)d)?\$/g, (m, k, w) => {
  const v = String(o[k] ?? '');
  return w ? v.padStart(+w, '0') : v;
}).replace(/\$\$/g, '$');

async function fetchText(url, signal) {
  if (!isSafeUrl(url)) throw new UserError('Địa chỉ không được phép (mạng nội bộ hoặc giao thức không hỗ trợ).');
  const r = await fetch(url, { signal, credentials: 'include', cache: 'no-store' });
  if (!r.ok) throw new HttpError(r.status);
  if (!isSafeUrl(r.url)) throw new UserError('Bị chuyển hướng tới địa chỉ không được phép.');
  const t = await r.text();
  if (t.length > 8e6) throw new UserError('MPD quá lớn.');
  return t;
}
const rangeOf = (s) => { const m = /^(\d+)-(\d+)$/.exec(s || ''); return m ? { off: +m[1], len: +m[2] - +m[1] + 1 } : null; };
const hasDrm = (e) => !!e && (kids(e, 'ContentProtection').length > 0);

// Danh sách mục (items) của một Representation.
function repItems(mpd, period, aset, rep, periodDur, mpdUrl) {
  const baseOf = (...els) => {
    let b = mpdUrl;
    for (const e of els) { const bu = kid(e, 'BaseURL'); if (bu && bu.text.trim()) b = new URL(bu.text.trim(), b).href; }
    return b;
  };
  const base = baseOf(mpd, period, aset, rep);
  const st = kid(rep, 'SegmentTemplate') || kid(aset, 'SegmentTemplate') || kid(period, 'SegmentTemplate');
  const sl = kid(rep, 'SegmentList') || kid(aset, 'SegmentList') || kid(period, 'SegmentList');
  const sb = kid(rep, 'SegmentBase') || kid(aset, 'SegmentBase') || kid(period, 'SegmentBase');
  const o = { RepresentationID: rep.attrs.id || '', Bandwidth: rep.attrs.bandwidth || '' };
  const items = [];
  if (st) {
    const ts = +st.attrs.timescale || 1, pto = +st.attrs.presentationTimeOffset || 0;
    let tlInfo = null;
    const init = st.attrs.initialization ? new URL(tpl(st.attrs.initialization, o), base).href : '';
    if (init) items.push({ u: init, br: null, key: null, init: true, seq: 0 });
    const media = st.attrs.media;
    if (!media) throw new UserError('SegmentTemplate thiếu thuộc tính media.');
    const tl = kid(st, 'SegmentTimeline');
    let number = st.attrs.startNumber != null ? +st.attrs.startNumber : 1;
    if (tl) {
      let t = 0, first = null;
      for (const S of kids(tl, 'S')) {
        if (S.attrs.t != null) t = +S.attrs.t;
        if (first == null) first = t;
        const d = +S.attrs.d;
        let r = S.attrs.r != null ? +S.attrs.r : 0;
        if (r < 0) r = Math.max(0, Math.ceil(((periodDur * ts) + pto - t) / d) - 1);
        for (let i = 0; i <= r; i++) {
          items.push({ u: new URL(tpl(media, { ...o, Number: number, Time: t }), base).href, br: null, key: null, init: false, seq: number, dur: d / ts });
          t += d; number++;
          if (items.length > 30000) throw new UserError('MPD có quá nhiều đoạn.');
        }
      }
      if (first != null) tlInfo = { first, end: t };
    } else {
      const d = +st.attrs.duration;
      if (!d) throw new UserError('SegmentTemplate thiếu duration/SegmentTimeline.');
      const n = Math.ceil((periodDur * ts) / d);
      if (!n || n > 30000) throw new UserError('Không xác định được số đoạn của MPD.');
      for (let i = 0; i < n; i++) items.push({ u: new URL(tpl(media, { ...o, Number: number + i, Time: i * d }), base).href, br: null, key: null, init: false, seq: number + i, dur: d / ts });
    }
    return { items, ts, pto, tl: tlInfo };
  }
  if (sl) {
    const ini = kid(sl, 'Initialization');
    if (ini) items.push({ u: new URL(ini.attrs.sourceURL || '', base).href, br: rangeOf(ini.attrs.range), key: null, init: true, seq: 0 });
    for (const [i, su] of kids(sl, 'SegmentURL').entries()) items.push({ u: new URL(su.attrs.media || '', base).href, br: rangeOf(su.attrs.mediaRange), key: null, init: false, seq: i + 1 });
    return { items };
  }
  // SegmentBase hoặc chỉ có BaseURL: một tệp liền (fMP4 có sidx)
  if (sb || kid(rep, 'BaseURL')) return { file: base };
  throw new UserError('Kiểu phân đoạn của MPD này chưa được hỗ trợ.');
}

const label = (r) => (r.h ? r.h + 'p' : r.bw ? Math.round(r.bw / 1000) + 'kbps' : '');

const EPS = 0.1; // dung sai (giây) khi so khớp mốc thời gian giữa các Period

// start/duration từng Period. has* = khai báo tường minh trong MPD (bằng chứng); phần còn lại chỉ là suy ra.
function periodTimes(periods, total) {
  const out = periods.map((p) => ({ hasS: p.attrs.start != null, hasD: p.attrs.duration != null, start: p.attrs.start != null ? isoDur(p.attrs.start) : null, dur: p.attrs.duration != null ? isoDur(p.attrs.duration) : null }));
  if (out.length && out[0].start == null) out[0].start = 0;
  for (let pass = 0; pass < 2; pass++) {
    out.forEach((o, i) => {
      const nx = out[i + 1];
      if (o.dur == null) { if (nx && nx.start != null && o.start != null) o.dur = nx.start - o.start; else if (!nx && total && o.start != null) o.dur = total - o.start; }
      if (o.start == null && i > 0 && out[i - 1].start != null && out[i - 1].dur != null) o.start = out[i - 1].start + out[i - 1].dur;
    });
  }
  return out;
}

// Các Representation dùng được của một Period.
function collect(period) {
  const vids = [], auds = [];
  let webm = false, drm = hasDrm(period);
  for (const as of kids(period, 'AdaptationSet')) {
    if (hasDrm(as)) drm = true;
    for (const rep of kids(as, 'Representation')) {
      if (hasDrm(rep)) drm = true;
      const mime = (rep.attrs.mimeType || as.attrs.mimeType || '').toLowerCase();
      const ct = (as.attrs.contentType || rep.attrs.contentType || mime.split('/')[0] || '').toLowerCase();
      const r = { as, rep, mime, bw: +rep.attrs.bandwidth || 0, w: +rep.attrs.width || +as.attrs.width || 0, h: +rep.attrs.height || +as.attrs.height || 0, lang: as.attrs.lang || '', codecs: rep.attrs.codecs || as.attrs.codecs || '', asr: rep.attrs.audioSamplingRate || as.attrs.audioSamplingRate || '' };
      if (/webm/.test(mime)) { webm = true; continue; }
      if (ct === 'video') vids.push(r); else if (ct === 'audio') auds.push(r);
    }
  }
  vids.sort((a, b) => (a.h - b.h) || (a.bw - b.bw));
  auds.sort((a, b) => b.bw - a.bw);
  return { vids, auds, webm, drm };
}

// opts.periods: chỉ số các Period người dùng đã chọn (sau khi xác nhận). Không có = tất cả.
export async function analyze(url, signal, variantIdx, opts = {}) {
  const mpd = parseXml(await fetchText(url, signal));
  if (!mpd || mpd.name !== 'MPD') throw new UserError('Không phải tệp MPD hợp lệ.');
  const unsupported = (u) => ({ summary: { proto: 'dash', variants: [], chosen: 0, label: '', duration: 0, segCount: 0, estBytes: 0, aes: false, separateAudio: false, unsupported: u, variantUrls: [] }, plan: null });
  if (mpd.attrs.type === 'dynamic') return unsupported('Đây là livestream DASH (dynamic) — chưa được hỗ trợ.');
  if (hasDrm(mpd)) return unsupported('Nguồn DASH có mã hóa/DRM (ContentProtection) — không thể tải.');
  const periods = kids(mpd, 'Period');
  if (!periods.length) return unsupported('MPD không có Period nào.');
  const total = isoDur(mpd.attrs.mediaPresentationDuration);
  const tm = periodTimes(periods, total);
  const multi = periods.length > 1;
  const col = periods.map(collect);
  if (col.some((c) => c.drm)) return unsupported('Nguồn DASH có mã hóa/DRM (ContentProtection) — không thể tải.');

  // Period dùng được: có video/âm thanh MP4, không xlink (chưa hỗ trợ), (nhiều Period) không phải tệp SegmentBase liền
  const pdur = (i) => (multi ? tm[i].dur : tm[i].dur) || total;
  const eligible = periods.map((p, i) => !p.attrs.href && (col[i].vids.length || col[i].auds.length));
  if (!eligible.some(Boolean)) {
    if (periods.every((p) => p.attrs.href)) return unsupported('Các Period dùng xlink:href (nạp từ xa) — chưa được hỗ trợ.');
    return unsupported(col.some((c) => c.webm) ? 'DASH dạng WebM chưa được hỗ trợ (chỉ hỗ trợ MP4/fMP4).' : 'MPD không có luồng video/âm thanh nào dùng được.');
  }
  const wanted = Array.isArray(opts.periods) ? opts.periods.filter((i) => Number.isInteger(i) && eligible[i]) : null;
  if (wanted && !wanted.length) throw new UserError('Chưa chọn Period nào để tải.');
  const sel = wanted ? [...new Set(wanted)].sort((a, b) => a - b) : periods.map((_, i) => i).filter((i) => eligible[i]);

  // Chọn Representation cho từng Period: Period đầu theo variantIdx; các Period sau chọn gần nhất về chiều cao/băng thông.
  const first = sel[0];
  const v0list = col[first].vids;
  const chosen = Number.isInteger(variantIdx) && v0list[variantIdx] ? variantIdx : Math.max(0, v0list.length - 1);
  const v0 = v0list[chosen] || null;
  const pick = (i) => {
    const c = col[i];
    if (i === first) return { v: v0, a: c.auds[0] || null };
    let v = null;
    if (v0 && c.vids.length) v = c.vids.reduce((b, x) => (!b || Math.abs(x.h - v0.h) < Math.abs(b.h - v0.h) || (x.h === b.h && Math.abs(x.bw - v0.bw) < Math.abs(b.bw - v0.bw)) ? x : b), null);
    else if (c.vids.length) v = c.vids[c.vids.length - 1];
    return { v, a: c.auds[0] || null };
  };
  const per = new Map();
  for (const i of sel) {
    const { v, a } = pick(i);
    const mk = (r, role) => { if (!r) return null; const x = repItems(mpd, periods[i], r.as, r.rep, pdur(i), url); return { role, r, x }; };
    per.set(i, { v: mk(v, 'video'), a: mk(a, 'audio') });
  }
  if (multi && sel.length > 1) for (const i of sel) { const q = per.get(i); for (const k of [q.v, q.a]) if (k && k.x.file) return unsupported('MPD nhiều Period dùng tệp liền (SegmentBase) — chưa hỗ trợ ghép nhiều Period.'); }

  // Chữ ký cấu hình (C3) và bằng chứng (C1, C2) cho mỗi ranh giới giữa hai Period liên tiếp (trong tập đã chọn)
  const sigOf = (i) => {
    const q = per.get(i), f = (k) => (k ? `${k.r.mime}|${k.r.codecs}|${k.r.w}x${k.r.h}|${k.r.asr}|ts${k.x.ts || 0}` : '-');
    return f(q.v) + ' // ' + f(q.a);
  };
  const tlEnd = (i, k) => { const t = k && k.x.tl; return t ? tm[i].start + (t.end - k.x.pto) / k.x.ts : null; };
  const tlStart = (i, k) => { const t = k && k.x.tl; return t ? tm[i].start + (t.first - k.x.pto) / k.x.ts : null; };
  const near = (a, b) => a != null && b != null && Math.abs(a - b) <= EPS;
  const bounds = [];
  for (let n = 0; n + 1 < sel.length; n++) {
    const i = sel[n], j = sel[n + 1], A = per.get(i), B = per.get(j);
    const c1 = j === i + 1 && tm[i].hasD && tm[j].hasS && tm[i].start != null && near(tm[i].start + tm[i].dur, tm[j].start);
    let c2 = true, any = false;
    for (const role of ['v', 'a']) {
      if (!A[role] && !B[role]) continue;
      any = true;
      if (!A[role] || !B[role] || !(j === i + 1) || !near(tlEnd(i, A[role]), tlStart(j, B[role]))) c2 = false;
    }
    bounds.push({ from: i, to: j, c1, c2: c2 && any, c3: sigOf(i) === sigOf(j) });
  }
  const groupOf = new Map(), groups = [];
  for (const i of sel) { const g = sigOf(i); if (!groupOf.has(g)) { groupOf.set(g, groups.length); groups.push(g); } }
  const allGood = bounds.every((b) => b.c1 && b.c2 && b.c3);
  const incompatible = groups.length > 1;
  const hasXlink = periods.some((p) => p.attrs.href);

  if (multi && !wanted && (!allGood || hasXlink)) {
    // Không đủ bằng chứng liền mạch: yêu cầu xác nhận TRƯỚC khi tải; mặc định giữ tất cả Period.
    const info = periods.map((p, i) => {
      const grp = eligible[i] && sel.includes(i) ? groupOf.get(sigOf(i)) : -1;
      return {
        i, start: tm[i].start, dur: tm[i].dur, startExplicit: tm[i].hasS, id: p.attrs.id || '', asset: (kid(p, 'AssetIdentifier') || { attrs: {} }).attrs.value || '',
        xlink: !!p.attrs.href, usable: !!eligible[i], group: grp, sig: eligible[i] && per.has(i) ? sigOf(i) : '',
        segs: per.has(i) && per.get(i).v ? per.get(i).v.x.items.filter((x) => !x.init).length : 0
      };
    });
    const groupsMeta = groups.map((g, k) => ({ k, sig: g }));
    return {
      summary: { proto: 'dash', variants: v0list.map((x) => ({ label: label(x), h: x.h, bw: x.bw })), chosen, label: v0 ? label(v0) : '', duration: Math.round(sel.reduce((s2, i) => s2 + (pdur(i) || 0), 0)), segCount: 0, estBytes: 0, aes: false, separateAudio: false, unsupported: '', variantUrls: [], periods: periods.length },
      plan: {
        kind: 'segments', proto: 'dash', streams: [], warn: '', label: v0 ? label(v0) : '',
        confirm: { reason: hasXlink ? 'xlink' : 'insufficient', periods: info, boundaries: bounds, groups: groupsMeta, incompatible }
      }
    };
  }
  if (wanted && incompatible) throw new UserError('Các Period đã chọn có cấu hình khác nhau (codec/độ phân giải/âm thanh/timescale) nên không ghép được vào một tệp. Hãy chọn các Period cùng cấu hình.');

  const streams = [];
  for (const role of ['v', 'a']) {
    const parts = sel.map((i) => per.get(i)[role]).filter(Boolean);
    if (!parts.length) continue;
    if (parts.length !== sel.length) throw new UserError('Một số Period không có ' + (role === 'v' ? 'video' : 'âm thanh') + ' nên không ghép được; hãy chọn các Period cùng cấu trúc.');
    const dur = sel.reduce((s2, i) => s2 + (pdur(i) || 0), 0);
    const f = parts[0];
    if (f.x.file) streams.push({ role: f.role, file: f.x.file, items: [], dur });
    else streams.push({ role: f.role, items: parts.flatMap((p) => p.x.items), dur });
  }
  const urls = streams.flatMap((s) => (s.file ? [s.file] : s.items.map((i) => i.u)));
  for (const u of urls) if (!isSafeUrl(u)) throw new UserError('MPD chứa địa chỉ không được phép (mạng nội bộ/giao thức lạ) — đã chặn.');
  let warn = '';
  if (multi) {
    if (wanted && sel.length < periods.length) warn = `Theo lựa chọn của bạn, chỉ tải ${sel.length}/${periods.length} Period (đã bỏ: ${periods.map((_, i) => i).filter((i) => !sel.includes(i)).map((i) => i + 1).join(', ')}).`;
    else if (!wanted && allGood) warn = `MPD có ${periods.length} Period liền mạch (start/duration, timeline và cấu hình khớp) — tải tất cả, nối theo thứ tự.`;
  }
  const dur = streams[0] ? streams[0].dur : 0;
  const v = per.get(first).v && per.get(first).v.r, a = per.get(first).a && per.get(first).a.r;
  const summary = {
    proto: 'dash', variants: v0list.map((x) => ({ label: label(x), h: x.h, bw: x.bw })), chosen, label: v0 ? label(v0) : '',
    duration: Math.round(dur), segCount: streams[0].items.length || 1, estBytes: v0 && v0.bw ? Math.round(((v0.bw + (a ? a.bw : 0)) * dur) / 8) : 0,
    aes: false, separateAudio: !!(v && a), mergeAudio: !!(v && a), unsupported: '', variantUrls: [], periods: periods.length
  };
  return { summary, plan: { kind: 'segments', proto: 'dash', streams, warn, label: summary.label } };
}

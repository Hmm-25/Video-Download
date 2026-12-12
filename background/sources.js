// Phát hiện nguồn video theo từng tab: quan sát phản hồi mạng (webRequest, chỉ đọc)
// + thông tin từ thẻ <video> do content script báo về. Khử trùng lặp, không đưa segment vào danh sách.

import { isSafeUrl, baseName, hostOf, applyReferer } from './util.js';
import * as store from './storage.js';

const MAX_SOURCES = 30;
const tabs = new Map(); // tabId -> Promise<state>
const dirty = new Set();
let flushTimer = null;

const key = (tabId) => 'tab' + tabId;

export function tabState(tabId) {
  if (!tabs.has(tabId)) {
    tabs.set(tabId, store.session.get(key(tabId)).then((st) => st || { sources: [], frames: {} }));
  }
  return tabs.get(tabId);
}

function persistSoon(tabId) {
  dirty.add(tabId);
  if (flushTimer) return;
  flushTimer = setTimeout(async () => {
    flushTimer = null;
    const ids = [...dirty];
    dirty.clear();
    for (const id of ids) {
      const st = await tabState(id);
      await store.session.set(key(id), st);
    }
  }, 300);
}

// Playlist con của một master (đã phân tích) được gộp vào master, không hiện thành nguồn riêng.
const pathKey = (u) => u.split('#')[0].split('?')[0];
function hiddenIds(st) {
  const child = new Set();
  for (const s of st.sources) if (s.an && s.an.variantUrls) for (const u of s.an.variantUrls) child.add(pathKey(u));
  const out = new Set();
  for (const s of st.sources) if (s.kind === 'hls' && child.has(pathKey(s.url)) && !(s.an && s.an.variantUrls && s.an.variantUrls.length)) out.add(s.id);
  return out;
}
// Cùng một video thường bị trình phát tải nhiều lần với tham số/token khác nhau -> gộp, giữ URL mới nhất.
const hostPath = (u) => { try { const x = new URL(u); return x.host + x.pathname; } catch { return u; } };
function dedupe(list) {
  const best = new Map();
  for (const s of list) {
    const key = s.kind === 'hls' || s.kind === 'dash' ? s.kind + '|' + hostPath(s.url) : s.id;
    const o = best.get(key);
    if (!o || s.seen > o.seen) best.set(key, s);
  }
  const out = [...best.values()];
  const sig = new Map();
  for (const s of out) {
    if (!s.an || !s.an.duration || !s.an.estBytes) { sig.set('i' + s.id, s); continue; }
    const key = s.kind + '|' + hostOf(s.url) + '|' + Math.round(s.an.duration) + '|' + Math.round(s.an.estBytes / 1e5);
    const o = sig.get(key);
    if (!o || s.seen > o.seen) sig.set(key, s);
  }
  return [...sig.values()];
}
const visible = (st) => { const h = hiddenIds(st); return dedupe(st.sources.filter((s) => !h.has(s.id))); };
const PROMO = /onboard|promo|banner|logo|sprite|advert|\/ads?[\/_.-]|tracking|splash|intro[_-]|welcome|tutorial/i;
// Nguồn ít có khả năng là video chính: tệp nhỏ khi đã có nguồn lớn hơn, hoặc tên gợi ý quảng cáo/hướng dẫn.
function isMinor(s, list) {
  if (list.length < 2) return false;
  const others = list.filter((o) => o !== s);
  if (PROMO.test(s.url) && others.some((o) => !PROMO.test(o.url))) return true;
  return s.kind === 'direct' && s.size > 0 && s.size < 5e6 && others.some((o) => o.kind !== 'direct' || (o.size || 0) > s.size * 3);
}

export async function refreshBadge(tabId) { updateBadge(tabId, await tabState(tabId)); }

function updateBadge(tabId, st) {
  const n = visible(st).length;
  try {
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#1e88e5' });
    chrome.action.setBadgeText({ tabId, text: n ? String(n) : '' });
  } catch { /* tab đã đóng */ }
}

export async function dropTab(tabId) {
  probed.delete(tabId);
  tabs.delete(tabId);
  await store.session.remove(key(tabId));
}

export async function resetTab(tabId) {
  probed.delete(tabId); domSeen.delete(tabId);
  const st = { sources: [], frames: {} };
  tabs.set(tabId, Promise.resolve(st));
  persistSoon(tabId);
  updateBadge(tabId, st);
}

const SEGMENT_EXT = new Set(['ts', 'm4s', 'aac', 'm4a', 'mp3', 'vtt', 'srt', 'key', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'js', 'css', 'json', 'html', 'svg', 'woff', 'woff2']);
const DIRECT_EXT = new Set(['mp4', 'webm', 'mkv', 'mov', 'm4v']);
const SEGMENT_NAME = /(?:^|[\/_-])(?:seg|segment|chunk|frag|fragment)[-_]?\d+/i;

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return 's' + (h >>> 0).toString(36);
}
const normUrl = (u) => u.split('#')[0];

function kindFromUrl(url) {
  try {
    const p = new URL(url).pathname.toLowerCase();
    if (p.endsWith('.m3u8')) return 'hls';
    if (p.endsWith('.mpd')) return 'dash';
  } catch { /* ignore */ }
  return 'direct';
}

function classify(d) {
  let path;
  try { path = new URL(d.url).pathname; } catch { return null; }
  if (d.statusCode >= 400) return null;
  const ext = ((/\.([a-z0-9]{2,5})$/i.exec(path) || [])[1] || '').toLowerCase();
  const h = {};
  for (const x of d.responseHeaders || []) h[x.name.toLowerCase()] = x.value || '';
  const mime = (h['content-type'] || '').split(';')[0].trim().toLowerCase();

  let kind = null;
  if (ext === 'm3u8' || /mpegurl/.test(mime)) kind = 'hls';
  else if (ext === 'mpd' || mime === 'application/dash+xml') kind = 'dash';
  else if (SEGMENT_EXT.has(ext)) return null;
  else if (mime === 'video/mp2t' || /iso\.segment/.test(mime)) return null;
  else if (/^video\//.test(mime) || DIRECT_EXT.has(ext)) kind = 'direct';
  if (!kind) return null;
  if (/text\/html/.test(mime)) return null;

  let size = 0; // chỉ có nghĩa với tệp trực tiếp; kích thước playlist HLS/DASH không phải dung lượng video
  if (kind === 'direct') {
    const cr = /\/(\d+)\s*$/.exec(h['content-range'] || '');
    if (cr) size = +cr[1];
    else if (d.statusCode === 200 && h['content-length']) size = +h['content-length'] || 0;
  }

  if (kind === 'direct') {
    if (size && size < 300000) return null;      // quá nhỏ: không phải video chính
    if (SEGMENT_NAME.test(path)) return null;    // dạng chunk/segment của stream
  }
  return { kind, mime, size, ranges: /bytes/.test(h['accept-ranges'] || '') || d.statusCode === 206 };
}

async function addSource(tabId, frameId, url, info, from) {
  if (!isSafeUrl(url)) return null;
  const st = await tabState(tabId);
  const u = normUrl(url);
  const id = hash(u);
  const now = Date.now();
  let s = st.sources.find((x) => x.id === id);
  if (s) {
    s.seen = now;
    if (info.docUrl && !s.docUrl) s.docUrl = info.docUrl;
    if (info.size) s.size = info.size;
    if (info.mime && !s.mime) s.mime = info.mime;
  } else {
    s = { id, url: u, kind: info.kind, mime: info.mime || '', size: info.size || 0, ranges: !!info.ranges, frameId, seen: now, first: now, from, docUrl: info.docUrl || '' };
    st.sources.push(s);
    if (st.sources.length > MAX_SOURCES) {
      st.sources.sort((a, b) => b.seen - a.seen);
      st.sources.length = MAX_SOURCES;
    }
  }
  persistSoon(tabId);
  updateBadge(tabId, st);
  return s;
}

const docOf = (d) => { const u = d.documentUrl || ''; return /^https?:/i.test(u) && u.length < 2000 ? u.split('#')[0] : ''; };

export function onNetResponse(d) {
  if (d.tabId < 0) return null; // gồm cả request do chính tiện ích gửi
  const c = classify(d);
  if (c) return addSource(d.tabId, d.frameId, d.url, { ...c, docUrl: docOf(d) }, 'net');
  return probeCandidate(d) ? (d.scanText ? scanTextResponse(d) : probe(d)) : null;
}

// Nguồn "ẩn": URL không đuôi + Content-Type chung (text/plain, octet-stream...). Đọc vài KB đầu để nhận ra playlist/MPD/MP4.
const GENERIC_MIME = new Set(['', 'text/plain', 'application/octet-stream', 'binary/octet-stream', 'application/x-octet-stream', 'text/xml', 'application/xml', 'application/x-www-form-urlencoded']);
const HINT = /m3u8|\.mpd|manifest|playlist|master|stream|video|hls|dash|\/vod\/|mp4|media/i;
const probed = new Map(); // tabId -> Set(url không fragment)
export function probeCandidate(d) {
  if (d.tabId < 0 || d.statusCode >= 400 || !(d.type === 'xmlhttprequest' || d.type === 'other' || d.type === 'media')) return false;
  let path;
  try { path = new URL(d.url).pathname; } catch { return false; }
  const ext = ((/\.([a-z0-9]{2,5})$/i.exec(path) || [])[1] || '').toLowerCase();
  if (ext !== 'json' && (SEGMENT_EXT.has(ext) || SEGMENT_NAME.test(path))) return false;
  let mime = '', len = 0;
  for (const x of d.responseHeaders || []) {
    const k = x.name.toLowerCase();
    if (k === 'content-type') mime = (x.value || '').split(';')[0].trim().toLowerCase();
    else if (k === 'content-length') len = +x.value || 0;
    else if (k === 'content-range') { const m = /\/(\d+)\s*$/.exec(x.value || ''); if (m) len = +m[1]; }
  }
  if (/json/.test(mime) || ext === 'json') {
    if (d.method !== 'GET' || (len && (len < 40 || len > 400000)) || !JSON_HINT.test(d.url)) return false;
    const set = probed.get(d.tabId) || new Set();
    const u = normUrl(d.url);
    if (set.has(u) || set.size >= 40) return false;
    set.add(u); probed.set(d.tabId, set);
    d.scanText = true;
    return true;
  }
  if (!GENERIC_MIME.has(mime)) return false;
  if (len && len < 1024) return false;
  if (len > 2e6 && !(d.type === 'media' || HINT.test(d.url))) return false; // tệp lớn không rõ: chỉ thử khi có gợi ý
  if (!HINT.test(d.url) && d.type !== 'media') return false;
  const set = probed.get(d.tabId) || new Set();
  const u = normUrl(d.url);
  if (set.has(u) || set.size >= 25) return false;
  set.add(u); probed.set(d.tabId, set);
  return true;
}
// Đọc vài KB đầu của url (có Referer của trang) và nhận ra playlist/MPD/MP4/WebM. Trả về nguồn đã thêm hoặc null.
async function sniffUrl(tabId, frameId, url, doc, from, d) {
  if (!isSafeUrl(url)) return null;
  const rel = await applyReferer([hostOf(url)], doc, 'set');
  let head, total = 0;
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-4095' }, credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!r.ok || !isSafeUrl(r.url)) return null;
    const m = /\/(\d+)\s*$/.exec(r.headers.get('content-range') || '');
    total = m ? +m[1] : +r.headers.get('content-length') || 0;
    const rd = r.body.getReader();
    head = (await rd.read()).value || new Uint8Array(0);
    rd.cancel().catch(() => {});
  } finally { rel(); }
  const txt = new TextDecoder().decode(head.subarray(0, 2048));
  if (/^\s*#EXTM3U/.test(txt)) return addSource(tabId, frameId, url, { kind: 'hls', mime: 'application/vnd.apple.mpegurl', size: 0, docUrl: doc }, from);
  if (/<MPD[\s>]/.test(txt)) return addSource(tabId, frameId, url, { kind: 'dash', mime: 'application/dash+xml', size: 0, docUrl: doc }, from);
  if (total >= 300000 && head.length > 12) {
    const t4 = String.fromCharCode(head[4], head[5], head[6], head[7]);
    if (t4 === 'ftyp') return addSource(tabId, frameId, url, { kind: 'direct', mime: 'video/mp4', size: total, ranges: true, docUrl: doc }, from);
    if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return addSource(tabId, frameId, url, { kind: 'direct', mime: 'video/webm', size: total, ranges: true, docUrl: doc }, from);
  }
  return null;
}

// URL media nằm trong văn bản (JSON API, script nhúng): m3u8/mpd/mp4/webm... kể cả dạng thoát ký tự (\/ và \u002F).
const MEDIA_URL = /(?:https?:)?\/\/[a-z0-9._~:@%-]+(?::\d+)?\/[^\s"'<>\\)]*?\.(?:m3u8|mpd|mp4|webm|m4v|mov)(?:\?[^\s"'<>\\)]*)?/gi;
export function extractMediaUrls(text, base) {
  const t = String(text).replace(/\\u002f/gi, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  const out = [];
  for (const m of t.matchAll(MEDIA_URL)) {
    let u = m[0];
    if (u.startsWith('//')) { try { u = new URL(base).protocol + u; } catch { continue; } }
    if (!isSafeUrl(u) || u.length > 2000) continue;
    if (SEGMENT_NAME.test(u.split('?')[0])) continue;
    if (!out.includes(u)) out.push(u);
    if (out.length >= 12) break;
  }
  return out;
}

const JSON_HINT = /video|player|stream|media|play|source|embed|config|manifest|playlist|hls|dash|vod|movie|episode|clip|watch|api/i;
async function scanTextResponse(d) {
  try {
    const tab = await chrome.tabs.get(d.tabId).catch(() => null);
    const doc = docOf(d) || (await frameUrlOf(d.tabId, d.frameId)) || (tab && tab.url) || '';
    if (!isSafeUrl(d.url)) return null;
    const rel = await applyReferer([hostOf(d.url)], doc, 'set');
    let text = '';
    try {
      const r = await fetch(d.url, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!r.ok || !isSafeUrl(r.url)) return null;
      const rd = r.body.getReader();
      const chunks = []; let n = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); n += value.length; if (n > 400000) { rd.cancel().catch(() => {}); break; } }
      const all = new Uint8Array(n); let p = 0; for (const c of chunks) { all.set(c, p); p += c.length; }
      text = new TextDecoder().decode(all);
    } finally { rel(); }
    await addDomUrls(d.tabId, d.frameId, extractMediaUrls(text, d.url), doc, 'api');
  } catch { /* bỏ qua */ }
  return null;
}

// URL do content script (DOM/script nhúng) hoặc phản hồi JSON gợi ý: kiểm chứng nội dung thật trước khi thêm.
export async function addDomUrls(tabId, frameId, urls, doc, from = 'dom') {
  const st = await tabState(tabId);
  const done = domSeen.get(tabId) || new Set();
  domSeen.set(tabId, done);
  for (const raw of (Array.isArray(urls) ? urls : []).slice(0, 12)) {
    if (typeof raw !== 'string' || raw.length > 2000 || !/^https?:/i.test(raw)) continue;
    const u = normUrl(raw);
    if (done.has(u) || done.size >= 60 || st.sources.some((x) => x.url === u)) continue;
    done.add(u);
    const sf = doc || (await frameUrlOf(tabId, frameId)) || '';
    try { await sniffUrl(tabId, frameId, u, sf, from); } catch { /* bỏ qua */ }
  }
}
const domSeen = new Map();

async function probe(d) {
  try {
    const tab = await chrome.tabs.get(d.tabId).catch(() => null);
    const doc = docOf(d) || (await frameUrlOf(d.tabId, d.frameId)) || (tab && tab.url) || '';
    return await sniffUrl(d.tabId, d.frameId, d.url, doc, 'probe', d);
  } catch { return null; }
}

export function onMainFrameStart(d) {
  if (d.tabId >= 0 && d.type === 'main_frame') resetTab(d.tabId);
}

// Thông tin từ content script (thẻ <video>, tiêu đề, ảnh thu nhỏ).
export async function frameInfo(tabId, frameId, info) {
  if (!info || typeof info !== 'object') return;
  const st = await tabState(tabId);
  const old = st.frames[frameId] || {};
  const furl = typeof info.url === 'string' && /^https?:/i.test(info.url) && info.url.length < 2000 ? info.url.split('#')[0] : old.url || '';
  let thumb = typeof info.thumb === 'string' && info.thumb.startsWith('data:image/jpeg;base64,') && info.thumb.length < 40000 ? info.thumb : '';
  thumb = thumb || old.thumb || '';
  const videos = (Array.isArray(info.videos) ? info.videos : []).slice(0, 6).map((v) => ({
    src: typeof v.src === 'string' && isSafeUrl(v.src) ? normUrl(v.src) : '',
    blob: !!v.blob, w: v.w | 0, h: v.h | 0, dur: v.dur | 0, playing: !!v.playing
  }));
  st.frames[frameId] = { title: String(info.title || '').slice(0, 200), thumb, videos, ts: Date.now(), url: furl };
  const keys = Object.keys(st.frames);
  if (keys.length > 20) delete st.frames[keys[0]];
  for (const v of videos) {
    if (v.src && !st.sources.some((s) => s.url === v.src)) {
      await addSource(tabId, frameId, v.src, { kind: kindFromUrl(v.src), mime: '', size: 0 }, 'element');
    }
  }
  persistSoon(tabId);
}

export function blockedReason(s) {
  if (!s) return '';
  if (s.an && s.an.unsupported) return s.an.unsupported;
  if (!isSafeUrl(s.url)) return 'Địa chỉ nguồn không được phép tải.';
  return '';
}

// Chọn nguồn phù hợp nhất cho một video trong khung (frame) nhất định.
export async function pick(tabId, frameId, currentSrc) {
  const st = await tabState(tabId);
  const list = visible(st);
  if (!list.length) return null;
  const cur = currentSrc ? normUrl(currentSrc) : '';
  const exact = cur && list.find((s) => s.url === cur);
  if (exact) return exact;
  const score = (s) => (s.frameId === frameId ? 4e15 : 0) + (blockedReason(s) ? 0 : 2e15) + (isMinor(s, list) ? 0 : 1e15) + s.seen;
  list.sort((a, b) => score(b) - score(a));
  return list[0];
}

export async function frameUrlOf(tabId, frameId) {
  const st = await tabState(tabId);
  const known = st.frames[frameId] && st.frames[frameId].url;
  if (known) return known;
  // Chưa nhận frame-info: hỏi thẳng khung đó URL hiện tại (Chrome mới không còn webRequest.documentUrl).
  try {
    const r = await chrome.tabs.sendMessage(tabId, { t: 'where' }, { frameId });
    if (r && typeof r.url === 'string' && /^https?:/i.test(r.url) && r.url.length < 2000) return r.url.split('#')[0];
  } catch { /* khung chưa có content script */ }
  return '';
}

export async function getSource(tabId, sourceId) {
  const st = await tabState(tabId);
  return st.sources.find((s) => s.id === sourceId) || null;
}

export async function setAnalysis(tabId, sourceId, an, err) {
  const st = await tabState(tabId);
  const s = st.sources.find((x) => x.id === sourceId);
  if (!s) return;
  if (an) { s.an = an; delete s.anErr; } else { s.anErr = err || 'Không phân tích được.'; }
  persistSoon(tabId);
}

export async function publicSources(tabId) {
  const st = await tabState(tabId);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const topFrame = st.frames[0] || {};
  const vis = visible(st);
  const out = vis.sort((a, b) => b.seen - a.seen).map((s) => {
    const f = st.frames[s.frameId] || topFrame;
    const vid = (f.videos || []).find((v) => v.src === s.url);
    return {
      id: s.id, kind: s.kind, host: hostOf(s.url), name: baseName(s.url), mime: s.mime, size: s.size,
      seen: s.seen, from: s.from, an: s.an || null, anErr: s.anErr || '',
      dur: vid ? vid.dur : 0, thumb: f.thumb || topFrame.thumb || '',
      title: (s.frameId === 0 ? tab && tab.title : f.title) || (tab && tab.title) || '',
      reason: blockedReason(s), minor: isMinor(s, vis)
    };
  });
  out.sort((a, b) => (a.minor ? 1 : 0) - (b.minor ? 1 : 0));
  const hasBlob = Object.values(st.frames).some((f) => (f.videos || []).some((v) => v.blob));
  if (!out.length && hasBlob) {
    out.push({
      id: 'blob', kind: 'blob', host: tab ? hostOf(tab.url || '') : '', name: '', mime: '', size: 0, seen: Date.now(),
      from: 'element', an: null, anErr: '', dur: 0, thumb: topFrame.thumb || '', title: (tab && tab.title) || '',
      reason: 'Video dùng nguồn blob/MSE (trang tự ghép luồng). Chưa hỗ trợ ở phiên bản này.'
    });
  }
  return out;
}

export async function hasBlobOnly(tabId, frameId) {
  const st = await tabState(tabId);
  const f = st.frames[frameId];
  return !!(f && (f.videos || []).some((v) => v.blob));
}

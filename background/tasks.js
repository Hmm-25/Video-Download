// Quản lý tác vụ tải. Mọi tác vụ chạy trong service worker (không phụ thuộc popup/trang);
// trạng thái lưu vào storage.session, dữ liệu có thể tiếp tục lưu vào storage.local + OPFS (sống sót cả khi tắt trình duyệt).
//   - Tệp trực tiếp: tải song song theo Range (nếu máy chủ hỗ trợ) ra tệp phần OPFS; không thì chrome.downloads.
//   - HLS/DASH: tải đoạn, ghép MP4/MKV không mã hóa lại (stream.js).
//   - Lưu: tab lưu (ui/save.html) ghép các tệp phần bằng Blob rồi chuyển cho chrome.downloads.

import { isSafeUrl, safeName, friendlyError, UserError, HttpError, applyReferer, hostOf, installGuard } from './util.js';
import * as S from './sources.js';
import * as store from './storage.js';
import { pageFetchDownload } from './pagefetch.js';
import { analyze as analyzeHls } from './hls.js';
import { analyze as analyzeDash } from './dash.js';
import { runPlan } from './stream.js';
import { rangedDownload, streamDownload, RetryBudget } from './direct.js';
import * as sched from './sched.js';
import * as gmm from './budget.js';
import { ConnController } from './acm.js';
import { validateParts, describe } from './validate.js';

const ACTIVE = new Set(['queued', 'analyzing', 'running', 'saving']);
const tasks = new Map();
const ctls = new Map();
let kaTimer = null;
let pollTimer = null;
let persistTimer = null;
let emitTimer = null;
const dirtyTabs = new Set();
const resumeTimers = new Map();

export const ready = init();

const prefixOf = (t) => 't' + t.id + '_';
const hasProgress = (rs) => !!rs && (!!rs.result || !!(rs.direct && rs.direct.started) || (rs.streams || []).some((s) => (s.parts && s.parts.length) || s.done || s.file));
const canResumeOf = (t) => !!t.rs && hasProgress(t.rs);

async function init() {
  try {
    const dnr = chrome.declarativeNetRequest;
    if (dnr && dnr.getSessionRules) {
      const rs = await dnr.getSessionRules();
      const old = rs.filter((r) => r.id >= 10).map((r) => r.id);
      if (old.length) await dnr.updateSessionRules({ removeRuleIds: old });
    }
  } catch { /* ignore */ }
  await installGuard();
  const saved = (await store.session.get('tasks')) || [];
  const resumes = await store.getResumes();
  const keep = new Set();
  for (const t of saved) tasks.set(t.id, t);
  // Khôi phục tác vụ có thể tiếp tục sau khi tắt hẳn trình duyệt (storage.session đã mất)
  for (const [id, r] of Object.entries(resumes)) {
    if (tasks.has(id)) { tasks.get(id).rs = tasks.get(id).rs || r.rs; continue; }
    if (!r || !r.task || !hasProgress(r.rs)) { await store.delResume(id); continue; }
    tasks.set(id, { ...r.task, rs: r.rs, tabId: -1, status: 'paused', msg: 'Bị gián đoạn — bấm Tiếp tục để tải tiếp.', hidden: false });
  }
  for (const t of tasks.values()) {
    if (ACTIVE.has(t.status)) {
      if (t.status === 'running' && t.downloadId != null) { keep.add(prefixOf(t)); continue; } // trình duyệt vẫn đang tải: gắn lại
      if (t.status === 'saving' && t.saveTabId != null && (await chrome.tabs.get(t.saveTabId).catch(() => null))) { keep.add(prefixOf(t)); continue; }
      if (canResumeOf(t)) { t.status = 'paused'; t.msg = 'Bị gián đoạn (trình duyệt đã dừng tiện ích) — bấm Tiếp tục để tải tiếp.'; }
      else { t.status = 'error'; t.msg = 'Bị gián đoạn: trình duyệt đã dừng tiện ích giữa chừng. Bấm Thử lại.'; t.endedAt = Date.now(); }
    }
    if ((t.status === 'paused' || t.status === 'error') && canResumeOf(t)) keep.add(prefixOf(t));
  }
  await store.cleanupOut(keep);
  for (const id of Object.keys(resumes)) if (!tasks.has(id) || !canResumeOf(tasks.get(id))) await store.delResume(id);
  refreshTimers();
}


// ---------- báo cáo lỗi để gửi cho người phát triển ----------
// Lưu lỗi gốc (tên, nội dung, vài dòng stack, nhật ký trang nếu có) vì dòng lỗi hiển thị đã được viết lại cho dễ hiểu.
function noteErr(t, e) {
  try {
    t.errRaw = { name: String((e && e.name) || typeof e), message: String((e && e.message) || e).slice(0, 400), status: e && e.status, stack: String((e && e.stack) || '').split('\n').slice(0, 5).join('\n').slice(0, 600), log: (e && e.vdLog) || null };
  } catch { /* bỏ */ }
}
// Bỏ phần sau dấu ? và # (thường chứa token/khóa), giữ tên miền và đường dẫn.
const cleanUrl = (u) => { try { const x = new URL(u); return x.origin + x.pathname.slice(0, 200) + (x.search ? '?…(đã bỏ)' : ''); } catch { return String(u || '').slice(0, 80); } };
export async function errorReport(id) {
  await ready;
  const t = tasks.get(id);
  if (!t) return null;
  const s = await store.getSettings().catch(() => ({}));
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const L = [
    '=== Video Download — báo cáo lỗi ===',
    'Phiên bản: ' + (chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version),
    'Thời điểm: ' + new Date().toISOString() + ' (múi giờ ' + (-new Date().getTimezoneOffset() / 60) + ')',
    'Trình duyệt: ' + ua,
    '',
    '[Tác vụ]',
    'id: ' + t.id + ' · loại: ' + t.kind + (t.tgKey ? ' (Telegram, tải qua trang)' : t.viaPage ? ' (tải qua trang)' : '') + ' · định dạng: ' + (t.fmt || '?') + ' · đuôi: ' + (t.ext || '?'),
    'trang: ' + cleanUrl(t.pageUrl),
    'nguồn: ' + cleanUrl(t.url),
    'trạng thái: ' + t.status + ' · ' + Math.round(t.pct || 0) + '% · đã tải ' + (t.loaded || 0) + ' / ' + (t.total || '?') + ' byte' + (t.totalEst ? ' (ước tính)' : '') + ' · kết nối: ' + (t.threads || 1),
    'lỗi hiển thị: ' + (t.msg || '?'),
    'toàn vẹn: ' + (t.integrity && t.integrity.text ? t.integrity.text : '-'),
    '',
    '[Cài đặt]',
    JSON.stringify({ accel: s.accel, scheduler: s.scheduler, rangeStrict: s.rangeStrict, integrity: s.integrity, connections: s.connections, format: s.format, floating: s.floating })
  ];
  if (t.errRaw) {
    L.push('', '[Lỗi gốc]', t.errRaw.name + (t.errRaw.status ? ' (HTTP ' + t.errRaw.status + ')' : '') + ': ' + t.errRaw.message);
    if (t.errRaw.stack) L.push(t.errRaw.stack);
    if (t.errRaw.log && t.errRaw.log.length) L.push('', '[Nhật ký tải qua trang]', ...t.errRaw.log);
  }
  if (t.diag && t.diag.length) L.push('', '[Diễn biến tác vụ]', ...t.diag);
  return L.join('\n');
}

// ---------- tiện ích nội bộ ----------
// Tên tệp = dãy số ngẫu nhiên 10 chữ số (ví dụ 1000179764), không dùng tiêu đề trang (tránh ký tự lạ, tên dài)
const newIdName = () => '1' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function pub(t) {
  const now = Date.now();
  const act = ACTIVE.has(t.status);
  return {
    id: t.id, tabId: t.tabId, sourceId: t.sourceId, status: t.status, msg: t.msg, warn: t.warn || '',
    pct: t.pct || 0, loaded: t.loaded || 0, total: t.total || 0, totalEst: !!t.totalEst,
    speed: t.status === 'running' ? t.speed || 0 : 0, eta: t.status === 'running' ? t.eta : null,
    elapsed: Math.max(0, ((act ? now : t.endedAt || now) - t.startedAt) / 1000),
    fmt: t.fmt, filename: t.filename, threads: t.threads || 1, host: t.host, hidden: !!t.hidden,
    canRetry: (t.status === 'error' || t.status === 'canceled') && !canResumeOf(t) && !!t.url,
    canResume: t.status === 'paused' || (t.status === 'error' && canResumeOf(t)),
    canPause: t.status === 'running' && !t.mux && (t.downloadId != null || (t.rs && !t.rs.finalized)),
    stage: t.mux ? 'mux' : t.status, startedAt: t.startedAt,
    downloadId: t.saveDownloadId ?? t.downloadId ?? null,
    validator: t.validator || '', integrity: t.integrity || null,
    confirm: t.status === 'confirm' ? t.confirm || null : null
  };
}

export function listTasks(tabId) {
  return [...tasks.values()].filter((t) => tabId == null || t.tabId === tabId).sort((a, b) => b.startedAt - a.startedAt).map(pub);
}

function writeTasks() {
  const list = [...tasks.values()].slice(-60).map((t) => ({ ...t }));
  store.session.set('tasks', list);
}
function persistSoon() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => { persistTimer = null; writeTasks(); }, 400);
}
function persistNow() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  writeTasks();
}
// Trạng thái có thể tiếp tục: bền cả khi tắt trình duyệt
const RESUME_FIELDS = ['id', 'url', 'kind', 'pageUrl', 'refUrl', 'title', 'host', 'variant', 'filename', 'ext', 'fmt', 'startedAt', 'sourceId', 'total', 'totalEst', 'format', 'periodSel', 'idName', 'pageDur', 'durOk', 'viaPage', 'tgKey', 'dir'];
function persistResume(t, now) {
  const run = () => {
    resumeTimers.delete(t.id);
    if (!canResumeOf(t)) return;
    const o = {};
    for (const k of RESUME_FIELDS) o[k] = t[k];
    store.setResume(t.id, { task: o, rs: t.rs });
  };
  if (now) { clearTimeout(resumeTimers.get(t.id)); run(); return; }
  if (!resumeTimers.has(t.id)) resumeTimers.set(t.id, setTimeout(run, 1500));
}

function sendPanel(tabId) {
  if (tabId == null || tabId < 0) return;
  const list = [...tasks.values()].filter((x) => x.tabId === tabId && !x.hidden).sort((a, b) => b.startedAt - a.startedAt).map(pub);
  chrome.tabs.sendMessage(tabId, { t: 'tasks', tasks: list }, { frameId: 0 }).catch(() => {});
}

function emit(t, now) {
  if (now) { persistNow(); sendPanel(t.tabId); return; }
  persistSoon();
  dirtyTabs.add(t.tabId);
  if (emitTimer) return;
  emitTimer = setTimeout(() => {
    emitTimer = null;
    for (const id of dirtyTabs) sendPanel(id);
    dirtyTabs.clear();
  }, 300);
}

export function pushTab(tabId) { sendPanel(tabId); }

function refreshTimers() {
  const all = [...tasks.values()];
  const active = all.some((t) => ACTIVE.has(t.status));
  if (active && !kaTimer) kaTimer = setInterval(() => { try { chrome.runtime.getPlatformInfo(() => {}); } catch { /* ignore */ } }, 20000);
  if (!active && kaTimer) { clearInterval(kaTimer); kaTimer = null; }
  const native = all.some((t) => t.status === 'running' && t.downloadId != null);
  if (native && !pollTimer) pollTimer = setInterval(pollNative, 1000);
  if (!native && pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

async function dropFiles(t) {
  try { await store.removeMany(await store.listPrefix(prefixOf(t))); } catch { /* ignore */ }
}

function setStatus(t, status, msg, force) {
  if (!force && !ACTIVE.has(t.status)) return; // đã kết thúc/tạm dừng: bỏ qua
  t.status = status;
  t.msg = msg || '';
  (t.diag || (t.diag = [])).push(new Date().toTimeString().slice(0, 8) + ' ' + status + (msg ? ': ' + String(msg).slice(0, 160) : '')); if (t.diag.length > 25) t.diag.shift();
  if (status !== 'running' && status !== 'analyzing') t.mux = false;
  if (!ACTIVE.has(status)) {
    t.endedAt = Date.now();
    if (status === 'done') { t.pct = 100; }
    t.speed = 0; t.eta = null;
    const c = ctls.get(t.id);
    if (c) { for (const f of c.cleanup) { try { f(); } catch { /* ignore */ } } ctls.delete(t.id); }
    if (status === 'paused') persistResume(t, true);
    else if (status === 'error' && canResumeOf(t)) persistResume(t, true);
    else { dropFiles(t); store.delResume(t.id); t.rs = null; }
    if (status === 'done' || status === 'error') store.addHistory(t);
  }
  refreshTimers();
  emit(t, true);
}

// Số liệu hiển thị được làm mượt: tốc độ = trung bình trượt ~6 giây (rồi lọc nhẹ), dung lượng/phần trăm không giảm,
// tổng ước tính (HLS) hội tụ dần thay vì nhảy theo từng đoạn, ETA lọc nhẹ.
const speedSamples = new WeakMap();
function progress(t, loaded, total, est, pctOverride) {
  const now = Date.now();
  if (!t._lt) { speedSamples.set(t, [[now, loaded]]); t._lt = now; t._ll = loaded; t.total = 0; t.eta = null; t.speed = 0; t.pct = 0; }
  else if (loaded < t.loaded) loaded = t.loaded; // đoạn đang tải bị tải lại (retry) không làm số liệu lùi
  const S = speedSamples.get(t) || [[now, loaded]];
  speedSamples.set(t, S);
  if (now - S[S.length - 1][0] >= 250) {
    S.push([now, loaded]);
    while (S.length > 2 && now - S[0][0] > 6000) S.shift();
    const dt = (now - S[0][0]) / 1000;
    if (dt >= 1) {
      const inst = Math.max(0, (loaded - S[0][1]) / dt);
      t.speed = t.speed ? t.speed * 0.7 + inst * 0.3 : inst;
    }
  }
  if (est && total > 0) total = t.total && t.totalEst ? Math.round(t.total * 0.85 + total * 0.15) : total;
  if (total > 0 && total < loaded) total = loaded;
  t.loaded = loaded; t.total = total; t.totalEst = est;
  const pct = pctOverride != null ? pctOverride : total > 0 ? Math.min(100, (loaded / total) * 100) : 0;
  t.pct = Math.max(t.pct || 0, pct);
  const el = (now - t.startedAt) / 1000;
  if (t.speed > 1 && total > loaded && el > 3) {
    const raw = (total - loaded) / t.speed;
    t.eta = t.eta ? t.eta * 0.8 + raw * 0.2 : raw;
  } else t.eta = null;
  emit(t);
}

// ---------- bắt đầu / điều khiển ----------
const MIME_EXT = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v' };
function directExt(src) {
  if (MIME_EXT[src.mime]) return MIME_EXT[src.mime];
  const m = /\.([a-z0-9]{2,4})(?:$|[?#])/i.exec(new URL(src.url).pathname);
  return m && ['mp4', 'webm', 'mkv', 'mov', 'm4v'].includes(m[1].toLowerCase()) ? m[1].toLowerCase() : 'mp4';
}

const TG_EXT = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' };
const mimeExt = (t) => TG_EXT[String(t || '').split(';')[0].trim().toLowerCase()] || '';

// Telegram Web (K/A): nội dung tải do module telegram.js yêu cầu; luôn qua trang. name = tên tệp không đuôi; key chống tải trùng.
export async function startTg(tabId, frameId, o) {
  await ready;
  const url = String(o.url || '');
  if (!/^(blob:)?https:\/\/(web|webk|webz)\.telegram\.org\//.test(url)) throw new UserError('Địa chỉ không hợp lệ: ' + url.slice(0, 70));
  const key = String(o.key || '').slice(0, 200);
  if (key) for (const t of tasks.values()) if (t.tabId === tabId && t.tgKey === key && t.status !== 'error' && t.status !== 'canceled') return t.id;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const ext = /^(mp4|webm|mov|mkv|jpg|png|webp|gif)$/.test(o.ext) ? o.ext : 'mp4';
  const task = {
    id: newId(), tabId, sourceId: '', frameId: frameId || 0, url, kind: 'direct', viaPage: true, tgKey: key, pageUrl: (tab && tab.url) || '', refUrl: (tab && tab.url) || '',
    title: 'Telegram', host: 'web.telegram.org', status: 'queued', msg: 'Đang chuẩn bị…', loaded: 0, total: 0, totalEst: false, pct: 0, speed: 0, eta: null,
    pageDur: Number.isFinite(o.pageDur) && o.pageDur > 0 ? Math.round(o.pageDur) : 0, durOk: false,
    startedAt: Date.now(), threads: 4, ext, fmt: 'Telegram', filename: '', hidden: false
  };
  task.idName = safeName(String(o.name || ''), '') || newIdName();
  task.dir = String(o.dir || '').split('/').map((x) => safeName(x, '')).filter(Boolean).slice(0, 4).join('/');
  task.filename = task.idName + '.' + ext;
  tasks.set(task.id, task);
  emit(task, true);
  run(task);
  return task.id;
}

export async function cancelTg(tabId) {
  await ready;
  for (const t of [...tasks.values()]) if (t.tabId === tabId && t.tgKey && (ACTIVE.has(t.status))) await cancel(t.id);
}

export async function start(tabId, sourceId, variant, pageDur) {
  await ready;
  const src = await S.getSource(tabId, sourceId);
  if (!src) throw new UserError('Không tìm thấy nguồn video (trang có thể đã tải lại). Hãy phát video rồi thử lại.');
  const why = S.blockedReason(src);
  if (why) throw new UserError(why);
  for (const t of tasks.values()) if (t.tabId === tabId && t.sourceId === sourceId && (ACTIVE.has(t.status) || t.status === 'paused' || t.status === 'confirm')) return t.id;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const seg = src.kind === 'hls' || src.kind === 'dash';
  const ext = seg ? 'mp4' : directExt(src);
  // Referer: khung phát video (iframe nhúng có thể khác trang chính) > trang
  const refUrl = src.docUrl || (await S.frameUrlOf(tabId, src.frameId)) || (tab && tab.url) || '';
  const task = {
    id: newId(), tabId, sourceId, frameId: src.frameId, url: src.url, kind: src.kind, pageUrl: (tab && tab.url) || '', refUrl,
    title: (tab && tab.title) || hostOf(src.url), host: hostOf(src.url),
    variant: Number.isInteger(variant) ? variant : undefined,
    status: 'queued', msg: 'Đang chuẩn bị…', loaded: 0, total: src.size || 0, totalEst: false, pct: 0, speed: 0, eta: null,
    pageDur: Number.isFinite(pageDur) && pageDur > 0 && pageDur < 86400 ? Math.round(pageDur) : 0, durOk: false,
    startedAt: Date.now(), threads: 1, ext,
    fmt: src.kind === 'hls' ? 'HLS' : src.kind === 'dash' ? 'DASH' : ext.toUpperCase(),
    filename: '', hidden: false
  };
  task.idName = newIdName();
  task.filename = task.idName + '.' + ext;
  tasks.set(task.id, task);
  emit(task, true);
  run(task);
  return task.id;
}

async function run(task) {
  const ctl = { abort: new AbortController(), canceled: false, pausing: false, cleanup: [], referer: null, budget: new RetryBudget(150) };
  ctls.set(task.id, ctl);
  refreshTimers();
  try {
    const settings = await store.getSettings();
    gmm.configure(settings.memBudgetMB || gmm.DEFAULT_MB);
    if (settings.scheduler !== false) {
      sched.configure({ maxTasks: settings.maxTasks || sched.DEFAULTS.maxTasks, maxConns: settings.maxConns || sched.DEFAULTS.maxConns });
      const showPos = () => { const p = sched.queuePosition(task.id); if (p && task.status === 'queued') { const m = 'Đang chờ lượt tải (vị trí ' + p + ')…'; if (task.msg !== m) { task.msg = m; emit(task); } } };
      const unsub = sched.onChange(showPos);
      try { const wait = sched.acquireSlot(task.id, { signal: ctl.abort.signal, priority: task.resumed ? 0 : 1 }); showPos(); ctl.release = await wait; } finally { unsub(); }
    }
    if (task.kind === 'direct') await runDirect(task, ctl, settings);
    else await runSegTask(task, ctl, settings);
  } catch (e) {
    if (ctl.canceled) setStatus(task, 'canceled', 'Đã hủy.');
    else if (ctl.pausing && e && e.name === 'AbortError') setStatus(task, 'paused', 'Đã tạm dừng. Dữ liệu đã tải được giữ lại.', true);
    else if (e && e.name === 'AbortError') setStatus(task, 'canceled', 'Đã hủy.');
    else { noteErr(task, e); setStatus(task, 'error', friendlyError(e)); }
  } finally {
    if (ctl.release) { ctl.release(); ctl.release = null; }
  }
}

function makeReferer(ctl, task, originMode) {
  return async (hosts) => {
    if (ctl.referer) { ctl.referer(); ctl.referer = null; }
    ctl.referer = await applyReferer(hosts, task.refUrl || task.pageUrl, originMode);
    ctl.cleanup.push(() => { if (ctl.referer) { ctl.referer(); ctl.referer = null; } });
  };
}

function saver(task) {
  return () => { persistSoon(); persistResume(task); };
}

// ---- tệp trực tiếp ----
async function runDirect(task, ctl, settings) {
  if (task.viaPage) { // Telegram Web: nguồn chỉ có qua service worker của trang → luôn tải qua trang (Range song song)
    task.status = 'running'; task.msg = 'Đang tải qua trang…'; emit(task, true);
    const r = await pageFetchDownload({ signal: ctl.abort.signal, progress: (l, t) => progress(task, l, t, false) }, { tabId: task.tabId, frameId: task.frameId, url: task.url, lanes: task.tgKey ? 3 : 4 }, prefixOf(task));
    const ext = mimeExt(r.type) || task.ext;
    task.ext = ext;
    return beginSave(task, { parts: r.names, size: r.size, ext });
  }
  if (!isSafeUrl(task.url)) throw new UserError('Địa chỉ nguồn không được phép tải.');
  await makeReferer(ctl, task, 'remove')([hostOf(task.url)]);
  const native = !!(chrome.downloads && chrome.downloads.download);
  const prefix = prefixOf(task);
  if (settings.accel !== false) {
    task.rs = task.rs && task.rs.direct ? task.rs : { direct: { started: false } };
    const free = await store.freeSpace();
    const resume = task.rs.direct.started ? task.rs.direct : null;
    task.threads = Math.max(1, Math.min(16, settings.connections || 8));
    task.status = 'running'; task.msg = 'Đang kết nối…'; emit(task, true);
    let r = null, viaPage = false;
    const acm = new ConnController({ cap: task.threads, start: task.threads, auto: false }); // bộ tự điều chỉnh số kết nối đã bỏ: đo thử không thấy lợi
    const leave = settings.scheduler !== false ? sched.join(task.id, () => acm.target()) : () => {};
    try {
      r = await rangedDownload({
        signal: ctl.abort.signal, budget: ctl.budget, threads: task.threads, rangeStrict: settings.rangeStrict !== false,
        target: () => (settings.scheduler !== false ? Math.min(acm.target(), sched.allowed(task.id)) : acm.target()),
        onRate: () => acm.onRate(), onRetry: () => acm.onError(),
        // tệp quá lớn hoặc thiếu chỗ (OPFS + bản lưu cuối) -> dùng trình duyệt tải trực tiếp
        precheck: async (total) => total >= 4 * 1048576 && total <= 3 * 1073741824 && (!free || total * 2.2 < free) || (!native && total > 0),
        onProbe: (p) => { task.rs.direct = { started: true, total: p.total, etag: p.etag, lm: p.lm }; task.total = p.total; task.fmt = task.ext.toUpperCase() + ' · ' + task.threads + ' kết nối'; persistResume(task); emit(task); },
        progress: (l, t) => { progress(task, l, t, false); acm.tick(Date.now(), l); persistResume(task); }
      }, task.url, prefix, resume);
    } catch (e) {
      if (e instanceof HttpError && [401, 403, 405, 416].includes(e.status) && native) r = null; // thử đường trình duyệt
      else if (e instanceof HttpError && e.status >= 300 && e.status < 400 && task.tabId >= 0) viaPage = true; // 3xx: nội dung chỉ có qua trang (service worker của trang)
      else throw e;
    } finally { leave(); }
    if (viaPage) {
      task.rs = null; await dropFiles(task);
      task.msg = 'Máy chủ chuyển hướng yêu cầu của tiện ích — đang tải qua trang…'; task.fmt = task.ext.toUpperCase() + ' · qua trang'; task.threads = 1; emit(task, true);
      const pr = await pageFetchDownload({ signal: ctl.abort.signal, progress: (l, t) => progress(task, l, t, false) }, { tabId: task.tabId, frameId: task.frameId, url: task.url }, prefix);
      task.validator = 'none';
      progress(task, pr.size, pr.size, false, 100);
      await beginSave(task, { parts: pr.names, size: pr.size, ext: task.ext });
      return;
    }
    if (r) {
      task.rs.direct = { ...task.rs.direct, chunks: r.chunks };
      task.validator = r.validator || 'none';
      progress(task, r.size, r.size, false, 100);
      await beginSave(task, { parts: r.names, size: r.size, ext: task.ext });
      return;
    }
    task.rs = null; task.fmt = task.ext.toUpperCase(); await dropFiles(task);
  }
  if (native) {
    const id = await new Promise((res, rej) => {
      chrome.downloads.download({ url: task.url, filename: task.filename, conflictAction: 'uniquify', saveAs: false }, (did) => {
        const err = chrome.runtime.lastError;
        if (err || did === undefined) rej(new UserError('Trình duyệt không bắt đầu được tải: ' + (err ? err.message : 'không rõ lý do')));
        else res(did);
      });
    });
    task.downloadId = id;
    task.status = 'running'; task.msg = 'Đang tải…';
    refreshTimers(); emit(task, true);
    return;
  }
  await runDirectEngine(task, ctl);
}

// chrome.downloads không đặt được Referer. Nếu máy chủ từ chối (403/401), thử lại bằng engine của
// tiện ích: gửi đúng Referer (qua quy tắc DNR đã đặt trong runDirect), tải dòng ra tệp phần OPFS.
function fallbackToEngine(t) {
  const ctl = ctls.get(t.id);
  t.triedEngine = true;
  t.downloadId = null;
  t.loaded = 0; t.total = 0; t.pct = 0; t.speed = 0; t.eta = null; t._lt = 0;
  t.status = 'running'; t.msg = 'Máy chủ từ chối tải trực tiếp, đang thử lại với Referer của trang…';
  refreshTimers(); emit(t, true);
  runDirectEngine(t, ctl).catch((e) => {
    if (ctl.canceled || (e && e.name === 'AbortError')) setStatus(t, 'canceled', 'Đã hủy.');
    else { noteErr(t, e); setStatus(t, 'error', friendlyError(e)); }
  });
}

async function runDirectEngine(task, ctl) {
  task.status = 'running'; task.msg = 'Đang tải…'; emit(task, true);
  let r;
  try { r = await streamDownload({ signal: ctl.abort.signal, progress: (l, t) => progress(task, l, t, false) }, task.url, prefixOf(task)); } catch (e) {
    if (!(e instanceof HttpError && e.status >= 300 && e.status < 400 && task.tabId >= 0)) throw e;
    task.msg = 'Máy chủ chuyển hướng yêu cầu của tiện ích — đang tải qua trang…'; task.fmt = task.ext.toUpperCase() + ' · qua trang'; emit(task, true);
    r = await pageFetchDownload({ signal: ctl.abort.signal, progress: (l, t) => progress(task, l, t, false) }, { tabId: task.tabId, frameId: task.frameId, url: task.url }, prefixOf(task));
  }
  await beginSave(task, { parts: r.names, size: r.size, ext: task.ext });
}

// ---- HLS / DASH ----
async function runSegTask(task, ctl, settings) {
  const sig = ctl.abort.signal;
  setStatus(task, 'analyzing', 'Đang phân tích…');
  const analyzer = task.kind === 'dash' ? analyzeDash : analyzeHls;
  const origin = 'set';
  await makeReferer(ctl, task, origin)([hostOf(task.url)]);
  const a = await analyzer(task.url, sig, task.variant, { periods: task.periodSel });
  if (a.summary.unsupported || !a.plan) throw new UserError(a.summary.unsupported || 'Nguồn không được hỗ trợ.');
  const plan = a.plan;
  if (plan.confirm) { // DASH nhiều Period chưa đủ bằng chứng liền mạch: hỏi người dùng TRƯỚC khi tải (không bỏ Period nào)
    task.confirm = plan.confirm;
    task.fmt = 'DASH' + (a.summary.label ? ' · ' + a.summary.label : '');
    setStatus(task, 'confirm', `MPD có ${plan.confirm.periods.length} Period và chưa đủ bằng chứng là một nội dung liền mạch — cần bạn xác nhận Period nào sẽ tải.`, true);
    return;
  }
  task.fmt = (task.kind === 'dash' ? 'DASH' : 'HLS') + (a.summary.label ? ' · ' + a.summary.label : '');
  { // Chống tải nhầm: thời lượng video đang phát trên trang phải khớp thời lượng nguồn sắp tải
    const pd = task.pageDur, sd = plan.streams[0] ? plan.streams[0].dur || 0 : 0;
    if (!task.durOk && durMismatch(pd, sd)) {
      task.confirm = { kind: 'dur', pageDur: pd, srcDur: Math.round(sd) };
      setStatus(task, 'confirm', `Thời lượng không khớp: video đang phát ${fmtDur(pd)}, nguồn sắp tải ${fmtDur(sd)} — cần bạn xác nhận.`, true);
      return;
    }
  }
  task.warn = plan.warn || '';
  const base = task.idName || safeName(task.title, 'video') + (a.summary.label ? '_' + a.summary.label : '');
  const free = await store.freeSpace();
  if (a.summary.estBytes && free && a.summary.estBytes * 2.1 > free) throw new UserError('Không đủ dung lượng lưu trữ tạm để tải video này (cần khoảng gấp đôi dung lượng video).');

  const hosts = new Set([hostOf(task.url)]);
  for (const s of plan.streams) {
    if (s.file) hosts.add(hostOf(s.file));
    for (const it of s.items) { hosts.add(hostOf(it.u)); if (it.key) hosts.add(hostOf(it.key.uri)); }
  }
  await makeReferer(ctl, task, origin)([...hosts]);
  task.threads = Math.max(1, Math.min(16, settings.connections || 8));
  task.format = settings.format || 'auto';

  const leave = settings.scheduler !== false ? sched.join(task.id, () => task.threads) : () => {};
  let res;
  try { res = await runPlan({
    task, signal: sig, budget: ctl.budget, prefix: prefixOf(task), settings,
    get rs() { return task.rs || null; }, set rs(v) { task.rs = v; },
    save: saver(task),
    onRate: () => {}, target: () => (settings.scheduler !== false ? sched.allowed(task.id) : task.threads),
    phase: (st, msg, stage) => { task.mux = stage === 'mux'; if (task.status === 'analyzing' || task.status === 'running') setStatus(task, st, msg); else { task.status = st; task.msg = msg; emit(task, true); } },
    progress: (l, t, est, pct) => progress(task, l, t, est, pct)
  }, plan); } finally { leave(); }
  // h.rs có thể được runPlan tạo mới
  task.warn = res.warn || task.warn;
  task.ext = res.ext;
  task.filename = base + '.' + res.ext;
  task.fmt += ' → ' + (res.fmtLabel || res.ext.toUpperCase());
  progress(task, res.size, res.size, false, 100);
  await beginSave(task, res);
}

// Thông tin ranh giới trong playlist HLS (chỉ để biết; không phải bằng chứng lỗi)
function boundaryInfo(b) {
  if (!b || !(b.disc > 0 || b.maps > 1)) return [];
  return [{ kind: 'info', code: 'hls-boundaries', msg: `Playlist có ${b.disc} điểm gián đoạn (DISCONTINUITY) và ${b.maps} phần init; nội dung chèn (nếu có) không bị cắt hay bỏ.` }];
}

// Kiểm tra toàn vẹn chạy SONG SONG với bước lưu (không làm chậm lượt tải); trạng thái "xong" chờ nó kết thúc.
const vps = new Map();
async function runIntegrity(task, res) {
  try {
    if ((await store.getSettings()).integrity === false) return;
    const ig = await validateParts({ names: res.parts, size: res.size, ext: res.ext, validator: task.validator, expectDur: res.expectDur || 0, pageDur: task.durOk ? 0 : task.pageDur || 0, extra: [...(res.suspect ? [{ kind: 'evidence', ...res.suspect }] : []), ...boundaryInfo(res.boundaries)] });
    task.integrity = { state: ig.state, text: describe(ig), checked: ig.checked, ms: ig.ms, findings: ig.findings.filter((f) => f.kind !== 'info').slice(0, 8) };
  } catch (e) { task.integrity = { state: 'unknown', text: 'Hoàn tất. Bước kiểm tra gặp lỗi bất ngờ và đã được bỏ qua (tệp không bị ảnh hưởng). Chưa kiểm tra giải mã/phát hình.', checked: [], ms: 0, findings: [{ kind: 'insufficient', code: 'internal', msg: String(e && e.message).slice(0, 200) }] }; } // bộ kiểm tra không bao giờ làm hỏng lượt tải
  emit(task);
}

async function beginSave(task, res) {
  task.bytes = res.size;
  task.integrity = null;
  vps.set(task.id, runIntegrity(task, res));
  if (res.ext && task.kind === 'direct') task.filename = task.filename.replace(/\.[a-z0-9]{2,4}$/i, '') + '.' + res.ext;
  const mf = prefixOf(task) + 'mf.json';
  await store.writeManifest(mf, { parts: res.parts, size: res.size });
  setStatus(task, 'saving', 'Đang lưu vào bộ nhớ…');
  task.pct = 0; // chỉ đặt lại % khi đã sang trạng thái 'saving' (trước đó % tải phải giữ 100, không lùi)
  const q = new URLSearchParams({ task: task.id, m: mf, name: (task.dir ? task.dir + '/' : '') + task.filename, size: String(res.size) });
  // Firefox Android có thể không nạp/cho tải từ tab nền: ở Firefox mở tab nổi lên (sẽ tự đóng khi xong).
  const fx = /Firefox\//.test(navigator.userAgent || '');
  saveSeen.delete(task.id);
  const tab = await chrome.tabs.create({ url: chrome.runtime.getURL('ui/save.html?' + q), active: fx });
  task.saveTabId = tab.id;
  persistSoon();
  // Chốt chặn: nếu trang lưu không phản hồi gì thì báo lỗi rõ ràng thay vì treo vô hạn.
  setTimeout(() => {
    if (task.status !== 'saving' || task.saveTabId !== tab.id || saveSeen.has(task.id)) return;
    chrome.tabs.remove(tab.id).catch(() => {});
    if (!(task.rs && (task.rs.result || task.rs.direct))) task.rs = null;
    setStatus(task, 'error', 'Trang lưu tệp không phản hồi. Bấm Tiếp tục/Thử lại để lưu lại.');
  }, 20000);
}
const saveSeen = new Set();

export async function onSaveMsg(m, sender) {
  await ready;
  const t = tasks.get(m.taskId);
  if (!t || t.status !== 'saving' || !sender.tab) return {};
  if (t.saveTabId == null) t.saveTabId = sender.tab.id; // tin nhắn đến trước khi tabs.create kịp trả về (đã xác thực đúng trang save.html)
  if (sender.tab.id !== t.saveTabId) return {};
  saveSeen.add(t.id);
  if (m.t === 'save-hello') return {};
  if (m.t === 'save-started') { t.saveDownloadId = m.downloadId; persistSoon(); }
  else if (m.t === 'save-progress') {
    t.pct = Math.max(0, Math.min(100, +m.pct || 0));
    t.msg = `Đang lưu vào bộ nhớ… ${Math.round(t.pct)}%`;
    emit(t);
  } else if (m.t === 'save-done') {
    if (m.ok) {
      if (m.filename) t.filename = String(m.filename).split(/[\\/]/).pop();
      await vps.get(t.id); vps.delete(t.id); // đợi kiểm tra toàn vẹn (thường đã xong) trước khi báo hoàn tất
      setStatus(t, 'done', 'Hoàn tất ✓');
    } else {
      if (!(t.rs && (t.rs.result || t.rs.direct))) t.rs = null;
      setStatus(t, 'error', String(m.error || 'Lưu tệp thất bại.'));
    }
    if (!m.keepOpen) chrome.tabs.remove(sender.tab.id).catch(() => {});
  }
  return {};
}

export function onTabRemoved(tabId) {
  for (const t of tasks.values()) {
    if (t.status === 'saving' && t.saveTabId === tabId) {
      if (t.rs && t.rs.result) setStatus(t, 'error', 'Trang lưu tệp bị đóng giữa chừng. Bấm Tiếp tục để lưu lại (không phải tải lại).');
      else setStatus(t, 'error', 'Trang lưu tệp bị đóng giữa chừng. Bấm Thử lại.');
    }
  }
}

export async function cancel(id) {
  await ready;
  const t = tasks.get(id);
  if (!t || !(ACTIVE.has(t.status) || t.status === 'paused')) return;
  const c = ctls.get(id);
  if (c) { c.canceled = true; c.abort.abort(); }
  if (t.downloadId != null && chrome.downloads) { try { await chrome.downloads.cancel(t.downloadId); } catch { /* ignore */ } }
  if (t.status === 'saving') {
    if (t.saveDownloadId != null && chrome.downloads) { try { await chrome.downloads.cancel(t.saveDownloadId); } catch { /* ignore */ } }
    if (t.saveTabId != null) chrome.tabs.remove(t.saveTabId).catch(() => {});
  }
  setStatus(t, 'canceled', 'Đã hủy.', true);
}

export async function pause(id) {
  await ready;
  const t = tasks.get(id);
  if (!t || t.status !== 'running' || t.mux) return;
  if (t.downloadId != null && chrome.downloads && chrome.downloads.pause) {
    try { await chrome.downloads.pause(t.downloadId); t.status = 'paused'; t.msg = 'Đã tạm dừng.'; t.speed = 0; t.eta = null; emit(t, true); refreshTimers(); } catch { /* ignore */ }
    return;
  }
  const c = ctls.get(id);
  if (c && t.rs) { c.pausing = true; c.abort.abort(); }
}

export async function resume(id) {
  await ready;
  const t = tasks.get(id);
  if (!t || !(t.status === 'paused' || t.status === 'error')) return;
  if (t.downloadId != null && chrome.downloads && t.status === 'paused') { // tải native bị tạm dừng
    try { await chrome.downloads.resume(t.downloadId); t.status = 'running'; t.msg = 'Đang tải…'; emit(t, true); refreshTimers(); } catch {
      setStatus(t, 'error', 'Máy chủ không cho tiếp tục tải (liên kết hết hạn hoặc không hỗ trợ). Hãy dùng Thử lại để tải lại từ đầu.', true);
      t.downloadId = null;
    }
    return;
  }
  if (t.status === 'error' && !canResumeOf(t)) return;
  if (!t.url || !isSafeUrl(t.url)) throw new UserError('Địa chỉ nguồn không được phép tải.');
  // Tác vụ khôi phục sau khi tắt trình duyệt: tab cũ không còn
  t.resumed = true;
  Object.assign(t, { status: 'queued', msg: 'Đang tiếp tục…', speed: 0, eta: null, endedAt: 0, hidden: false, _lt: 0, _ll: 0, saveDownloadId: null, saveTabId: null });
  emit(t, true);
  run(t);
}

export async function retry(id) {
  await ready;
  const t = tasks.get(id);
  if (!t || ACTIVE.has(t.status) || t.status === 'done' || !t.url) return;
  if (!isSafeUrl(t.url)) throw new UserError('Địa chỉ nguồn không được phép tải.');
  await dropFiles(t); await store.delResume(t.id);
  Object.assign(t, {
    status: 'queued', msg: 'Đang chuẩn bị…', loaded: 0, total: 0, totalEst: false, pct: 0, speed: 0, eta: null,
    startedAt: Date.now(), endedAt: 0, hidden: false, downloadId: null, saveDownloadId: null, saveTabId: null,
    rs: null, warn: '', _lt: 0, _ll: 0, triedEngine: false, mux: false
  });
  emit(t, true);
  run(t);
}

export const durMismatch = (a, b) => a > 0 && b > 0 && Math.abs(a - b) > Math.max(3, Math.max(a, b) * 0.05);
export const fmtDur = (s) => { s = Math.round(s); return s >= 3600 ? Math.floor(s / 3600) + 'h' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') + 'm' : Math.floor(s / 60) + 'm' + String(s % 60).padStart(2, '0') + 's'; };

// Người dùng xác nhận vẫn tải dù thời lượng lệch (ok=true) hoặc hủy.
export async function confirmDur(id, ok) {
  await ready;
  const t = tasks.get(id);
  if (!t || t.status !== 'confirm' || !t.confirm || t.confirm.kind !== 'dur') throw new UserError('Tác vụ không ở trạng thái chờ xác nhận thời lượng.');
  if (!ok) { t.confirm = null; setStatus(t, 'canceled', 'Đã hủy.', true); return; }
  Object.assign(t, { durOk: true, confirm: null, status: 'queued', msg: 'Đang chuẩn bị…', startedAt: Date.now(), endedAt: 0 });
  emit(t, true);
  run(t);
}

// Người dùng xác nhận tập Period cần tải (sau trạng thái 'confirm'); mặc định giao diện chọn tất cả.
export async function confirmPeriods(id, periods) {
  await ready;
  const t = tasks.get(id);
  if (!t || t.status !== 'confirm') throw new UserError('Tác vụ không ở trạng thái chờ xác nhận.');
  const sel = (Array.isArray(periods) ? periods : []).filter((n) => Number.isInteger(n) && n >= 0 && n < 1000);
  if (!sel.length) throw new UserError('Hãy chọn ít nhất một Period.');
  Object.assign(t, { periodSel: [...new Set(sel)].sort((a, b) => a - b), confirm: null, status: 'queued', msg: 'Đang chuẩn bị…', startedAt: Date.now(), endedAt: 0 });
  emit(t, true);
  run(t);
}

export async function dismiss(id) {
  await ready;
  const t = tasks.get(id);
  if (t) { t.hidden = true; emit(t, true); }
}

export async function remove(id) {
  await ready;
  const t = tasks.get(id);
  if (t && !ACTIVE.has(t.status)) {
    if (t.status === 'paused' || canResumeOf(t)) { await dropFiles(t); await store.delResume(t.id); }
    tasks.delete(id); persistSoon(); sendPanel(t.tabId);
  }
}

export async function clearFinished() {
  await ready;
  const tabs = new Set();
  for (const [id, t] of tasks) if (!ACTIVE.has(t.status) && t.status !== 'paused') { tasks.delete(id); tabs.add(t.tabId); }
  await store.clearHistory();
  persistSoon();
  tabs.forEach(sendPanel);
}

// Redirect của request do tiện ích gửi (tabId < 0) tới địa chỉ không an toàn: DNR đã chặn request fetch; với tải native
// (chrome.downloads, DNR không áp dụng) thì hủy tải và báo lỗi (best-effort).
export function onUnsafeRedirect(d) {
  const h = hostOf(d.url);
  for (const t of tasks.values()) {
    if (!ACTIVE.has(t.status) || t.host !== h) continue;
    t.blocked = true;
    if (t.downloadId != null && chrome.downloads) chrome.downloads.cancel(t.downloadId).catch(() => {});
    const c = ctls.get(t.id);
    setStatus(t, 'error', 'Bị chuyển hướng tới địa chỉ không được phép (mạng nội bộ) — đã chặn.');
    if (c) { c.canceled = false; c.abort.abort(); }
  }
}

export function owns(tabId, id) {
  const t = tasks.get(id);
  return !!t && t.tabId === tabId;
}

// ---------- phân tích theo yêu cầu (popup / tự động khi thấy playlist) ----------
export async function analyzeSource(tabId, sourceId) {
  const src = await S.getSource(tabId, sourceId);
  if (!src || (src.kind !== 'hls' && src.kind !== 'dash')) return null;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const ctl = { cleanup: [] };
  try {
    const ref = src.docUrl || (await S.frameUrlOf(tabId, src.frameId)) || (tab && tab.url);
    ctl.cleanup.push(await applyReferer([hostOf(src.url)], ref, 'set'));
    const a = await (src.kind === 'dash' ? analyzeDash : analyzeHls)(src.url, AbortSignal.timeout(20000));
    await S.setAnalysis(tabId, sourceId, a.summary);
    return a.summary;
  } catch (e) {
    await S.setAnalysis(tabId, sourceId, null, friendlyError(e));
    return null;
  } finally {
    ctl.cleanup.forEach((f) => f());
  }
}

// ---------- theo dõi tải native (chrome.downloads) ----------
const NATIVE_ERR = {
  SERVER_FORBIDDEN: 'Bị từ chối (HTTP 403). Liên kết có thể đã hết hạn hoặc cần đăng nhập.',
  SERVER_UNAUTHORIZED: 'Cần đăng nhập (HTTP 401).',
  SERVER_BAD_CONTENT: 'Nguồn không còn tồn tại (HTTP 404).',
  SERVER_FAILED: 'Máy chủ trả lỗi.',
  NETWORK_FAILED: 'Mất kết nối mạng.', NETWORK_TIMEOUT: 'Hết thời gian chờ mạng.', NETWORK_DISCONNECTED: 'Mất kết nối mạng.',
  FILE_NO_SPACE: 'Hết dung lượng lưu trữ.', FILE_ACCESS_DENIED: 'Không có quyền ghi tệp.', FILE_TOO_LARGE: 'Tệp quá lớn cho ổ lưu trữ.',
  FILE_NAME_TOO_LONG: 'Tên tệp quá dài.', FILE_VIRUS_INFECTED: 'Tệp bị chặn vì nghi nhiễm mã độc.'
};

function applyNative(t, d) {
  if (d.state === 'complete') {
    t.loaded = d.fileSize > 0 ? d.fileSize : d.bytesReceived || t.loaded;
    t.total = t.loaded; t.bytes = t.loaded;
    const fn = (d.filename || '').split(/[\\/]/).pop();
    if (fn) t.filename = fn;
    setStatus(t, 'done', 'Hoàn tất ✓', true);
  } else if (d.state === 'interrupted') {
    if (t.blocked) return;
    if (d.error === 'USER_CANCELED') setStatus(t, 'canceled', 'Đã hủy.', true);
    else if (!t.triedEngine && (d.error === 'SERVER_FORBIDDEN' || d.error === 'SERVER_UNAUTHORIZED') && ctls.has(t.id)) fallbackToEngine(t);
    else setStatus(t, 'error', NATIVE_ERR[d.error] || 'Tải bị gián đoạn' + (d.error ? ` (${d.error})` : '') + '.', true);
  } else if (d.paused) {
    if (t.status === 'running') { t.status = 'paused'; t.msg = 'Đã tạm dừng.'; t.speed = 0; t.eta = null; emit(t, true); refreshTimers(); }
  } else {
    if (t.status === 'paused') { t.status = 'running'; t.msg = 'Đang tải…'; }
    progress(t, d.bytesReceived || 0, d.totalBytes > 0 ? d.totalBytes : t.total || 0, false);
  }
}

async function pollNative() {
  for (const t of tasks.values()) {
    if (t.status !== 'running' || t.downloadId == null) continue;
    try {
      const [d] = await chrome.downloads.search({ id: t.downloadId });
      if (!d) setStatus(t, 'error', 'Trình duyệt không còn tác vụ tải này.');
      else applyNative(t, d);
    } catch { /* ignore */ }
  }
}

export async function onDownloadChanged(delta) {
  await ready;
  for (const t of tasks.values()) {
    if ((t.status === 'running' || t.status === 'paused') && t.downloadId === delta.id) {
      const [d] = await chrome.downloads.search({ id: delta.id });
      if (d) applyNative(t, d);
    }
  }
}

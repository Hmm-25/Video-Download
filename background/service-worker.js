// Điểm vào của service worker: đăng ký listener ở mức cao nhất (bắt buộc với MV3) và định tuyến message.

import { friendlyError, isSafeUrl } from './util.js';
import * as S from './sources.js';
import * as T from './tasks.js';
import * as store from './storage.js';

const NET_FILTER = { urls: ['http://*/*', 'https://*/*'], types: ['media', 'xmlhttprequest', 'other', 'main_frame'] };
const analyzing = new Set();
chrome.webRequest.onResponseStarted.addListener((d) => {
  const p = S.onNetResponse(d);
  if (!p) return;
  p.then(async (src) => {
    // Phân tích playlist HLS ngay khi thấy để gộp playlist con vào master và biết trước nguồn không hỗ trợ.
    if (!src || (src.kind !== 'hls' && src.kind !== 'dash') || src.an || src.anErr || analyzing.has(d.tabId + src.id)) return;
    analyzing.add(d.tabId + src.id);
    try { await T.ready; await T.analyzeSource(d.tabId, src.id); await S.refreshBadge(d.tabId); } finally { analyzing.delete(d.tabId + src.id); }
  }).catch(() => {});
}, NET_FILTER, ['responseHeaders']);
chrome.webRequest.onBeforeRedirect.addListener((d) => { if (d.tabId < 0 && !isSafeUrl(d.redirectUrl)) T.onUnsafeRedirect(d); }, { urls: ['http://*/*', 'https://*/*'] });
chrome.webRequest.onBeforeRequest.addListener((d) => S.onMainFrameStart(d), { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] });
chrome.tabs.onRemoved.addListener((id) => { S.dropTab(id); T.onTabRemoved(id); });
if (chrome.downloads && chrome.downloads.onChanged) chrome.downloads.onChanged.addListener((d) => T.onDownloadChanged(d));

const EXT_URL = chrome.runtime.getURL('');

// ---- Xác nhận điều khoản (lần tải đầu tiên) ----
const TERMS_VER = 1;
const consentOk = async () => { const r = await chrome.storage.local.get('vd_consent'); return !!(r.vd_consent && r.vd_consent.v >= TERMS_VER); };
const NEED_CONSENT = { error: 'Cần xác nhận điều khoản sử dụng trước khi tải.', needConsent: true };

chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
  handle(m, sender).then(sendResponse, (e) => sendResponse({ error: friendlyError(e) }));
  return true;
});

async function handle(m, sender) {
  if (!m || typeof m.t !== 'string') return { error: 'Yêu cầu không hợp lệ.' };
  if (sender.id !== chrome.runtime.id) return { error: 'Nguồn gửi không hợp lệ.' };

  // Trang lưu tệp (trang của chính tiện ích, mở trong một tab)
  if (m.t.startsWith('save-')) {
    if (!sender.url || !sender.url.startsWith(EXT_URL + 'ui/save.html')) return {};
    return T.onSaveMsg(m, sender);
  }

  const fromContent = !!sender.tab && !(sender.url || '').startsWith(EXT_URL);
  const fromExtPage = (sender.url || '').startsWith(EXT_URL);
  if (!fromContent && !fromExtPage) return { error: 'Nguồn gửi không hợp lệ.' };
  // Content script: luôn dùng tab của người gửi, không tin tabId trong nội dung message.
  const tabId = fromContent ? sender.tab.id : Number.isInteger(m.tabId) ? m.tabId : null;

  switch (m.t) {
    case 'dom-urls':
      if (fromContent && Array.isArray(m.urls)) {
        const doc = /^https?:/i.test(sender.url || '') ? sender.url.split('#')[0] : '';
        S.addDomUrls(tabId, sender.frameId, m.urls, doc, 'dom').then(() => S.refreshBadge(tabId)).catch(() => {});
      }
      return {};

    case 'frame-info':
      if (fromContent) await S.frameInfo(tabId, sender.frameId, m.info);
      return {};

    case 'pick': {
      if (!fromContent) return {};
      const s = await S.pick(tabId, sender.frameId, typeof m.src === 'string' ? m.src : '');
      if (!s) return { ok: false, reason: (await S.hasBlobOnly(tabId, sender.frameId)) || m.blob ? 'blob' : 'none' };
      const why = S.blockedReason(s);
      return why ? { ok: false, reason: 'blocked', msg: why } : { ok: true, sourceId: s.id, kind: s.kind };
    }

    case 'consent-get': {
      const r = await chrome.storage.local.get(['vd_consent', 'vd_lang']);
      return { ok: true, accepted: !!(r.vd_consent && r.vd_consent.v >= TERMS_VER), lang: r.vd_lang || '' };
    }

    case 'consent-set': {
      if (m.lang === 'vi' || m.lang === 'en') await chrome.storage.local.set({ vd_lang: m.lang });
      if (m.agree === true) await chrome.storage.local.set({ vd_consent: { v: TERMS_VER, at: Date.now() } });
      return { ok: true };
    }

    case 'open-page': {
      const pages = { terms: 'ui/terms.html', privacy: 'ui/about.html' };
      if (!pages[m.page]) return { error: 'Yêu cầu không hợp lệ.' };
      await chrome.tabs.create({ url: chrome.runtime.getURL(pages[m.page]) });
      return { ok: true };
    }

    case 'start': {
      if (!(await consentOk())) return NEED_CONSENT;
      if (tabId == null) return { error: 'Thiếu tab.' };
      const id = await T.start(tabId, String(m.sourceId || ''), m.variant, +m.pageDur);
      return { ok: true, taskId: id };
    }

    case 'task-cmd': {
      const id = String(m.id || '');
      if (fromContent && !T.owns(tabId, id)) return { error: 'Không có quyền.' };
      if (m.cmd === 'cancel') await T.cancel(id);
      else if (m.cmd === 'retry') await T.retry(id);
      else if (m.cmd === 'pause') await T.pause(id);
      else if (m.cmd === 'resume') await T.resume(id);
      else if (m.cmd === 'dismiss') await T.dismiss(id);
      else if (m.cmd === 'remove') await T.remove(id);
      return { ok: true };
    }

    case 'error-report': {
      const id = String(m.id || '');
      if (fromContent && !T.owns(tabId, id)) return { error: 'Không có quyền.' };
      const text = await T.errorReport(id);
      return text ? { ok: true, text } : { error: 'Không còn dữ liệu tác vụ này.' };
    }

    case 'tg-start': {
      if (!fromContent || tabId == null) return { error: 'Không có quyền.' };
      if (!(await consentOk())) return NEED_CONSENT;
      if (!/^https:\/\/(web|webk|webz)\.telegram\.org\//.test((sender.tab && sender.tab.url) || '')) return { error: 'Chỉ dùng trên web.telegram.org, webk.telegram.org, webz.telegram.org.' };
      return { ok: true, taskId: await T.startTg(tabId, sender.frameId, m) };
    }

    case 'tg-stop': {
      if (!fromContent || tabId == null) return { error: 'Không có quyền.' };
      await T.cancelTg(tabId);
      return { ok: true };
    }

    case 'dur-confirm': {
      const id = String(m.id || '');
      if (fromContent && !T.owns(tabId, id)) return { error: 'Không có quyền.' };
      await T.confirmDur(id, !!m.ok);
      return { ok: true };
    }

    case 'confirm': {
      if (!fromExtPage) return { error: 'Không có quyền.' };
      await T.confirmPeriods(String(m.id || ''), m.periods);
      return { ok: true };
    }

    case 'my-tasks':
      if (fromContent) { await T.ready; T.pushTab(tabId); }
      return {};

    case 'popup-state': {
      if (!fromExtPage || tabId == null) return { error: 'Không có tab.' };
      await T.ready;
      return {
        sources: await S.publicSources(tabId),
        tasks: T.listTasks(),
        history: await store.getHistory(),
        settings: await store.getSettings(),
        caps: { downloads: !!(chrome.downloads && chrome.downloads.download) }
      };
    }

    case 'analyze': {
      if (!fromExtPage || tabId == null) return {};
      return { an: await T.analyzeSource(tabId, String(m.sourceId || '')) };
    }

    case 'clear-history':
      if (fromExtPage) await T.clearFinished();
      return {};

    case 'settings':
      if (fromExtPage && m.patch && typeof m.patch === 'object') {
        const p = m.patch, out = {};
        if (typeof p.floating === 'boolean') out.floating = p.floating;
        if (typeof p.accel === 'boolean') out.accel = p.accel;
        for (const k of ['scheduler', 'rangeStrict', 'integrity']) if (typeof p[k] === 'boolean') out[k] = p[k];
        for (const [k, lo, hi] of [['maxTasks', 1, 12], ['maxConns', 2, 64], ['memBudgetMB', 16, 1024]]) if (Number.isInteger(p[k]) && p[k] >= lo && p[k] <= hi) out[k] = p[k];
        if (['auto', 'mp4', 'mkv', 'original'].includes(p.format)) out.format = p.format;
        if (Number.isInteger(p.connections) && p.connections >= 1 && p.connections <= 16) out.connections = p.connections;
        if (Object.keys(out).length) await store.setSettings(out);
      }
      return {};

    default:
      return { error: 'Yêu cầu không được hỗ trợ.' };
  }
}

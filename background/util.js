// Tiện ích dùng chung: kiểm tra URL, tên tệp, lỗi thân thiện, quy tắc Referer.

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class UserError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'UserError';
    this.userMessage = msg;
  }
}

export class HttpError extends Error {
  constructor(status, retryAfter = 0) {
    super('HTTP ' + status);
    this.name = 'HttpError';
    this.status = status;
    this.retryAfter = retryAfter; // ms, từ header Retry-After (nếu có)
  }
}

export function sleepAbortable(ms, signal) {
  return new Promise((res, rej) => {
    if (signal && signal.aborted) return rej(new DOMException('Aborted', 'AbortError'));
    const onAbort = () => { clearTimeout(t); rej(new DOMException('Aborted', 'AbortError')); };
    const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); res(); }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

// Chỉ cho phép http/https tới địa chỉ công cộng. Chặn localhost, mạng nội bộ, metadata, IPv6 nội bộ/nhúng IPv4,
// tên miền nội bộ, URL có tài khoản. Lưu ý: không kiểm tra được DNS (tên miền công cộng trỏ về IP nội bộ).
// Chuyển hướng được chặn thêm ở tầng mạng bằng quy tắc DNR (xem installGuard).
function publicV4(a, b, c) {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;       // CGNAT
  if (a === 169 && b === 254) return false;                  // link-local + metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 88 && c === 99) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}
function expandV6(h) {
  let parts;
  if (h.includes('::')) {
    const [l, r] = h.split('::');
    const L = l ? l.split(':') : [], R = r ? r.split(':') : [];
    const fill = 8 - L.length - R.length;
    if (fill < 0) return null;
    parts = [...L, ...Array(fill).fill('0'), ...R];
  } else parts = h.split(':');
  if (parts.length !== 8) return null;
  const g = parts.map((x) => parseInt(x, 16));
  return g.some((x) => !(x >= 0 && x <= 0xffff)) ? null : g;
}
function publicV6(h) {
  const g = expandV6(h);
  if (!g) return false;
  const v4 = (hi, lo) => publicV4(hi >> 8, hi & 255, lo >> 8);
  if (g.every((x) => x === 0)) return false;                                   // ::
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return false; // ::1, v4-mapped/compatible
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return v4(g[6], g[7]); // NAT64
  if (g[0] === 0x2002) return v4(g[1], g[2]);                                  // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return false;                             // Teredo
  if (g[0] === 0x2001 && g[1] === 0xdb8) return false;                         // tài liệu
  if ((g[0] & 0xfe00) === 0xfc00) return false;                                // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return false;  // link/site-local
  if ((g[0] & 0xff00) === 0xff00) return false;                                // multicast
  return true;
}
const BAD_SUFFIX = /(^|\.)(localhost|local|localdomain|internal|lan|home|intranet|corp|private|home\.arpa)$/;
export function isSafeUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!h) return false;
  if (h.includes(':')) return publicV6(h);
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (m) return publicV4(+m[1], +m[2], +m[3]);
  if (/^[0-9.x]+$/i.test(h)) return false;      // dạng số lạ mà URL() không chuẩn hóa
  if (!h.includes('.')) return false;           // tên một nhãn (máy chủ nội bộ)
  return !BAD_SUFFIX.test(h);
}

// Quy tắc mạng (DNR) chặn mọi request do chính tiện ích gửi tới địa chỉ nội bộ, kể cả khi bị chuyển hướng (redirect).
// Mỗi biểu thức RE2 của DNR bị giới hạn ~2KB bộ nhớ khi biên dịch nên chia thành nhiều quy tắc nhỏ (id 1..4).
const P = '^https?://([^/@]*@)?';
const E = '([:/?#]|$)';
export const GUARD_REGEXES = [
  P + '(127|10|0)\\.[0-9.]+' + E,
  P + '(169\\.254|192\\.168|172\\.(1[6-9]|2[0-9]|3[01])|192\\.0\\.[02]|198\\.1[89])\\.[0-9.]+' + E,
  P + '(100\\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])|2(2[4-9]|[3-5][0-9]))\\.[0-9.]+' + E,
  P + '([^/:?#]*\\.)?(localhost|local|internal|lan|intranet|localdomain)\\.?' + E,
  P + '\\[(::1?|::ffff:[0-9a-f:.]*|f[cd][0-9a-f:]*|fe[89ab][0-9a-f:]*|64:ff9b:[0-9a-f:]*|2002:[0-9a-f:]*)\\]' + E
];
export const GUARD_RULE_IDS = GUARD_REGEXES.map((_, i) => i + 1);
export async function installGuard() {
  const dnr = chrome.declarativeNetRequest;
  if (!dnr || !dnr.updateSessionRules) return false;
  try {
    await dnr.updateSessionRules({
      removeRuleIds: GUARD_RULE_IDS,
      addRules: GUARD_REGEXES.map((re, i) => ({
        id: i + 1, priority: 100, action: { type: 'block' },
        condition: { regexFilter: re, isUrlFilterCaseSensitive: false, tabIds: [-1], resourceTypes: ['xmlhttprequest', 'media', 'other'] }
      }))
    });
    return true;
  } catch { return false; }
}

export function safeName(s, fallback = 'video') {
  let n = String(s || '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\p{Cf}/gu, '') // ký tự định dạng (ZWJ trong emoji ghép, LRM, BOM, thẻ...): Chrome báo "Invalid filename"
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '') // surrogate lẻ
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) n = '_' + n;
  { const cp = Array.from(n); if (cp.length > 100) n = cp.slice(0, 100).join('').replace(/^[.\s]+|[.\s]+$/g, ''); } // cắt theo ký tự, không cắt đôi cặp surrogate
  return n || fallback;
}

export function friendlyError(e) {
  if (!e) return 'Lỗi không xác định.';
  if (e.name === 'AbortError') return 'Đã hủy.';
  if (e instanceof HttpError) {
    const s = e.status;
    if (s === 401 || s === 403) return `Bị từ chối (HTTP ${s}). Liên kết có thể đã hết hạn hoặc cần đăng nhập.`;
    if (s === 404 || s === 410) return `Nguồn không còn tồn tại (HTTP ${s}).`;
    if (s === 429) return 'Máy chủ giới hạn số lần tải (HTTP 429). Hãy thử lại sau.';
    return `Máy chủ trả lỗi HTTP ${s}.`;
  }
  if (e.userMessage) return e.userMessage;
  if (e.name === 'QuotaExceededError' || /quota|no space|disk full/i.test(e.message || '')) return 'Hết dung lượng lưu trữ.';
  if (e.name === 'TypeError' && /fetch|network/i.test(e.message || '')) return 'Mất kết nối mạng hoặc máy chủ chặn truy cập.';
  return e.message || String(e);
}

// Một số máy chủ kiểm tra Referer/Origin. Trình duyệt gửi Referer theo chính sách mặc định (strict-origin-when-cross-origin):
// cùng origin với trang phát thì gửi URL đầy đủ (bỏ #fragment), khác origin chỉ gửi origin + '/'. Tiện ích làm y như vậy,
// dựa trên URL của khung (frame) phát video (iframe nhúng có thể khác trang chính).
// originMode: 'set' (như XHR/fetch của trình phát HLS/DASH), 'remove' (như thẻ <video src>), false (không đổi).
export function refererValue(pageUrl, target) {
  try {
    const p = new URL(pageUrl), t = new URL(target);
    if (p.origin === t.origin) { p.hash = ''; p.username = ''; p.password = ''; return p.href; }
    return p.origin + '/';
  } catch { return ''; }
}
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let ruleSeq = 1000;
export async function applyReferer(hosts, pageUrl, originMode) {
  const dnr = chrome.declarativeNetRequest;
  const noop = () => {};
  if (!dnr || !dnr.updateSessionRules || !pageUrl || !hosts.length) return noop;
  let page;
  try { page = new URL(pageUrl); } catch { return noop; }
  if (page.protocol !== 'http:' && page.protocol !== 'https:') return noop;
  if (originMode === true) originMode = 'set';
  const types = ['xmlhttprequest', 'media', 'other'];
  // Trình duyệt chỉ gửi Origin cho request khác origin với trang (hoặc không phải GET): cùng origin -> bỏ Origin
  // (fetch của service worker mặc định gửi Origin = chrome-extension://…), khác origin -> Origin của trang.
  const mk = (cond, value, prio, sameOrigin) => {
    const headers = [{ header: 'referer', operation: 'set', value }];
    if (originMode === 'set' && !sameOrigin) headers.push({ header: 'origin', operation: 'set', value: page.origin });
    else if (originMode) headers.push({ header: 'origin', operation: 'remove' });
    return { id: ruleSeq++, priority: prio, condition: { ...cond, tabIds: [-1], resourceTypes: types }, action: { type: 'modifyHeaders', requestHeaders: headers } };
  };
  const rules = [mk({ requestDomains: [...new Set(hosts)].slice(0, 30) }, page.origin + '/', 1, false)];
  // cùng origin với khung phát: Referer đầy đủ, không Origin (ưu tiên cao hơn)
  rules.push(mk({ regexFilter: '^' + reEsc(page.origin) + '/', isUrlFilterCaseSensitive: false }, refererValue(pageUrl, page.origin + '/'), 2, true));
  try { await dnr.updateSessionRules({ addRules: rules }); } catch { return noop; }
  const ids = rules.map((r) => r.id);
  return () => { dnr.updateSessionRules({ removeRuleIds: ids }).catch(noop); };
}

export const baseName = (u) => {
  try { return decodeURIComponent(new URL(u).pathname.split('/').filter(Boolean).pop() || ''); } catch { return ''; }
};
export const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };

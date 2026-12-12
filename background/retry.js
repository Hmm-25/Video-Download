// Thử lại có kiểm soát: backoff mũ + full jitter, tôn trọng Retry-After, phân loại lỗi, ngân sách theo tác vụ,
// ngắt mạch nhẹ theo máy chủ (nhiều lỗi liên tiếp -> mọi kết nối cùng chờ rồi thử lại, tránh "bão" yêu cầu).

import { sleepAbortable } from './util.js';

export const RETRY = { base: 500, cap: 30000, maxRetryAfter: 120000, breakerFails: 5, breakerPause: 3000 };

// delay ngẫu nhiên đều trong [0, min(cap, base * 2^attempt)] ("full jitter").
export function backoffDelay(attempt, o = {}) {
  const base = o.base ?? RETRY.base, cap = o.cap ?? RETRY.cap, rand = o.rand || Math.random;
  return Math.floor(rand() * Math.min(cap, base * 2 ** attempt));
}

// Retry-After: số giây hoặc ngày HTTP. Trả về mili giây (0 nếu không có/không hợp lệ), chặn trên.
export function parseRetryAfter(v, now = Date.now()) {
  if (v == null || v === '') return 0;
  const s = String(v).trim();
  let ms = 0;
  if (/^\d+$/.test(s)) ms = +s * 1000;
  else { const t = Date.parse(s); if (!isNaN(t)) ms = t - now; }
  return Math.max(0, Math.min(RETRY.maxRetryAfter, ms));
}

// Phân loại: { retry, max (tổng số lần thử tối đa nếu khác mặc định), kind }
export function classify(e) {
  if (!e) return { retry: false, kind: 'unknown' };
  if (e.name === 'AbortError') return { retry: false, kind: 'abort' };
  if (e.name === 'UserError') return { retry: false, kind: 'permanent' };
  if (e.name === 'QuotaExceededError' || /quota|no space|disk full/i.test(e.message || '')) return { retry: false, kind: 'space' };
  if (e.name === 'HttpError') {
    const s = e.status;
    if (s === 401 || s === 403) return { retry: true, max: 2, kind: 'auth' };
    if (s === 429) return { retry: true, kind: 'rate' };
    if (s === 408 || s === 425 || s >= 500) return { retry: true, kind: s === 503 ? 'rate' : 'transient' };
    return { retry: false, kind: 'permanent' }; // 404, 410, 416, các 4xx khác
  }
  return { retry: true, kind: 'transient' }; // NetError, TypeError (fetch lỗi), đứt kết nối...
}

export class RetryBudget {
  constructor(max = 60) { this.max = max; this.used = 0; }
  spend() {
    if (++this.used > this.max) {
      const e = new Error('Quá nhiều lần thử lại (' + this.max + ') — máy chủ hoặc mạng không ổn định.');
      e.name = 'NetError'; e.userMessage = e.message; e.noRetry = true;
      throw e;
    }
  }
}

const hosts = new Map(); // key -> { fails, until }
export const breaker = {
  fail(key) { const h = hosts.get(key) || { fails: 0, until: 0 }; h.fails++; if (h.fails >= RETRY.breakerFails) { h.until = Date.now() + RETRY.breakerPause; h.fails = 0; } hosts.set(key, h); },
  ok(key) { const h = hosts.get(key); if (h) h.fails = 0; },
  wait(key) { const h = hosts.get(key); return h ? Math.max(0, h.until - Date.now()) : 0; },
  reset() { hosts.clear(); }
};

// fn: () => Promise. opts: { key (máy chủ), budget (RetryBudget), onRate(e), onRetry(info), rand }
export async function withRetry(fn, signal, tries = 5, opts = {}) {
  for (let t = 0; ; t++) {
    try {
      const r = await fn();
      if (opts.key) breaker.ok(opts.key);
      return r;
    } catch (e) {
      const c = classify(e);
      if (e.noRetry || !c.retry || t >= (c.max || tries) - 1) throw e;
      if (opts.key && c.kind !== 'auth') breaker.fail(opts.key);
      if (c.kind === 'rate' && opts.onRate) { try { opts.onRate(e); } catch { /* bỏ qua */ } }
      if (opts.budget) opts.budget.spend();
      let delay = c.kind === 'auth' ? 300 + backoffDelay(0, { base: 300, rand: opts.rand }) : backoffDelay(t, { rand: opts.rand });
      if (e.retryAfter) delay = Math.max(delay, e.retryAfter);
      if (opts.key) delay = Math.max(delay, breaker.wait(opts.key));
      if (opts.onRetry) { try { opts.onRetry({ attempt: t + 1, delay, kind: c.kind, error: e }); } catch { /* bỏ qua */ } }
      await sleepAbortable(delay, signal);
    }
  }
}

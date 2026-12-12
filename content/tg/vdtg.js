// Video Download cho Telegram Web (web / webk / webz). Chạy ở MAIN world (đọc DOM Telegram), tải qua bộ tải chung của tiện ích
// (bridge.js → service worker). Hai việc chính:
//  1) lấy đúng nguồn từng media: mở trình xem (ẩn), chờ nguồn ổn định, đối chiếu thời lượng/tỉ lệ khung hình với tin nhắn;
//  2) xếp hàng, chống trùng, giao cho bộ tải chung (song song, kiểm tra toàn vẹn, lưu).
(() => {
  'use strict';
  if (window.__vdtg) return;
  window.__vdtg = true;

  // ---- Selector DOM (Telegram Web K và A) ----
  const S = {
    msg: '.bubble[data-mid], .Message[data-message-id], .Message[id^="message"]',
    skip: '.sticker, .emoji-big, .service, .is-sticker, .Message.sticker, .Message.service',
    box: '.album-item, .media-inner, .attachment',
    excl: '.avatar, .Avatar, .sticker, .media-sticker, .Sticker, .AnimatedSticker, .AnimatedEmoji, .CustomEmoji, .emoji, .custom-emoji, .reactions, .Reactions, .Reaction, .reply, .reply-media, .EmbeddedMessage, .web, .webpage, .WebPage, .media-viewer-topbar, .MediaViewerHeader, .bubble-name-forwarded',
    videoHint: 'video, .video-time, .message-media-duration, .video-play, .VideoPlayer, .media-duration, .play-button',
    viewer: '.media-viewer-whole, #MediaViewer, .MediaViewer',
    vclose: '.media-viewer-topbar .tgico-close, .media-viewer-topbar .btn-icon:first-child, .MediaViewer [aria-label="Close"], .MediaViewer button[title="Close"], .MediaViewer .close-button',
    title: '.chat.active .chat-info .peer-title, .chat-info .peer-title, #MiddleColumn .MiddleHeader .title, .MiddleHeader h3, #MiddleColumn .ChatInfo .title, .ChatInfo .fullName',
    scroller: '.chat.active .bubbles .scrollable-y, .bubbles .scrollable-y, .MessageList',
    dur: '.video-time, .message-media-duration, .media-duration, .video-duration'
  };
  const T = { open: 1500, srcWait: 15000, stable: 350, stableMax: 2500, photoStable: 350, photoMax: 6000, scrollWait: 1200, emptyRounds: 4, minPx: 60 };
  const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv' };

  // ---- Tiện ích nhỏ ----
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, ms, step) {
    const end = Date.now() + ms;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() >= end) return null;
      await sleep(step || 60);
    }
  }
  const clean = (s) => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'telegram';
  const fmtB = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const fail = (msg, retriable) => Object.assign(new Error(msg), { retriable: !!retriable });
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  // ---- Tùy chọn (lưu cục bộ, chỉ là tiện lợi) ----
  const KEY = 'vd_tg_prefs';
  const P = Object.assign({ auto: true, original: true, buttons: true, silent: true, byChat: true, min: true, x: null, y: null }, (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } })());
  const savePrefs = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch { /* ignore */ } };

  // ---- Cầu nối tới service worker ----
  const pending = new Map();
  let rid = 0;
  function call(action, payload, ms) {
    return new Promise((resolve) => {
      const id = ++rid;
      const timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, error: 'Tiện ích không phản hồi. Hãy tải lại trang Telegram.' }); }, ms || 20000);
      pending.set(id, (r) => { clearTimeout(timer); resolve(r || { ok: false, error: 'Không có phản hồi' }); });
      window.postMessage({ vdtg: 'request', id, action, payload }, location.origin);
    });
  }
  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (ev.source !== window || !d) return;
    if (d.vdtg === 'response') { const f = pending.get(d.id); if (f) { pending.delete(d.id); f(d.result); } } else if (d.vdtg === 'tasks') onTasks(d.tasks); else if (d.vdtg === 'lang') VDI18N.setLang(d.lang);
  });

  // ---- Trạng thái ----
  const st = { q: [], nid: 1, scanning: false, stopped: false, running: false, lastUrl: '', seen: new Map(), msg: 'Sẵn sàng' };

  // ---- Đọc DOM ----
  const chatName = () => { const n = document.querySelector(S.title); return clean(n ? n.textContent : 'telegram'); };
  const chatKey = () => (location.hash || '') + '|' + chatName();
  const scroller = () => { const l = $$(S.scroller); return l.find((n) => n.scrollHeight > n.clientHeight) || l[0] || null; };
  const shown = (n) => { const r = n.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const c = getComputedStyle(n); return c.display !== 'none' && c.visibility !== 'hidden'; };
  const area = (n) => { const r = n.getBoundingClientRect(); const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0), h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0); return w > 0 && h > 0 ? w * h : 0; };
  const viewerRoot = () => $$(S.viewer).find(shown) || null;

  // Media đang hiển thị trong trình xem (chọn phần tử chiếm nhiều diện tích màn hình nhất: bản A giữ cả slide kề bên).
  function viewerMedia(want) {
    const root = viewerRoot();
    if (!root) return null;
    const best = (tag) => $$(tag, root).filter((n) => !n.closest(S.excl) && area(n) > 400).sort((a, b) => area(b) - area(a))[0];
    if (want !== 'photo') {
      const v = best('video');
      if (v) return { type: 'video', el: v, url: v.currentSrc || v.src || '' };
      if (want === 'video') return null;
    }
    const i = best('img');
    return i ? { type: 'photo', el: i, url: i.currentSrc || i.src || '' } : null;
  }

  function pickMedia(box) {
    const l = $$('img, video', box).filter((n) => { if (n.closest(S.excl)) return false; const r = n.getBoundingClientRect(); return r.width >= T.minPx && r.height >= T.minPx; });
    return l.find((n) => n.tagName === 'VIDEO') || l[0] || null;
  }

  // Danh sách media trong các tin nhắn đang nạp. key = id tin nhắn + vị trí trong album.
  function scanItems() {
    const out = [];
    for (const msg of $$(S.msg)) {
      if (msg.closest(S.viewer) || msg.matches(S.skip)) continue;
      const mid = msg.dataset.mid || msg.dataset.messageId || (msg.id || '').replace(/^message-?/, '');
      let boxes = $$(S.box, msg);
      boxes = boxes.filter((b) => !boxes.some((o) => o !== b && b.contains(o)));
      if (!boxes.length) boxes = [msg];
      const media = boxes.map((b) => [b, pickMedia(b)]).filter((x) => x[1]);
      media.forEach(([box, m], i) => {
        const isVideo = m.tagName === 'VIDEO' || !!box.querySelector(S.videoHint);
        out.push({ key: (mid || msg.id || 'x') + ':' + (box.dataset.mid || i), mid, idx: i, count: media.length, msg, box, media: m, type: isVideo ? 'video' : 'photo' });
      });
    }
    return out;
  }
  const findItem = (key) => scanItems().find((i) => i.key === key) || null;

  function labelSecs(box) {
    let m = /(\d+):(\d{2})(?::(\d{2}))?/.exec((box.querySelector(S.dur) || {}).textContent || '');
    if (!m) {
      const x = $$('span, div', box).find((n) => !n.children.length && /^\d{1,2}:\d{2}(:\d{2})?$/.test((n.textContent || '').trim()));
      m = x && /(\d+):(\d{2})(?::(\d{2}))?/.exec(x.textContent);
    }
    return m ? (m[3] != null ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2]) : null;
  }

  // ---- Mở / đóng trình xem ----
  // Telegram Web K trên điện thoại chỉ nghe sự kiện chạm, không nghe click: thử click → chạm → chuột, trên media rồi trên khối chứa.
  const centerOf = (n) => { const r = n.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; };
  function touch(n, type, p) {
    if (typeof Touch === 'undefined' || typeof TouchEvent === 'undefined') return false;
    try {
      const t = new Touch({ identifier: 7, target: n, clientX: p.x, clientY: p.y, pageX: p.x + scrollX, pageY: p.y + scrollY, screenX: p.x, screenY: p.y, radiusX: 2, radiusY: 2, force: 1 });
      const end = type === 'touchend';
      n.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, composed: true, view: window, touches: end ? [] : [t], targetTouches: end ? [] : [t], changedTouches: [t] }));
      return true;
    } catch { return false; }
  }
  function mouse(n, p) {
    const b = { bubbles: true, cancelable: true, composed: true, view: window, clientX: p.x, clientY: p.y, button: 0 };
    const ptr = typeof PointerEvent !== 'undefined';
    if (ptr) n.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 1 }, b)));
    n.dispatchEvent(new MouseEvent('mousedown', Object.assign({ buttons: 1 }, b)));
    if (ptr) n.dispatchEvent(new PointerEvent('pointerup', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 0 }, b)));
    n.dispatchEvent(new MouseEvent('mouseup', Object.assign({ buttons: 0 }, b)));
    n.dispatchEvent(new MouseEvent('click', Object.assign({ buttons: 0 }, b)));
  }
  async function openViewer(it) {
    for (const target of [it.media, it.box]) {
      for (const mode of ['click', 'touch', 'mouse']) {
        if (!target || !target.isConnected) continue;
        const p = centerOf(target);
        if (mode === 'click') target.click();
        else if (mode === 'touch') { if (!touch(target, 'touchstart', p)) continue; await sleep(40); touch(target, 'touchend', p); } else mouse(target, p);
        if (await waitFor(viewerRoot, T.open)) return true;
      }
    }
    return false;
  }
  async function closeViewer() {
    if (!viewerRoot()) return;
    const k = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true };
    const t = document.activeElement || document.body;
    t.dispatchEvent(new KeyboardEvent('keydown', k)); t.dispatchEvent(new KeyboardEvent('keyup', k));
    if (await waitFor(() => !viewerRoot(), 1200)) return;
    const b = document.querySelector(S.vclose);
    if (b) b.click();
    await waitFor(() => !viewerRoot(), 3000);
  }
  const silent = (on) => document.documentElement.classList.toggle('vdtg-silent', !!on);

  // Chờ nguồn video ổn định (trình xem đang chuyển cảnh có thể còn video cũ/lân cận).
  async function settleVideo() {
    let cur = await waitFor(() => { const v = viewerMedia('video'); return v && v.url ? v : null; }, T.srcWait);
    if (!cur) return null;
    let since = Date.now();
    const end = Date.now() + T.stableMax;
    while (Date.now() < end) {
      await sleep(60);
      const c = viewerMedia('video');
      if (!c || !c.url) continue;
      if (c.url !== cur.url || c.el !== cur.el) { cur = c; since = Date.now(); } else if (Date.now() - since >= T.stable) break;
    }
    try { cur.el.muted = true; cur.el.pause(); } catch { /* ignore */ }
    return cur;
  }
  // Ảnh: chờ bản gốc nạp xong (nguồn và chiều rộng giữ nguyên một lúc).
  async function settlePhoto() {
    const end = Date.now() + T.photoMax;
    let url = '', w = 0, since = Date.now(), best = null;
    while (Date.now() < end) {
      const m = viewerMedia('photo');
      if (m && m.url) {
        const nw = m.el.naturalWidth || 0;
        if (m.url !== url || nw !== w) { url = m.url; w = nw; since = Date.now(); } else if (m.el.complete !== false && nw > 0 && Date.now() - since >= T.photoStable) return m;
        best = m;
      }
      await sleep(60);
    }
    return best;
  }

  // ---- Lấy nguồn của một mục (kèm các phép kiểm tra chống tải nhầm) ----
  async function grab(e) {
    if (e.chat !== chatKey()) throw fail('Đã đổi cuộc trò chuyện, bỏ qua để tránh tải nhầm.');
    const it = findItem(e.key);
    if (!it) throw fail('Media đã bị gỡ khỏi trang. Hãy cuộn tới tin nhắn rồi thử lại.', true);
    let url = '', dur = 0, vm = null;
    if (it.type === 'video' && it.media.tagName === 'VIDEO') url = it.media.currentSrc || it.media.src || ''; // GIF/video tròn phát ngay trong tin nhắn
    else if (it.type === 'photo' && !P.original) url = it.media.currentSrc || it.media.src || '';
    if (!url) {
      it.media.scrollIntoView({ block: 'center', inline: 'nearest' });
      await sleep(80);
      silent(P.silent);
      if (!(await openViewer(it))) throw fail('Không mở được trình xem media', true);
      vm = it.type === 'video' ? await settleVideo() : await settlePhoto();
      if (!vm || !vm.url) throw fail('Không lấy được nguồn media', true);
      url = vm.url;
      if (url === st.lastUrl) { // trình xem chưa đổi sang media mới
        const nx = await waitFor(() => { const m = viewerMedia(it.type); return m && m.url && m.url !== st.lastUrl ? m : null; }, 2500);
        if (!nx) throw fail('Trình xem vẫn hiện media trước đó, bỏ qua để tránh tải nhầm.', true);
        vm = nx; url = nx.url;
      }
      if (vm.type === 'video') {
        await waitFor(() => isFinite(vm.el.duration) && vm.el.duration > 0, 3000);
        dur = isFinite(vm.el.duration) ? vm.el.duration : 0;
        const want = labelSecs(it.box);
        if (want != null && dur > 0 && Math.abs(want - dur) > Math.max(2, want * 0.1)) throw fail('Thời lượng không khớp (tin nhắn ' + Math.round(want) + 's, trình xem ' + Math.round(dur) + 's), bỏ qua để tránh tải nhầm.', true);
        const r = it.box.getBoundingClientRect(), w = vm.el.videoWidth, h = vm.el.videoHeight;
        // Telegram cắt/co khung hiển thị trong tin nhắn nên không so sát từng %: chỉ chặn khi lệch hướng/tỉ lệ rất xa (gấp 1,8 lần trở lên), đủ để phát hiện video khác hẳn.
        if (it.count === 1 && w > 0 && h > 0 && r.width > 30 && r.height > 30) { const q = r.width / r.height / (w / h); if (Math.max(q, 1 / q) > 1.8) throw fail('Tỉ lệ khung hình không khớp với tin nhắn, bỏ qua để tránh tải nhầm.', true); }
      }
    }
    if (!url) throw fail('Không lấy được nguồn media', true);
    if (!/^(blob|data):/.test(url)) {
      const prev = st.seen.get(url);
      if (prev && prev !== e.dup) throw Object.assign(fail('Trùng với media đã tải: ' + e.label), { dup: true });
      st.seen.set(url, e.dup);
    }
    return { url, dur, ext: it.type === 'photo' ? 'jpg' : 'mp4' };
  }

  // Giao nguồn cho bộ tải chung. blob:/khác gốc được đọc ngay trong trang (Telegram có thể thu hồi blob khi đóng trình xem).
  async function hand(e, src) {
    let url = src.url, ext = src.ext;
    if (src.blob) { ext = EXT[src.blob.type] || ext; e.own = URL.createObjectURL(src.blob); url = e.own; } else if (/^(blob|data):/.test(url) || new URL(url, location.href).origin !== location.origin) {
      let r;
      try { r = await fetch(url, { credentials: 'omit' }); } catch { throw fail('Không đọc được dữ liệu media (luồng phát trực tuyến).', true); }
      if (!r.ok) throw fail('Máy chủ trả về mã lỗi ' + r.status, true);
      const blob = await r.blob();
      ext = EXT[blob.type] || ext;
      e.own = URL.createObjectURL(blob);
      url = e.own;
    }
    const dir = ['Video Download'].concat(P.byChat && e.chatName ? [e.chatName] : []).join('/');
    const res = await call('start', { url, name: e.label, dir, ext, pageDur: src.dur || 0, key: e.dup }, 25000);
    if (!res.ok || !res.taskId) { free(e); throw fail(res.error || 'Không giao được cho bộ tải.', true); }
    e.taskId = res.taskId; e.miss = 0;
  }
  const trace = (e, m) => { (e.trace || (e.trace = [])).push(new Date().toTimeString().slice(0, 8) + ' ' + String(m).slice(0, 400)); if (e.trace.length > 12) e.trace.shift(); };
  // Sao chép báo cáo lỗi: phần phía tiện ích (lấy từ service worker) + phần phía trang Telegram. Không gồm tên chat hay mã tin nhắn.
  async function copyReport(e, btn) {
    let text = '';
    if (e.taskId) { const r = await call('report', { id: e.taskId }, 8000); if (r && r.ok) text = r.text; }
    if (!text) text = '=== Video Download — báo cáo lỗi ===\nPhiên bản: ' + (st.ver || '?') + '\nTrình duyệt: ' + navigator.userAgent + '\n(không lấy được chi tiết phía tiện ích: tác vụ chưa được tạo hoặc đã bị xóa)';
    const keep = {}; for (const k of ['st', 'info', 'tries', 'rd', 'count', 'pct', 'loaded', 'total']) if (e[k] != null) keep[k] = e[k];
    text += '\n\n[Phía trang Telegram]\ngiao diện: ' + location.origin + location.pathname + ' · màn hình ' + innerWidth + 'x' + innerHeight + '\nmục: ' + JSON.stringify(keep) + '\ntùy chọn: ' + JSON.stringify({ auto: P.auto, original: P.original, silent: P.silent, byChat: P.byChat, buttons: P.buttons }) + '\nhàng đợi: ' + st.q.length + ' mục' + (e.trace && e.trace.length ? '\n' + e.trace.join('\n') : '');
    const ok = () => { btn.textContent = 'Đã sao chép ✓'; };
    const old = () => { try { const a = document.createElement('textarea'); a.value = text; a.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove(); ok(); } catch { btn.textContent = 'Không sao chép được'; } };
    try { navigator.clipboard.writeText(text).then(ok, old); } catch { old(); }
  }
  const free = (e) => { if (e.own) { URL.revokeObjectURL(e.own); e.own = null; } };

  // ---- Hàng đợi ----
  const waiting = (e) => e.st === 'wait' || e.st === 'open' || e.st === 'dl';
  const isDup = (dup) => st.q.some((e) => e.dup === dup && e.st !== 'err' && e.st !== 'stop');
  function add(items) {
    const chat = chatKey(), name = chatName();
    let n = 0, d = 0;
    for (const it of items) {
      const dup = chat + '|' + it.key;
      if (isDup(dup)) { d++; continue; }
      st.q.push({ id: st.nid++, key: it.key, dup, chat, chatName: name, type: it.type, label: name + '_' + (it.mid || 'msg') + (it.idx > 0 && !it.box.dataset.mid ? '_' + (it.idx + 1) : ''), st: 'wait', pct: 0, info: 'Chờ', tries: 0 });
      n++;
    }
    status(n ? 'Đã thêm ' + n + ' mục vào hàng đợi' + (d ? ' (bỏ qua ' + d + ' mục trùng)' : '') : d ? 'Bỏ qua ' + d + ' mục đã có trong hàng đợi' : 'Không thấy media mới');
    render();
    loop();
  }

  async function work(e) {
    e.st = 'open'; e.info = 'Đang lấy nguồn'; render();
    try {
      const src = e.src || (await grab(e));
      await hand(e, src);
      st.lastUrl = src.url;
      e.st = 'dl';
      // Giữ trình xem mở tới khi có dữ liệu đầu tiên (Telegram có thể hủy luồng của trình xem khi đóng quá sớm)
      await waitFor(() => e.loaded > 0 || e.st !== 'dl' || st.stopped, 10000, 120); e.info = 'Đang tải'; e.pct = 0;
    } catch (err) {
      trace(e, (err && err.name) + ': ' + (err && err.message) + (err && err.retriable ? ' [có thể thử lại]' : '') + (err && err.stack ? ' | ' + String(err.stack).split('\n').slice(1, 3).join(' < ').slice(0, 220) : ''));
      if (st.stopped || e.st === 'stop') { e.st = 'stop'; e.info = 'Đã hủy'; } else if (err.dup) { e.st = 'stop'; e.info = err.message; } else if (err.retriable && e.tries < 1) { e.tries++; e.st = 'wait'; e.info = 'Thử lại…'; st.q.push(st.q.splice(st.q.indexOf(e), 1)[0]); } else { e.st = 'err'; e.info = err.message || 'Lỗi'; }
    }
    await closeViewer();
    render();
    await sleep(60);
  }

  async function scanMore() {
    const known = new Set(st.q.filter((e) => e.chat === chatKey()).map((e) => e.key));
    for (let r = 0; r <= T.emptyRounds && st.scanning && !st.stopped; r++) {
      const fresh = scanItems().filter((i) => !known.has(i.key));
      if (fresh.length) { add(fresh); return true; }
      if (!P.auto) return false;
      status('Đang cuộn lên để nạp tin nhắn cũ…');
      const sc = scroller();
      if (!sc) return false;
      sc.scrollTop = 0;
      sc.dispatchEvent(new Event('scroll', { bubbles: true }));
      await sleep(T.scrollWait);
    }
    return false;
  }

  async function loop() {
    if (st.running) return;
    st.running = true; st.stopped = false;
    try {
      if (!st.consent) { // lần đầu: hỏi ngôn ngữ + điều khoản (hộp thoại do cầu nối hiện)
        const c = await call('consent', {}, 600000);
        if (!c || !c.accepted) { for (const x of st.q) if (x.st === 'wait') { x.st = 'stop'; x.info = VDI18N.tr('Cần đồng ý điều khoản sử dụng để tải.'); } st.scanning = false; status('Cần đồng ý điều khoản sử dụng để tải.'); return; }
        st.consent = true;
      }
      for (;;) {
        if (st.stopped) break;
        const e = st.q.find((x) => x.st === 'wait');
        if (e) { await work(e); continue; }
        if (st.scanning) { if (await scanMore()) continue; st.scanning = false; status('Đã quét hết các tin nhắn đang có'); }
        break;
      }
    } finally { st.running = false; silent(false); render(); }
  }

  function onTasks(tasks) {
    const by = new Map(tasks.map((t) => [t.id, t]));
    let changed = false;
    for (const e of st.q) {
      if (e.st !== 'dl' || !e.taskId) continue;
      const t = by.get(e.taskId);
      if (!t) { if (++e.miss >= 3) { e.st = 'err'; e.info = 'Mất theo dõi tác vụ tải'; free(e); changed = true; } continue; }
      e.miss = 0; e.loaded = t.loaded || 0;
      if (t.status === 'done') { e.st = 'done'; e.pct = 100; e.info = 'Xong' + (t.total ? ' (' + fmtB(t.total) + ')' : ''); free(e); changed = true; } else if (t.status === 'error') {
        free(e);
        if (!e.rd) { e.rd = true; e.st = 'wait'; e.info = 'Tải lỗi, thử lại…'; e.taskId = null; st.lastUrl = ''; loop(); } else { e.st = 'err'; e.info = t.msg || 'Lỗi'; trace(e, 'Tác vụ báo lỗi: ' + (t.msg || '')); }
        changed = true;
      } else if (t.status === 'canceled') { e.st = 'stop'; e.info = 'Đã hủy'; free(e); changed = true; } else { e.pct = t.pct || 0; e.speed = t.speed || 0; e.loaded = t.loaded || 0; e.total = t.total || 0; e.info = t.msg || 'Đang tải'; changed = true; }
    }
    if (changed) render();
  }

  // Tải media đang mở trong trình xem
  async function addViewer() {
    const f = viewerMedia(null);
    if (!f) return status('Hãy mở ảnh hoặc video trong trình xem trước');
    const m = f.type === 'video' ? await settleVideo() : await settlePhoto();
    if (!m || !m.url) return status('Không lấy được nguồn media');
    const dup = 'viewer|' + m.url;
    if (isDup(dup)) return status('Media này đã có trong hàng đợi');
    const src = { url: m.url, dur: f.type === 'video' && isFinite(m.el.duration) ? m.el.duration : 0, ext: f.type === 'photo' ? 'jpg' : 'mp4' };
    if (/^(blob|data):/.test(m.url)) { // Telegram có thể thu hồi blob khi đóng trình xem: đọc ngay
      try { src.blob = await (await fetch(m.url)).blob(); } catch { return status('Không đọc được dữ liệu media (luồng phát trực tuyến).'); }
    }
    const name = chatName();
    st.q.push({ id: st.nid++, key: dup, dup, chat: chatKey(), chatName: name, type: f.type, label: name + '_' + Date.now(), st: 'wait', pct: 0, info: 'Chờ', tries: 0, src });
    render();
    loop();
  }

  function scanAll() {
    if (!scroller()) return status('Hãy mở một cuộc trò chuyện trước');
    st.scanning = true; st.stopped = false;
    status('Đang quét media trong khung chat…');
    closeViewer().then(() => { add(scanItems()); loop(); });
  }

  function stopAll() {
    st.scanning = false; st.stopped = true;
    for (const e of st.q) if (e.st === 'wait' || e.st === 'open' || e.st === 'dl') { e.st = 'stop'; e.info = 'Đã hủy'; free(e); }
    call('stop', {}, 5000);
    status('Đã dừng theo yêu cầu');
    render();
  }

  // ---- Giao diện ----
  let root, body, statusEl, listEl, sumEl, badge, tog;
  const status = (t) => { st.msg = t; if (statusEl) statusEl.textContent = t; };

  function render() {
    if (!root) return;
    const c = { done: 0, err: 0, wait: 0 };
    for (const e of st.q) { if (e.st === 'done') c.done++; else if (e.st === 'err') c.err++; else if (waiting(e)) c.wait++; }
    badge.textContent = c.wait || st.q.length || '';
    badge.style.display = c.wait || st.q.length ? '' : 'none';
    sumEl.textContent = 'Đã tải: ' + c.done + ' | Lỗi: ' + c.err + ' | Đang chờ: ' + c.wait;
    stopBtn.disabled = !c.wait && !st.scanning;
    listEl.textContent = '';
    for (const e of st.q.slice(-80).reverse()) {
      const row = el('div', 'vdtg-qi');
      row.appendChild(el('div', 'vdtg-qn', e.label));
      row.appendChild(el('div', 'vdtg-qs' + (e.st === 'err' ? ' vdtg-err' : e.st === 'done' ? ' vdtg-ok' : ''), e.st === 'dl' && e.loaded ? Math.round(e.pct || 0) + '% · ' + fmtB(e.speed || 0) + '/s · ' + fmtB(e.loaded) + (e.total ? ' / ' + fmtB(e.total) : '') : e.info));
      if (e.st === 'dl') { const b = el('div', 'vdtg-bar'); const i = el('i'); i.style.width = Math.min(100, e.pct || 0) + '%'; b.appendChild(i); row.appendChild(b); }
      if (e.st === 'err') { const cb = el('button', 'vdtg-cp', 'Sao chép lỗi'); cb.addEventListener('click', () => copyReport(e, cb)); row.appendChild(cb); }
      listEl.appendChild(row);
    }
    syncButtons();
  }

  const keepH = (r) => (root.classList.contains('vdtg-min') ? Math.min(r.height, 60) : r.height); // thu gọn: chừa phần đầu; mở rộng: giữ cả bảng trong màn hình
  function clamp() {
    if (!root) return;
    const r = root.getBoundingClientRect();
    const x = Math.min(Math.max(0, r.left), Math.max(0, innerWidth - r.width)), y = Math.min(Math.max(0, r.top), Math.max(0, innerHeight - keepH(r)));
    root.style.left = x + 'px'; root.style.top = y + 'px';
    return { x, y };
  }
  function place() {
    root.style.left = (P.x != null ? P.x : Math.max(8, innerWidth - root.offsetWidth - 8)) + 'px';
    root.style.top = (P.y != null ? P.y : 96) + 'px';
    clamp();
  }

  // Kéo thả bằng thanh tiêu đề (chuột và cảm ứng); chạm nhẹ không kéo = thu gọn/mở rộng.
  function dragSetup(head) {
    let sx = 0, sy = 0, ox = 0, oy = 0, moved = false, id = null;
    head.addEventListener('pointerdown', (ev) => {
      if (ev.button > 0) return;
      id = ev.pointerId; moved = false; sx = ev.clientX; sy = ev.clientY;
      const r = root.getBoundingClientRect(); ox = r.left; oy = r.top;
      try { head.setPointerCapture(id); } catch { /* ignore */ }
    });
    head.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== id) return;
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true; head.classList.add('vdtg-drag');
      const r = root.getBoundingClientRect();
      root.style.left = Math.min(Math.max(0, ox + dx), Math.max(0, innerWidth - r.width)) + 'px';
      root.style.top = Math.min(Math.max(0, oy + dy), Math.max(0, innerHeight - keepH(r))) + 'px';
      ev.preventDefault();
    });
    const end = (ev) => {
      if (ev.pointerId !== id) return;
      id = null; head.classList.remove('vdtg-drag');
      if (moved) { const p = clamp(); P.x = p.x; P.y = p.y; savePrefs(); } else if (ev.type === 'pointerup') setMin(!P.min);
    };
    head.addEventListener('pointerup', end);
    head.addEventListener('pointercancel', end);
  }
  function setMin(v) {
    P.min = v; savePrefs();
    root.classList.toggle('vdtg-min', v);
    tog.textContent = v ? '+' : '–';
    clamp();
  }

  let stopBtn;
  function buildPanel() {
    root = el('div'); root.id = 'vdtg-root';
    const head = el('div', 'vdtg-head');
    head.appendChild(el('span', 'vdtg-grip', '⋮⋮'));
    head.appendChild(el('span', 'vdtg-title', 'Video Download'));
    badge = el('span', 'vdtg-badge'); head.appendChild(badge);
    tog = el('span', 'vdtg-tog'); head.appendChild(tog);
    root.appendChild(head);
    body = el('div', 'vdtg-body');
    statusEl = el('div', 'vdtg-status', st.msg); body.appendChild(statusEl);
    const row = el('div', 'vdtg-row');
    const b1 = el('button', 'vdtg-btn', 'Tải media đang mở'); b1.onclick = addViewer;
    const b2 = el('button', 'vdtg-btn vdtg-sec', 'Tải tất cả trong chat'); b2.onclick = scanAll;
    stopBtn = el('button', 'vdtg-btn vdtg-danger', 'Dừng'); stopBtn.onclick = stopAll;
    row.append(b1, b2, stopBtn); body.appendChild(row);
    const opts = el('div', 'vdtg-opts');
    for (const [k, t] of [['auto', 'Tự cuộn lên để quét tin nhắn cũ'], ['original', 'Mở từng ảnh để lấy bản gốc'], ['silent', 'Tải ngầm (ẩn trình xem khi lấy nguồn)'], ['byChat', 'Tạo thư mục con theo tên chat'], ['buttons', 'Hiện nút Tải trên tin nhắn']]) {
      // Công tắc tự vẽ (Telegram ẩn ô chọn gốc của trình duyệt)
      const l = el('div', 'vdtg-opt'); l.setAttribute('role', 'switch'); l.tabIndex = 0;
      const sw = el('span', 'vdtg-sw'); sw.appendChild(el('i'));
      const paint = () => { sw.classList.toggle('vdtg-on', !!P[k]); l.setAttribute('aria-checked', P[k] ? 'true' : 'false'); };
      l.onclick = () => { P[k] = !P[k]; savePrefs(); paint(); if (k === 'buttons') decorate(); };
      paint();
      l.append(sw, el('span', null, t)); opts.appendChild(l);
    }
    body.appendChild(opts);
    sumEl = el('div', 'vdtg-sum'); body.appendChild(sumEl);
    listEl = el('div', 'vdtg-q'); body.appendChild(listEl);
    const clr = el('button', 'vdtg-btn vdtg-sec', 'Xóa mục đã xong'); clr.onclick = () => { st.q = st.q.filter(waiting); render(); };
    body.appendChild(clr);
    root.appendChild(body);
    document.body.appendChild(root);
    VDI18N.watch(root);
    VDI18N.onChange(() => { syncButtons(); render(); });
    dragSetup(head);
    setMin(!!P.min);
    place();
    render();
    addEventListener('resize', clamp);
  }

  // ---- Nút "Tải" trên từng media ----
  const btnState = (key) => { const e = st.q.filter((x) => x.dup === chatKey() + '|' + key).pop(); return !e ? '' : e.st === 'done' ? 'done' : e.st === 'err' ? 'err' : waiting(e) ? 'dl' : ''; };
  const BTN_TXT = { '': 'Tải', dl: 'Đang tải', done: 'Đã tải', err: 'Lỗi, thử lại' };
  function syncButtons() { for (const b of $$('.vdtg-ib')) { const s = btnState(b.dataset.vdk); b.dataset.s = s; b.textContent = VDI18N.tr(BTN_TXT[s]); b.title = VDI18N.tr('Tải media này'); } }
  let decTimer = 0;
  function decorate() {
    if (!P.buttons) { $$('.vdtg-ib').forEach((b) => b.remove()); return; }
    for (const it of scanItems()) {
      if (it.box === it.msg) continue; // không rõ khối media: không gắn nút để khỏi chèn sai chỗ
      const old = it.box.querySelector(':scope > .vdtg-ib');
      if (old) { old.dataset.vdk = it.key; continue; }
      if (getComputedStyle(it.box).position === 'static') it.box.style.position = 'relative';
      const b = el('button', 'vdtg-ib', 'Tải'); b.dataset.vdk = it.key; b.title = 'Tải media này';
      for (const t of ['pointerdown', 'mousedown', 'touchstart', 'touchend', 'click']) b.addEventListener(t, (ev) => ev.stopPropagation());
      b.addEventListener('click', (ev) => { ev.preventDefault(); const cur = findItem(b.dataset.vdk); if (cur) add([cur]); });
      it.box.appendChild(b);
    }
    syncButtons();
  }
  const scheduleDecorate = () => { clearTimeout(decTimer); decTimer = setTimeout(decorate, 250); };

  function init() {
    if (!document.body) return setTimeout(init, 300);
    buildPanel();
    new MutationObserver((rs) => { if (rs.some((r) => !(root && root.contains(r.target)))) scheduleDecorate(); }).observe(document.body, { childList: true, subtree: true });
    setInterval(() => { if (!document.hidden) decorate(); }, 2000); // tab ẩn: không quét DOM (tiết kiệm pin)
    decorate();
    addEventListener('keydown', (ev) => { if (ev.altKey && ev.shiftKey && ev.key.toLowerCase() === 'd') { ev.preventDefault(); addViewer(); } });
    call('ping', {}, 4000).then((r) => { if (r.ver) st.ver = r.ver; if (r.lang) VDI18N.setLang(r.lang); if (!r.ok) status('Chưa kết nối được tiện ích. Hãy tải lại trang Telegram.'); });
  }
  init();
})();

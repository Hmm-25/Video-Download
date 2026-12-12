// Content script: tìm thẻ <video>, hiện nút tải nổi (một nút cho video đang xem) và panel tiến trình
// (chỉ ở khung trên cùng). Không tải gì tại đây: mọi việc tải do service worker thực hiện.
(() => {
  'use strict';
  if (window.__vdContent) return;
  window.__vdContent = true;

  const TOP = window.top === window;
  const TG = /^(web|webk|webz)\.telegram\.org$/.test(location.hostname); // Telegram Web có giao diện riêng (content/tg/): không hiện nút nổi và bảng tiến trình ở đây
  const rt = chrome.runtime;
  let dead = false;
  let floatingOn = true;

  if (globalThis.VDI18N) VDI18N.init();
  const ask = (m) => new Promise((res) => {
    if (dead || !rt || !rt.id) return res(null);
    try {
      rt.sendMessage(m, (r) => { if (rt.lastError) return res(null); res(r); });
    } catch { dead = true; res(null); }
  });

  // ---------- định dạng ----------
  const fmtB = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(0, Math.round(b / 1024)) + ' KB');
  const fmtT = (s) => {
    if (s == null || !isFinite(s)) return '--';
    s = Math.round(s);
    return s >= 3600 ? Math.floor(s / 3600) + 'h' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') + 'm' : s >= 60 ? Math.floor(s / 60) + 'm' + String(s % 60).padStart(2, '0') + 's' : s + 's';
  };

  // ---------- giao diện (shadow DOM, không đụng CSS của trang) ----------

  const CSS = `
  :host{all:initial}
  *{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  .btn{position:fixed;display:none;align-items:center;justify-content:center;width:26px;height:26px;border-radius:7px;border:0;padding:0;color:#fff;font-size:13px;font-weight:700;line-height:1;
       background:rgba(30,136,229,.92);box-shadow:0 1px 5px rgba(0,0,0,.45);cursor:pointer;-webkit-tap-highlight-color:transparent}
  .btn.coarse{width:34px;height:34px;border-radius:9px;font-size:15px}
  .btn svg{width:16px;height:16px;display:block;pointer-events:none}
  .btn.coarse svg{width:20px;height:20px}
  .btn.off{background:rgba(96,98,108,.94)}
  .toast{position:fixed;display:none;max-width:min(260px,calc(100vw - 24px));padding:9px 12px;border-radius:10px;background:#1b1c20;color:#fff;
         font-size:13px;line-height:1.4;box-shadow:0 3px 12px rgba(0,0,0,.5);border:1px solid #34353b}
  .panel{position:fixed;display:none;width:min(248px,calc(100vw - 24px));background:rgba(27,28,32,.97);color:#f2f3f5;border:1px solid #34353b;
         border-radius:12px;box-shadow:0 4px 16px rgba(0,0,0,.5);font-size:12px;line-height:1.35;overflow:hidden}
  .panel.collapsed{width:auto;min-width:150px;max-width:min(210px,calc(100vw - 24px))}
  .head{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:7px 8px 7px 11px;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none}
  .title{font-size:13px;font-weight:700}
  .sub{margin-left:6px;font-size:11.5px;font-weight:600;color:#9aa0ab;white-space:nowrap}
  .tg{flex:none;width:28px;height:28px;border:0;background:transparent;color:#fff;font-size:13px;border-radius:7px;cursor:pointer;padding:0}
  .mini{height:3px;background:#3a3b40;display:none}
  .mini i{display:block;height:100%;width:0;background:#4cc55c}
  .body{padding:2px 11px 10px}
  .st{margin:2px 0 6px;font-size:12.5px;font-weight:700;color:#f5c542;word-break:break-word}
  .st.done{color:#5fd068}.st.err{color:#ff7a70}.st.off{color:#9aa0ab}
  .bar{height:6px;border-radius:4px;background:#3a3b40;overflow:hidden}
  .fill{height:100%;width:0;background:#4cc55c;border-radius:4px;transition:width .3s}
  .row{display:flex;justify-content:space-between;gap:8px;margin-top:5px;font-size:12px}
  .row.big{font-size:14px;font-weight:600;margin-top:7px}
  .row .r{text-align:right}
  .dim{color:#b9bcc4}
  .warn{margin-top:6px;padding:4px 7px;border-radius:7px;background:#3a3017;color:#f5d27a;font-size:11px}
  .fnl{margin-top:5px;font-size:11px;color:#9aa0ab;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .acts{display:flex;gap:6px;margin-top:8px}
  .act{flex:1;height:34px;border:0;border-radius:9px;font-size:13px;font-weight:700;color:#fff;cursor:pointer;padding:0 6px}
  .act.red{background:#ef3b36}.act.blue{background:#1e88e5}.act.grey{background:#43454c}.act.amber{background:#c98a14}
  .collapsed .body{display:none}
  .collapsed .mini{display:block}
  .collapsed .head{padding:5px 6px 5px 10px}
  `;

  let host, root, toastEl, panel;
  const $ = (s) => root.querySelector(s);

  function ensureUi() {
    if (host) return;
    host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647';
    root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>${CSS}</style>
      <div class="toast" role="status"></div>
      ${TOP ? `<div class="panel" role="region" aria-label="Video Download">
        <div class="head"><div><span class="title">Video Download</span><span class="sub"></span></div>
          <button class="tg" aria-label="Thu gọn / mở rộng" aria-expanded="true">▾</button></div>
        <div class="mini"><i></i></div>
        <div class="body">
          <div class="st"></div>
          <div class="bar"><div class="fill"></div></div>
          <div class="row big"><span class="pct">0%</span><span class="spd r">0 KB/s</span></div>
          <div class="row"><span class="size dim">0 / ?</span><span class="eta dim r">ETA --</span></div>
          <div class="row"><span class="fmt dim">-</span><span class="el dim r">0s</span></div>
          <div class="warn" hidden></div>
          <div class="fnl"></div>
          <div class="acts"></div>
        </div></div>` : ''}`;
    document.documentElement.appendChild(host);
    if (globalThis.VDI18N) VDI18N.watch(root);
    toastEl = $('.toast');
    if (TOP) initPanel();
  }

  // Nút nổi trên video: biểu tượng tải xuống nhỏ (mũi tên xuống + khay); dấu '!' khi bị chặn
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="M7 11l5 5 5-5"/><path d="M5 20h14"/></svg>';
  const COARSE = matchMedia('(pointer:coarse)').matches;
  const entries = new Map(); // video -> { el, info (kết quả pick), src, bang }: mỗi video đang hiện có một nút riêng
  function setBtnFace(en, bang) {
    en.bang = bang;
    const el = en.el;
    if (bang) { el.textContent = '!'; el.title = 'Không tải được'; el.setAttribute('aria-label', 'Không tải được'); }
    else { el.innerHTML = ICON; el.title = 'Tải video'; el.setAttribute('aria-label', 'Tải video'); }
  }
  function makeBtn(v) {
    const el = document.createElement('button');
    el.className = 'btn' + (COARSE ? ' coarse' : '');
    const en = { el, info: null, src: '', bang: false };
    setBtnFace(en, false);
    el.addEventListener('click', (e) => onButton(e, v));
    root.appendChild(el);
    entries.set(v, en);
    return en;
  }
  function hideAllBtns() { for (const en of entries.values()) en.el.remove(); entries.clear(); }

  document.addEventListener('fullscreenchange', () => {
    if (!host) return;
    const fs = document.fullscreenElement;
    const parent = fs && fs.tagName !== 'VIDEO' ? fs : document.documentElement;
    if (host.parentNode !== parent) parent.appendChild(host);
  });

  // ---------- chọn video ----------
  let curList = [];    // [{ v, r }] các video đang hiện trong khung nhìn (tối đa 8)

  function visibleVideos() {
    const out = [];
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      if (r.width < 150 || r.height < 80 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
      if (getComputedStyle(v).visibility === 'hidden') continue;
      out.push({ v, r });
    }
    return out;
  }
  function bestVideo(list) {
    if (!list.length) return null;
    const playing = list.filter((x) => !x.v.paused && !x.v.ended);
    const pool = playing.length ? playing : list;
    return pool.reduce((a, b) => (b.r.width * b.r.height > a.r.width * a.r.height ? b : a));
  }

  // Nút bám vào góc trên phải của từng video; cập nhật khi cuộn/đổi cỡ để luôn dính liền với video.
  function place() {
    if (!root) return;
    const size = COARSE ? 34 : 26;
    const keep = new Set();
    for (const { v } of curList) {
      const r = v.getBoundingClientRect();
      const en = entries.get(v) || makeBtn(v);
      keep.add(v);
      if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) { en.el.style.display = 'none'; continue; }
      en.el.style.display = 'flex';
      en.el.style.left = Math.max(4, Math.min(r.right, innerWidth) - size - 8) + 'px';
      en.el.style.top = Math.max(4, Math.max(r.top, 0) + 8) + 'px';
      en.el.classList.toggle('off', !(en.info && en.info.ok));
      const bang = !!(en.info && !en.info.ok && en.info.reason === 'blocked');
      if (bang !== en.bang) setBtnFace(en, bang);
    }
    for (const [v, en] of entries) if (!keep.has(v)) { en.el.remove(); entries.delete(v); }
  }
  let placeRaf = 0;
  const placeSoon = () => { if (placeRaf || !curList.length || !floatingOn) return; placeRaf = requestAnimationFrame(() => { placeRaf = 0; place(); }); };
  addEventListener('scroll', placeSoon, { capture: true, passive: true });
  addEventListener('resize', placeSoon, { passive: true });

  // ---------- thông tin khung gửi về service worker ----------
  const thumbCache = new WeakMap();
  function thumbOf(v) {
    if (!v) return '';
    if (thumbCache.has(v)) return '';
    if (v.readyState < 2 || !v.videoWidth) return '';
    thumbCache.set(v, true);
    try {
      const c = document.createElement('canvas');
      c.width = 160; c.height = Math.max(1, Math.round((160 * v.videoHeight) / v.videoWidth));
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.6);
    } catch { return ''; }
  }
  let lastSig = '';
  function report(list, best) {
    const vids = list.slice(0, 6).map(({ v, r }) => {
      const s = v.currentSrc || v.src || '';
      return { src: /^blob:/i.test(s) ? '' : s.slice(0, 2000), blob: /^blob:/i.test(s), w: Math.round(r.width), h: Math.round(r.height), dur: isFinite(v.duration) ? Math.round(v.duration) : 0, playing: !v.paused };
    });
    const thumb = best ? thumbOf(best.v) : '';
    const sig = JSON.stringify(vids) + document.title + (thumb ? 1 : 0);
    if (sig === lastSig) return;
    lastSig = sig;
    ask({ t: 'frame-info', info: { title: document.title, url: location.href, videos: vids, thumb } });
  }


  // ---------- quét URL media nằm trong DOM / script nhúng / JSON-LD (không sửa gì trên trang) ----------
  const MEDIA_RE = /(?:https?:)?\/\/[a-z0-9._~:@%-]+(?::\d+)?\/[^\s"'<>\\)]*?\.(?:m3u8|mpd|mp4|webm|m4v|mov)(?:\?[^\s"'<>\\)]*)?/gi;
  const sentUrls = new Set();
  function scanDom() {
    const found = [];
    const add = (raw) => {
      if (!raw || typeof raw !== 'string') return;
      const t = raw.replace(/\\u002f/gi, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');
      for (const m of t.matchAll(MEDIA_RE)) {
        let u = m[0];
        if (u.startsWith('//')) u = location.protocol + u;
        if (u.length < 2000 && !sentUrls.has(u) && !found.includes(u)) found.push(u);
      }
    };
    const abs = (v) => { try { return new URL(v, location.href).href; } catch { return ''; } };
    for (const e of document.querySelectorAll('video[src],source[src],audio[src],link[rel=preload][as=video],link[rel=preload][as=fetch]')) {
      const v = abs(e.getAttribute('src') || e.getAttribute('href'));
      if (/\.(m3u8|mpd|mp4|webm|m4v|mov)(\?|$)/i.test(v) && !sentUrls.has(v) && !found.includes(v)) found.push(v);
    }
    for (const e of document.querySelectorAll('meta[property^="og:video"],meta[name^="twitter:player:stream"],meta[itemprop=contentUrl]')) add(e.getAttribute('content'));
    for (const e of document.querySelectorAll('[data-src],[data-video],[data-url],[data-hls],[data-file],[data-stream],[data-video-src],[data-source]')) {
      for (const a of ['data-src', 'data-video', 'data-url', 'data-hls', 'data-file', 'data-stream', 'data-video-src', 'data-source']) {
        const v = e.getAttribute(a); if (v) add(/^https?:|^\/\//.test(v) ? v : abs(v));
      }
    }
    let budget = 1500000;
    for (const e of document.querySelectorAll('script:not([src])')) {
      const t = e.textContent || '';
      if (!t || t.length > budget) continue;
      budget -= t.length;
      if (/m3u8|\.mpd|mp4|webm/i.test(t)) add(t);
    }
    const urls = found.slice(0, 10);
    for (const u of urls) sentUrls.add(u);
    if (urls.length) ask({ t: 'dom-urls', urls });
  }

  // ---------- nút bấm ----------
  let toastTimer = null;
  function toast(msg, anchor) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.style.display = 'block';
    const b = (anchor || toastEl).getBoundingClientRect();
    const w = Math.min(260, innerWidth - 24);
    toastEl.style.left = Math.max(8, Math.min(innerWidth - w - 8, b.right - w)) + 'px';
    toastEl.style.top = Math.min(innerHeight - 70, b.bottom + 8) + 'px';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, 4200);
  }
  const REASONS = {
    none: 'Chưa phát hiện nguồn video. Hãy phát video vài giây rồi bấm lại.',
    blob: 'Video dùng nguồn blob/MSE (trang tự ghép luồng) — chưa hỗ trợ ở phiên bản này.'
  };

  async function refreshPick(v) {
    const en = entries.get(v);
    if (!en) return null;
    const src = v.currentSrc || v.src || '';
    en.info = await ask({ t: 'pick', src, blob: /^blob:/i.test(src) });
    place();
    return en.info;
  }

  async function onButton(e, v) {
    e.stopPropagation();
    const en = entries.get(v);
    const anchor = en && en.el;
    const pickInfo = await refreshPick(v);
    if (!pickInfo) return toast('Không liên lạc được với tiện ích. Hãy tải lại trang.', anchor);
    if (!pickInfo.ok) return toast(pickInfo.msg || REASONS[pickInfo.reason] || REASONS.none, anchor);
    const pd = isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    let r = await ask({ t: 'start', sourceId: pickInfo.sourceId, pageDur: pd });
    if (r && r.needConsent) { // lần đầu: hỏi ngôn ngữ + điều khoản rồi tải tiếp
      if (!(globalThis.VDConsent && (await VDConsent.open()))) return toast('Cần đồng ý điều khoản sử dụng để tải.', anchor);
      r = await ask({ t: 'start', sourceId: pickInfo.sourceId, pageDur: pd });
    }
    if (!r || r.error) toast((r && r.error) || 'Không bắt đầu được tác vụ tải.', anchor);
    else if (!TOP) toast('Đã bắt đầu tải. Xem tiến trình ở biểu tượng tiện ích hoặc khung trên cùng.', anchor);
  }

  // ---------- panel tiến trình (chỉ khung trên cùng) ----------
  let tasks = [];
  let collapsed = false;
  let shown = null;

  function initPanel() {
    panel = $('.panel');
    panel.style.left = '12px';
    panel.style.top = Math.min(90, Math.max(8, innerHeight - 380)) + 'px';
    const head = $('.head');
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.tg')) return;
      const r = panel.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      head.setPointerCapture(e.pointerId);
      const move = (ev) => {
        panel.style.left = Math.max(0, Math.min(innerWidth - 60, ev.clientX - dx)) + 'px';
        panel.style.top = Math.max(0, Math.min(innerHeight - 44, ev.clientY - dy)) + 'px';
      };
      const up = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up); head.removeEventListener('pointercancel', up); };
      head.addEventListener('pointermove', move);
      head.addEventListener('pointerup', up);
      head.addEventListener('pointercancel', up);
    });
    $('.tg').addEventListener('click', () => {
      collapsed = !collapsed;
      panel.classList.toggle('collapsed', collapsed);
      $('.tg').textContent = collapsed ? '▸' : '▾';
      $('.tg').setAttribute('aria-expanded', String(!collapsed));
      renderPanel();
    });
  }

  function cmd(c, id) { return ask({ t: 'task-cmd', cmd: c, id }); }

  function renderPanel() {
    if (!TOP || TG) return;
    const list = tasks.filter((t) => !t.hidden);
    if (!list.length) { if (panel) panel.style.display = 'none'; shown = null; return; }
    ensureUi();
    const t = list[0];
    panel.style.display = 'block';
    $('.sub').textContent = collapsed ? `${Math.round(t.pct)}%${t.status === 'running' ? ' · ' + fmtB(t.speed) + '/s' : t.status === 'paused' ? ' · tạm dừng' : t.status === 'done' ? ' ✓' : ''}` : list.length > 1 ? ` (+${list.length - 1})` : '';
    $('.title').style.display = collapsed ? 'none' : '';
    const st = $('.st');
    const label = { queued: 'Đang chuẩn bị…', analyzing: t.msg || 'Đang phân tích…', running: t.msg || 'Đang tải…', saving: t.msg || 'Đang lưu…', done: 'Hoàn tất ✓', error: t.msg || 'Lỗi', canceled: 'Đã hủy', paused: t.msg || 'Đã tạm dừng', confirm: t.confirm && t.confirm.kind === 'dur' ? t.msg : 'Cần xác nhận Period — bấm biểu tượng tiện ích để chọn' }[t.status];
    st.textContent = label;
    st.className = 'st' + (t.status === 'done' ? ' done' : t.status === 'error' ? ' err' : t.status === 'canceled' ? ' off' : '');
    $('.fill').style.width = Math.max(0, Math.min(100, t.pct)).toFixed(1) + '%';
    $('.pct').textContent = t.pct.toFixed(1) + '%';
    $('.spd').textContent = fmtB(t.speed) + '/s';
    $('.size').textContent = `${fmtB(t.loaded)} / ${t.total ? (t.totalEst ? '~' : '') + fmtB(t.total) : '?'}`;
    $('.eta').textContent = 'ETA ' + fmtT(t.eta);
    $('.fmt').textContent = t.fmt || '-';
    $('.el').textContent = fmtT(t.elapsed);
    $('.fnl').textContent = (t.filename || '-') + (t.threads > 1 ? ' · ' + t.threads + ' kết nối' : '');
    $('.fnl').title = t.filename || '';
    $('.mini i').style.width = Math.max(0, Math.min(100, t.pct)).toFixed(1) + '%';
    const w = $('.warn');
    w.hidden = !t.warn;
    w.textContent = t.warn || '';

    const act = ['queued', 'analyzing', 'running', 'saving'].includes(t.status);
    const key = t.id + ':' + (act ? 'a' : t.status) + (t.canRetry ? 'r' : '') + (t.canPause ? 'p' : '') + (t.canResume ? 'u' : '');
    if (shown !== key) {
      shown = key;
      const acts = $('.acts');
      acts.textContent = '';
      const mk = (cls, text, fn) => {
        const b = document.createElement('button');
        b.className = 'act ' + cls; b.textContent = text; b.addEventListener('click', fn); acts.appendChild(b);
      };
      if (act) {
        if (t.canPause) mk('amber', 'Tạm dừng', () => cmd('pause', t.id));
        mk('red', 'Hủy', () => cmd('cancel', t.id));
      } else if (t.status === 'confirm' && t.confirm && t.confirm.kind === 'dur') {
        mk('blue', 'Vẫn tải', () => ask({ t: 'dur-confirm', id: t.id, ok: true }));
        mk('red', 'Hủy', () => ask({ t: 'dur-confirm', id: t.id, ok: false }));
      } else if (t.status === 'paused' || t.canResume) {
        if (t.canResume) mk('blue', 'Tiếp tục', () => cmd('resume', t.id));
        mk('red', 'Hủy', () => cmd('cancel', t.id));
      } else {
        if (t.canRetry) mk('blue', 'Thử lại', () => cmd('retry', t.id));
        mk('grey', 'Đóng', () => cmd('dismiss', t.id));
      }
      if (t.status === 'error') mk('grey', 'Sao chép lỗi', async (ev) => {
        const b = ev.target, r = await ask({ t: 'error-report', id: t.id });
        const text = (r && r.text) || 'Video Download ' + (rt.getManifest ? (rt.getManifest().version_name || rt.getManifest().version) : '?') + '\n' + navigator.userAgent + '\nLỗi: ' + (t.msg || '?');
        const ok = () => { b.textContent = 'Đã sao chép ✓'; };
        const old = () => { try { const a = document.createElement('textarea'); a.value = text; a.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove(); ok(); } catch { b.textContent = 'Không sao chép được'; } };
        try { navigator.clipboard.writeText(text).then(ok, old); } catch { old(); }
      });
    }
  }

  try { rt.onMessage.addListener((m, snd, reply) => { if (m && m.t === 'where') reply({ url: location.href }); }); } catch { /* bỏ */ }
  if (TOP) {
    try {
      rt.onMessage.addListener((m) => {
        if (m && m.t === 'tasks' && Array.isArray(m.tasks)) { tasks = m.tasks; renderPanel(); }
      });
    } catch { dead = true; }
  }

  // ---------- vòng lặp chính ----------
  let tick = 0;
  function loop() {
    if (dead || !rt || !rt.id) { if (host) host.remove(); return; }
    tick++;
    const list = visibleVideos();
    const best = bestVideo(list);
    curList = list.slice(0, 8);
    if (curList.length && floatingOn && !TG) {
      ensureUi();
      place();
      for (const { v } of curList) {
        const en = entries.get(v);
        const src = v.currentSrc || v.src || '';
        if (en && (en.src !== src || tick % 5 === 0)) { en.src = src; refreshPick(v); }
      }
    } else hideAllBtns();
    if (tick % 3 === 0) report(list, best);
    if (tick === 4 || tick === 20 || tick === 60 || tick % 300 === 0) { try { scanDom(); } catch { /* bỏ */ } }
    // Tiết kiệm pin: tab ẩn quét thưa, trang chưa có video quét chậm; có video thì giữ 400 ms để nút bám đúng vị trí khi cuộn.
    clearTimeout(loopTimer);
    loopTimer = setTimeout(loop, document.hidden ? 3000 : list.length ? 400 : 1200);
  }
  let loopTimer = 0;
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !dead) { clearTimeout(loopTimer); loopTimer = setTimeout(loop, 50); } });

  try {
    chrome.storage.local.get('settings', (r) => {
      if (r && r.settings && typeof r.settings.floating === 'boolean') floatingOn = r.settings.floating;
    });
    chrome.storage.onChanged.addListener((ch) => {
      if (ch.settings && ch.settings.newValue && typeof ch.settings.newValue.floating === 'boolean') {
        floatingOn = ch.settings.newValue.floating;
        if (!floatingOn) hideAllBtns();
      }
    });
  } catch { /* ignore */ }

  // Tải qua ngữ cảnh trang: một số trang (ví dụ Telegram Web) chỉ phát video qua service worker của chính trang, nên yêu cầu từ
  // tiện ích bị chuyển hướng/từ chối (HTTP 3xx). Service worker tiện ích nhờ đúng khung chứa video; content.js nhờ main-fetch.js
  // (thế giới MAIN, để đi qua service worker của trang) fetch rồi chuyển từng khối về (base64, có xác nhận để không dồn bộ nhớ).
  try {
    rt.onConnect.addListener((port) => {
      if (port.name !== 'vd-pagefetch') return;
      let ch = null, nd = 0;
      port.onDisconnect.addListener(() => { if (ch) ch.port1.postMessage('stop'); });
      port.onMessage.addListener((m) => {
        if (m && m.t === 'ack') { ch && ch.port1.postMessage('ack'); return; }
        if (!m || m.t !== 'go' || ch) return;
        ch = new MessageChannel();
        ch.port1.onmessage = (ev) => {
          const x = ev.data;
          try {
            if (x.t === 'd') {
              port.postMessage({ t: 'd', b: String(x.b) });
              if (++nd <= 2) port.postMessage({ t: 'dbg', s: 'cầu nối chuyển phần ' + nd + ' (' + (+x.n || 0) + ' byte) ok' });
            } else port.postMessage(x);
          } catch (e) { try { port.postMessage({ t: 'dbg', s: 'cầu nối lỗi: ' + String((e && e.message) || e).slice(0, 80) }); } catch { /* cổng đã đóng */ } }
        };
        window.postMessage({ vdPF: 'go', url: String(m.url), lanes: +m.lanes || 4 }, location.origin, [ch.port2]);
      });
    });
  } catch { /* ignore */ }

  if (TOP) ask({ t: 'my-tasks' });
  loop();
})();

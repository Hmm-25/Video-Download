(() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(kid));
    return e;
  };
  const send = (m) => chrome.runtime.sendMessage(m).catch(() => null);
  // Ngôn ngữ giao diện: nguồn tiếng Việt, dịch lúc hiển thị
  VDI18N.watch(document.body);
  const markLang = () => document.querySelectorAll('.lc button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.l === VDI18N.lang)));
  VDI18N.init(markLang); VDI18N.onChange(markLang);
  document.querySelectorAll('.lc button').forEach((b) => b.addEventListener('click', () => VDI18N.save(b.dataset.l)));

  const fmtB = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(0, Math.round(b / 1024)) + ' KB');
  const fmtT = (s) => {
    if (s == null || !isFinite(s)) return '--';
    s = Math.round(s);
    return s >= 3600 ? Math.floor(s / 3600) + 'h' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') + 'm' : s >= 60 ? Math.floor(s / 60) + 'm' + String(s % 60).padStart(2, '0') + 's' : s + 's';
  };
  const fmtDur = (s) => (s >= 3600 ? Math.floor(s / 3600) + ':' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') : Math.floor(s / 60)) + ':' + String(s % 60).padStart(2, '0');

  const ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  const STATUS = { queued: 'Đang chuẩn bị…', analyzing: 'Đang phân tích…', running: 'Đang tải…', saving: 'Đang lưu…', done: 'Hoàn tất ✓', error: 'Lỗi', canceled: 'Đã hủy', paused: 'Đã tạm dừng', confirm: 'Cần xác nhận' };
  const ACTIVE = ['queued', 'analyzing', 'running', 'saving'];

  let tabId = null, view = 'videos', data = null, lastSig = '';
  const variantSel = {};
  const analyzing = new Set();

  async function pickTab() {
    const q = new URLSearchParams(location.search).get('tab');
    if (q) return +q;
    const isHttp = (x) => x && /^https?:/.test(x.url || '');
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (isHttp(t)) return t.id;
    // Trên một số trình duyệt Android popup mở thành tab riêng: lấy tab web dùng gần nhất.
    const all = (await chrome.tabs.query({ currentWindow: true })).filter(isHttp).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    return all.length ? all[0].id : t && t.id;
  }

  function showMsg(text) {
    const m = $('#msg');
    m.textContent = text || '';
    m.hidden = !text;
    if (text) setTimeout(() => { if (m.textContent === text) m.hidden = true; }, 6000);
  }

  async function startSource(src) {
    let r = await send({ t: 'start', tabId, sourceId: src.id, variant: variantSel[src.id] });
    if (r && r.needConsent) { // lần đầu: hỏi ngôn ngữ + điều khoản rồi tải tiếp
      if (!(await VDConsent.open())) { showMsg('Cần đồng ý điều khoản sử dụng để tải.'); return; }
      r = await send({ t: 'start', tabId, sourceId: src.id, variant: variantSel[src.id] });
    }
    if (!r || r.error) { showMsg((r && r.error) || 'Không bắt đầu được tác vụ tải.'); return; }
    setView('tasks');
    tick();
  }
  const cmd = (c, id) => send({ t: 'task-cmd', tabId, cmd: c, id }).then(tick);

  function sourceCard(s) {
    const an = s.an;
    const kindLabel = { hls: 'HLS', direct: (s.mime.split('/')[1] || 'MP4').toUpperCase().replace('X-MATROSKA', 'MKV'), dash: 'DASH', blob: 'BLOB' }[s.kind] || s.kind;
    const chips = [el('span', { class: 'chip k' }, kindLabel)];
    const vi = an && an.variants && an.variants[variantSel[s.id] ?? an.chosen];
    if (vi && vi.label) chips.push(el('span', { class: 'chip' }, vi.label));
    else if (an && an.label) chips.push(el('span', { class: 'chip' }, an.label));
    const est = s.size || (an && an.estBytes) || 0;
    if (est) chips.push(el('span', { class: 'chip' }, (s.size ? '' : '~') + fmtB(est)));
    const dur = (an && an.duration) || s.dur;
    if (dur) chips.push(el('span', { class: 'chip' }, fmtDur(dur)));

    const thumb = el('div', { class: 'th', style: s.thumb ? `background-image:url(${s.thumb})` : null });
    if (!s.thumb) thumb.innerHTML = ICON_PLAY;

    const notes = [];
    if (s.reason) notes.push(el('div', { class: 'note' }, s.reason));
    else if (s.anErr) notes.push(el('div', { class: 'note err' }, 'Không phân tích được: ' + s.anErr));
    if (an && an.periods > 1) notes.push(el('div', { class: 'note' }, `MPD có ${an.periods} Period; thời lượng chỉ là ước lượng. Khi tải, bạn sẽ được xem và chọn Period nếu chưa chắc chúng liền mạch.`));
    if (an && an.separateAudio) notes.push(el('div', { class: 'note ok' }, 'Âm thanh nằm riêng — sẽ được ghép vào cùng một tệp.'));
    if ((s.kind === 'hls' || s.kind === 'dash') && !an && !s.anErr) notes.push(el('div', { class: 's' }, 'Đang phân tích playlist…'));

    const acts = [];
    if (an && an.variants && an.variants.length > 1 && !s.reason) {
      const sel = el('select', { 'aria-label': 'Chất lượng', onchange: (e) => { variantSel[s.id] = +e.target.value; lastSig = ''; tick(); } },
        an.variants.map((v, i) => el('option', { value: String(i), selected: (variantSel[s.id] ?? an.chosen) === i }, v.label || 'Luồng ' + (i + 1) + (v.bw ? ' · ' + Math.round(v.bw / 1000) + ' kbps' : ''))));
      acts.push(sel);
    }
    const busy = data.tasks.some((t) => t.sourceId === s.id && ACTIVE.includes(t.status));
    acts.push(el('button', { class: 'btn' + (acts.length ? '' : ' full'), disabled: !!s.reason || busy, onclick: () => startSource(s) }, busy ? 'Đang tải…' : 'Tải xuống'));

    return el('div', { class: 'card' },
      el('div', { class: 'top' }, thumb, el('div', { class: 'info' },
        el('div', { class: 't', title: s.title }, s.title || s.name || s.host),
        el('div', { class: 's' }, s.host + (s.name ? ' · ' + s.name : '')))),
      el('div', { class: 'chips' }, chips), notes, el('div', { class: 'acts' }, acts));
  }

  // Thẻ xác nhận DASH nhiều Period: liệt kê TẤT CẢ Period (không tự bỏ cái nào), người dùng chọn rồi mới tải.
  const confSel = new Map(); // id tác vụ -> Set chỉ số Period được chọn (giữ qua các lần vẽ lại)
  const fmtS = (x) => (x == null ? '?' : x >= 3600 ? Math.floor(x / 3600) + ':' + String(Math.floor((x % 3600) / 60)).padStart(2, '0') + ':' + String(Math.round(x % 60)).padStart(2, '0') : Math.floor(x / 60) + ':' + String(Math.round(x % 60)).padStart(2, '0'));
  function confirmCard(t) {
    const c = t.confirm;
    if (c.kind === 'dur') {
      return el('div', { class: 'card' }, el('div', { class: 'top' }, el('div', { class: 'info' }, el('div', { class: 't' }, t.filename || '-'), el('div', { class: 's' }, (t.fmt || '') + ' · ' + t.host))),
        el('div', { class: 'note err' }, `Thời lượng không khớp: video đang phát trên trang dài ${fmtS(c.pageDur)}, nguồn sắp tải dài ${fmtS(c.srcDur)}. Có thể đây là quảng cáo hoặc nội dung khác.`),
        el('div', { class: 'acts' }, el('button', { class: 'btn', onclick: () => send({ t: 'dur-confirm', id: t.id, ok: true }).then(tick) }, 'Vẫn tải'), el('button', { class: 'btn ghost', onclick: () => send({ t: 'dur-confirm', id: t.id, ok: false }).then(tick) }, 'Hủy')));
    }
    if (!confSel.has(t.id)) confSel.set(t.id, new Set(c.periods.filter((p) => p.usable).map((p) => p.i)));
    const sel = confSel.get(t.id);
    const groupsSel = () => new Set(c.periods.filter((p) => sel.has(p.i)).map((p) => p.group));
    const btn = el('button', { class: 'btn full', onclick: () => send({ t: 'confirm', id: t.id, periods: [...sel].sort((a, b) => a - b) }).then((r) => { if (r && r.error) alert(r.error); else confSel.delete(t.id); tick(); }) }, 'Tải các Period đã chọn');
    const warn = el('div', { class: 'note err' }, '');
    const upd = () => { const bad = groupsSel().size > 1; warn.textContent = bad ? 'Các Period đã chọn có cấu hình khác nhau (độ phân giải/codec/âm thanh) nên không ghép được vào một tệp. Hãy chọn các Period cùng nhóm.' : ''; btn.disabled = !sel.size || bad; };
    const rows = c.periods.map((p) => {
      const cb = el('input', { type: 'checkbox', checked: sel.has(p.i), disabled: !p.usable, onchange: (e) => { if (e.target.checked) sel.add(p.i); else sel.delete(p.i); upd(); } });
      const info = `Period ${p.i + 1}${p.id ? ' (' + p.id + ')' : ''}: bắt đầu ${fmtS(p.start)}${p.startExplicit ? '' : ' (ước lượng)'} · dài ${fmtS(p.dur)}` + (p.usable ? ` · ${p.segs} đoạn · nhóm ${String.fromCharCode(65 + p.group)}` : p.xlink ? ' · dùng xlink:href — chưa hỗ trợ, không tải được' : ' · không có luồng MP4 dùng được') + (p.asset ? ` · AssetIdentifier ${p.asset}` : '');
      return el('label', { class: 'row', title: p.sig }, cb, el('span', {}, ' ' + info));
    });
    const lead = c.reason === 'xlink' ? 'Có Period dùng xlink:href (chưa hỗ trợ) — nội dung của chúng sẽ KHÔNG có trong tệp.' : 'Chưa đủ bằng chứng các Period là một nội dung liền mạch (có thể có quảng cáo xen kẽ). Không Period nào bị bỏ tự động; mặc định tải tất cả.';
    upd();
    return el('div', { class: 'card' }, el('div', { class: 'top' }, el('div', { class: 'info' }, el('div', { class: 't' }, t.filename || '-'), el('div', { class: 's' }, (t.fmt || '') + ' · ' + t.host))),
      el('div', { class: 'note' }, lead), ...rows, warn, el('div', { class: 'acts' }, btn, el('button', { class: 'btn ghost', onclick: () => { confSel.delete(t.id); cmd('remove', t.id); } }, 'Hủy')));
  }

  // Thông tin để dán vào ticket hỗ trợ. Không kèm đường dẫn đầy đủ của video (có thể riêng tư), chỉ tên miền.
  async function copyErr(t, btn) {
    const r = await send({ t: 'error-report', id: t.id }).catch(() => null);
    const text = (r && r.text) || ['Video Download ' + (chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version), 'Trình duyệt: ' + navigator.userAgent, 'Trang: ' + (t.host || '?') + ' · loại: ' + (t.fmt || '?'), 'Trạng thái: ' + t.status + ' · ' + Math.round(t.pct || 0) + '%', 'Lỗi: ' + (t.msg || '?')].join('\n');
    const ok = () => { btn.textContent = 'Đã sao chép ✓'; };
    const old = () => { try { const a = document.createElement('textarea'); a.value = text; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove(); ok(); } catch { btn.textContent = 'Không sao chép được'; } };
    try { navigator.clipboard.writeText(text).then(ok, old); } catch { old(); }
  }

  function taskCard(t) {
    if (t.status === 'confirm' && t.confirm) return confirmCard(t);
    const act = ACTIVE.includes(t.status);
    const kids = [
      el('div', { class: 'top' }, el('div', { class: 'info' },
        el('div', { class: 't', title: t.filename }, t.filename || '-'),
        el('div', { class: 's' }, (t.fmt || '') + ' · ' + t.host))),
      el('div', { class: 'st ' + t.status }, t.status === 'error' || (act && t.msg) ? t.msg || STATUS[t.status] : STATUS[t.status])
    ];
    if (act || t.status === 'done' || t.status === 'paused' || (t.status === 'error' && t.canResume)) {
      kids.push(el('div', { class: 'bar' }, el('div', { class: 'fill', style: `width:${Math.min(100, t.pct)}%` })));
      kids.push(el('div', { class: 'row' }, el('b', {}, t.pct.toFixed(1) + '%'), el('span', {}, act ? fmtB(t.speed) + '/s' : '')));
      kids.push(el('div', { class: 'row' }, el('span', {}, fmtB(t.loaded) + ' / ' + (t.total ? (t.totalEst ? '~' : '') + fmtB(t.total) : '?')), el('span', {}, act ? 'ETA ' + fmtT(t.eta) : fmtT(t.elapsed))));
    }
    if (t.warn) kids.push(el('div', { class: 'note' }, t.warn));
    if (t.integrity && t.integrity.text && (t.status === 'done' || t.status === 'saving')) kids.push(el('div', { class: 'note' + (t.integrity.state === 'ok' ? ' ok' : ''), title: t.integrity.findings.map((f) => f.msg).join('\n') }, t.integrity.text));
    const acts = [];
    if (act) {
      if (t.canPause) acts.push(el('button', { class: 'btn', onclick: () => cmd('pause', t.id) }, 'Tạm dừng'));
      acts.push(el('button', { class: 'btn red' + (t.canPause ? '' : ' full'), onclick: () => cmd('cancel', t.id) }, 'Hủy'));
    } else if (t.canResume) {
      acts.push(el('button', { class: 'btn', onclick: () => cmd('resume', t.id) }, 'Tiếp tục'));
      acts.push(el('button', { class: 'btn red', onclick: () => cmd('cancel', t.id) }, 'Hủy'));
    } else {
      if (t.canRetry) acts.push(el('button', { class: 'btn full', onclick: () => cmd('retry', t.id) }, 'Thử lại'));
      if (t.status === 'done' && t.downloadId != null && chrome.downloads && chrome.downloads.show) {
        acts.push(el('button', { class: 'btn ghost', onclick: () => chrome.downloads.show(t.downloadId) }, 'Mở thư mục'));
      }
      acts.push(el('button', { class: 'btn ghost', onclick: () => cmd('remove', t.id) }, 'Xóa'));
    }
    if (t.status === 'error') acts.push(el('button', { class: 'btn ghost', onclick: (ev) => copyErr(t, ev.target) }, 'Sao chép thông tin lỗi'));
    kids.push(el('div', { class: 'acts' }, acts));
    return el('div', { class: 'card' }, kids);
  }

  function historyCard(h) {
    return el('div', { class: 'card' },
      el('div', { class: 'info' }, el('div', { class: 't', title: h.filename }, h.filename || '-'),
        el('div', { class: 's' }, `${h.fmt || ''} · ${h.host || ''} · ${fmtB(h.bytes || 0)} · ${new Date(h.endedAt).toLocaleString()}`)),
      el('div', { class: 'st ' + (h.status === 'done' ? 'done' : 'error') }, h.status === 'done' ? 'Hoàn tất ✓ (từ lịch sử)' : h.msg || 'Lỗi'));
  }

  function render() {
    const list = $('#list');
    const keep = list.scrollTop;
    list.textContent = '';
    const srcs = data.sources;
    $('#cv').textContent = srcs.length;
    const live = data.tasks.filter((t) => ACTIVE.includes(t.status)).length;
    $('#cd').textContent = live || data.tasks.length;
    $('#floating').checked = data.settings.floating;
    $('#accel').checked = data.settings.accel !== false;
    $('#scheduler').checked = data.settings.scheduler !== false;
    $('#rangeStrict').checked = data.settings.rangeStrict !== false;
    $('#integrity').checked = data.settings.integrity !== false;
    if (document.activeElement !== $('#format')) $('#format').value = data.settings.format || 'auto';
    if (document.activeElement !== $('#conns')) $('#conns').value = String(data.settings.connections || 8);
    $('#scan').textContent = srcs.length ? `Đã phát hiện ${srcs.length} nguồn trong tab này` : 'Đang quét trang…';

    if (view === 'videos') {
      if (!srcs.length) list.append(el('div', { class: 'empty' }, el('b', {}, 'Chưa thấy video nào'), 'Hãy mở trang có video và bấm phát vài giây. Tiện ích sẽ tự nhận ra nguồn video.'));
      else {
        srcs.filter((s) => !s.minor).forEach((s) => list.append(sourceCard(s)));
        const minor = srcs.filter((s) => s.minor);
        if (minor.length) list.append(el('details', { class: 'minor' }, el('summary', {}, `Nguồn khác (${minor.length}) — có thể là quảng cáo/hướng dẫn`), minor.map(sourceCard)));
      }
    } else {
      const ids = new Set(data.tasks.map((t) => t.id));
      const hist = data.history.filter((h) => !ids.has(h.id));
      if (!data.tasks.length && !hist.length) list.append(el('div', { class: 'empty' }, el('b', {}, 'Chưa có tác vụ tải'), 'Các video bạn tải sẽ hiện ở đây.'));
      data.tasks.forEach((t) => list.append(taskCard(t)));
      hist.slice(0, 15).forEach((h) => list.append(historyCard(h)));
    }
    list.scrollTop = keep;
  }

  function setView(v) {
    view = v;
    $('#tab-v').setAttribute('aria-selected', String(v === 'videos'));
    $('#tab-d').setAttribute('aria-selected', String(v === 'tasks'));
    lastSig = '';
    if (data) render();
  }

  async function tick() {
    const d = await send({ t: 'popup-state', tabId });
    if (!d || d.error) return;
    const sig = JSON.stringify(d);
    if (sig !== lastSig) { lastSig = sig; data = d; render(); }
    for (const s of d.sources) {
      if ((s.kind === 'hls' || s.kind === 'dash') && !s.an && !s.anErr && !analyzing.has(s.id)) {
        analyzing.add(s.id);
        send({ t: 'analyze', tabId, sourceId: s.id }).then(() => { lastSig = ''; tick(); });
      }
    }
  }

  $('#tab-v').onclick = () => setView('videos');
  $('#tab-d').onclick = () => setView('tasks');
  $('#floating').onchange = (e) => send({ t: 'settings', patch: { floating: e.target.checked } });
  $('#accel').onchange = (e) => send({ t: 'settings', patch: { accel: e.target.checked } });
  $('#scheduler').onchange = (e) => send({ t: 'settings', patch: { scheduler: e.target.checked } });
  $('#rangeStrict').onchange = (e) => send({ t: 'settings', patch: { rangeStrict: e.target.checked } });
  $('#integrity').onchange = (e) => send({ t: 'settings', patch: { integrity: e.target.checked } });
  $('#format').onchange = (e) => send({ t: 'settings', patch: { format: e.target.value } });
  $('#conns').onchange = (e) => send({ t: 'settings', patch: { connections: +e.target.value } });
  $('#clear').onclick = async () => { await send({ t: 'clear-history' }); lastSig = ''; tick(); showMsg('Đã xóa lịch sử.'); };

  (async () => {
    tabId = await pickTab();
    await tick();
    if (data && !data.sources.length && data.tasks.some((t) => ACTIVE.includes(t.status))) setView('tasks');
    setInterval(tick, 800);
  })();
})();

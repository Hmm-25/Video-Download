// Cầu nối Telegram (isolated world): trang Telegram không dùng được chrome.*, nên vdtg.js (MAIN) nhắn qua window.postMessage.
//  Trang → cầu nối: { vdtg: "request", id, action: "ping" | "start" | "cancel" | "stop", payload }
//  Cầu nối → trang: { vdtg: "response", id, result } và { vdtg: "tasks", tasks } (tiến trình các tác vụ của tab này)
(() => {
  'use strict';
  const reply = (id, result) => window.postMessage({ vdtg: 'response', id, result }, location.origin);
  const fail = (res) => ({ ok: false, error: (res && res.error) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'Lỗi không xác định' });

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (ev.source !== window || !d || d.vdtg !== 'request') return;
    const { id, action, payload } = d;
    if (action === 'ping') return reply(id, { ok: true, ver: ((chrome.runtime.getManifest() || {}).version_name || (chrome.runtime.getManifest() || {}).version), lang: VDI18N.lang });
    if (action === 'consent') return VDConsent.ensure().then((ok) => reply(id, { ok: true, accepted: !!ok }), () => reply(id, { ok: false, accepted: false }));
    if (action === 'lang') { VDI18N.save(payload && payload.lang); return reply(id, { ok: true }); }
    let msg;
    if (action === 'start') msg = Object.assign({}, payload, { t: 'tg-start' }); // t ghi sau cùng: trang không được tự đặt loại message
    else if (action === 'cancel') msg = { t: 'task-cmd', cmd: 'cancel', id: payload && payload.id };
    else if (action === 'stop') msg = { t: 'tg-stop' };
    else if (action === 'report') {
      try { return chrome.runtime.sendMessage({ t: 'error-report', id: payload && payload.id }, (res) => reply(id, res && res.ok ? { ok: true, text: String(res.text) } : fail(res))); } catch { return reply(id, { ok: false, error: 'Tiện ích đã được cập nhật/tắt. Hãy tải lại trang Telegram.' }); }
    }
    else return reply(id, { ok: false, error: 'Yêu cầu không hợp lệ' });
    try {
      chrome.runtime.sendMessage(msg, (res) => reply(id, !res || res.error ? Object.assign(fail(res), { needConsent: !!(res && res.needConsent) }) : { ok: true, taskId: res.taskId }));
    } catch (e) { reply(id, { ok: false, error: 'Tiện ích đã được cập nhật/tắt. Hãy tải lại trang Telegram.' }); }
  });

  // Ngôn ngữ: báo cho vdtg (MAIN) khi đổi
  VDI18N.init((l) => window.postMessage({ vdtg: 'lang', lang: l }, location.origin));
  VDI18N.onChange((l) => window.postMessage({ vdtg: 'lang', lang: l }, location.origin));

  chrome.runtime.onMessage.addListener((m) => {
    if (m && m.t === 'tasks' && Array.isArray(m.tasks)) {
      const slim = m.tasks.map((t) => ({ id: t.id, status: t.status, pct: t.pct, loaded: t.loaded, total: t.total, speed: t.speed, msg: t.msg, filename: t.filename, integrity: t.integrity && t.integrity.state }));
      window.postMessage({ vdtg: 'tasks', tasks: slim }, location.origin);
    }
  });
})();

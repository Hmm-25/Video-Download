// Trang lưu tệp: lấy tệp tạm trong OPFS (cùng origin với service worker), tạo blob URL và chuyển cho trình duyệt lưu.
// Cần một trang có DOM vì service worker không tạo được blob URL.
(() => {
  const q = new URLSearchParams(location.search);
  const taskId = q.get('task'), file = q.get('file'), mani = q.get('m'), name = q.get('name') || 'video.mp4', size = +q.get('size') || 0;
  const $ = (id) => document.getElementById(id);
  try { VDI18N.init(); VDI18N.watch(document.body); } catch { /* không có bộ dịch: giữ tiếng Việt */ }
  // Blob không có MIME khiến trình quản lý tải của Android (Kiwi) đoán sai và đổi đuôi tệp thành .txt/.bin: gắn MIME theo đuôi tên tệp.
  const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm', ts: 'video/mp2t', aac: 'audio/aac', m4a: 'audio/mp4' };
  const mimeOf = (n) => MIME[(/\.([a-z0-9]+)$/i.exec(n) || [])[1]?.toLowerCase()] || 'application/octet-stream';
  $('n').textContent = name;
  const isFx = /Firefox\//.test(navigator.userAgent);
  const send = (m) => { try { const p = chrome.runtime.sendMessage({ taskId, ...m }); if (p && p.catch) p.catch(() => {}); } catch { /* ignore */ } };
  send({ t: 'save-hello' });

  const fail = (msg) => {
    $('t').textContent = 'Lưu tệp thất bại';
    $('s').textContent = msg;
    send({ t: 'save-done', ok: false, error: msg });
  };

  (async () => {
    let url;
    try {
      const root = await navigator.storage.getDirectory();
      let f;
      if (mani) {
        // Tệp cuối gồm nhiều tệp phần: ghép lazily bằng Blob (không sao chép, không nạp vào RAM)
        const mf = JSON.parse(await (await (await root.getFileHandle(mani)).getFile()).text());
        const files = [];
        // Firefox (Android) không đọc được Blob ghép từ tệp OPFS khi lưu: nạp từng phần vào bộ nhớ (Blob thường) rồi mới ghép. Giới hạn 1 GB để không tràn RAM.
        const mem = isFx && (+q.get('size') || 0) <= 1024 * 1024 * 1024;
        for (const n of mf.parts) { const g = await (await root.getFileHandle(n)).getFile(); files.push(mem ? new Blob([await g.arrayBuffer()]) : g); }
        f = new Blob(files, { type: mimeOf(name) });
      } else { const g = await (await root.getFileHandle(file)).getFile(); f = isFx && g.size <= 1024 * 1024 * 1024 ? new Blob([await g.arrayBuffer()], { type: mimeOf(name) }) : g.slice(0, g.size, mimeOf(name)); }
      if (!f.size) throw new Error('Tệp tạm rỗng.');
      if (size && f.size !== size) throw new Error(`Tệp tạm không toàn vẹn (${f.size}/${size} byte).`);
      url = URL.createObjectURL(f);
    } catch (e) {
      return fail('Không đọc được tệp tạm: ' + (e.message || e));
    }

    // Gửi tệp cho trình duyệt bằng thẻ <a download> (dùng khi không có/không chạy được chrome.downloads, vd. Firefox Android).
    const viaAnchor = () => {
      try {
        const a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a);
        a.click();
      } catch (e) { return fail('Trình duyệt không lưu được tệp: ' + (e.message || e)); }
      $('f').style.width = '100%';
      $('t').textContent = 'Đã gửi tệp cho trình duyệt';
      $('s').textContent = 'Hãy kiểm tra mục Tải xuống của trình duyệt. Có thể đóng tab này sau khi tệp được lưu.';
      $('x').style.display = 'inline-block';
      $('x').onclick = () => window.close();
      send({ t: 'save-done', ok: true, keepOpen: true });
    };

    if (!(chrome.downloads && chrome.downloads.download)) return viaAnchor();
    let settled = false;
    const guard = setTimeout(() => { if (!settled) { settled = true; viaAnchor(); } }, 6000); // lệnh tải không trả lời
    const onErr = (msg) => { if (isFx) viaAnchor(); else fail(msg); };
    try {
      chrome.downloads.download({ url, filename: name, conflictAction: 'uniquify', saveAs: false }, (id) => {
        if (settled) return;
        settled = true; clearTimeout(guard);
        const err = chrome.runtime.lastError;
        if (err || id === undefined) return onErr('Trình duyệt không lưu được tệp: ' + (err ? err.message : ''));
        send({ t: 'save-started', downloadId: id });
        const finish = () => { send({ t: 'save-done', ok: true, keepOpen: true }); $('t').textContent = 'Đã gửi tệp cho trình duyệt'; $('s').textContent = 'Hãy kiểm tra mục Tải xuống của trình duyệt.'; };
        const timer = setInterval(async () => {
          let d;
          try { [d] = await chrome.downloads.search({ id }); } catch { clearInterval(timer); if (isFx) return finish(); return fail('Không đọc được trạng thái tải.'); }
          if (!d) { clearInterval(timer); if (isFx) return finish(); return fail('Tác vụ lưu của trình duyệt đã biến mất.'); }
          const pct = d.totalBytes > 0 ? (d.bytesReceived / d.totalBytes) * 100 : 0;
          $('f').style.width = pct + '%';
          send({ t: 'save-progress', pct });
          if (d.state === 'complete') {
            clearInterval(timer);
            URL.revokeObjectURL(url);
            send({ t: 'save-done', ok: true, filename: d.filename });
          } else if (d.state === 'interrupted') {
            clearInterval(timer);
            if (d.error !== 'USER_CANCELED') fail('Lưu tệp bị gián đoạn (' + d.error + ').');
          }
        }, 500);
      });
    } catch (e) {
      if (!settled) { settled = true; clearTimeout(guard); onErr('Trình duyệt không lưu được tệp: ' + (e.message || e)); }
    }
  })();
})();

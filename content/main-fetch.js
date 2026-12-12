// Chạy trong "thế giới" MAIN của trang (khai báo world:"MAIN" trong manifest) để fetch đi qua service worker của chính trang.
// Chỉ phục vụ yêu cầu GET cùng nguồn gốc do content.js gửi (kèm một MessagePort riêng); không chạm vào mã của trang.
// Ưu tiên tải theo cửa sổ Range song song (nhiều luồng, trả về đúng thứ tự); nếu máy chủ không hỗ trợ Range thì đọc một luồng liên tục.
(() => {
  'use strict';
  if (window.__vdMainFetch) return;
  window.__vdMainFetch = true;
  const WIN = 2 * 1048576, MAXBUF = 24 * 1048576, TRIES = 3, HDR_MS = 10000, WIN_MS = 30000, CHUNK = 524288; // HDR_MS: chờ tối đa bấy nhiêu ms để nhận phản hồi (đầu) của một yêu cầu, quá thì hủy và thử lại
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  window.addEventListener('message', async (ev) => {
    const d = ev.data, port = ev.ports && ev.ports[0];
    if (!d || d.vdPF !== 'go' || !port || ev.source !== window) return;
    let ack = 0, sent = 0, stop = false;
    const waiters = new Set();
    const ctl = new AbortController();
    const wakeUp = () => { const l = [...waiters]; waiters.clear(); for (const f of l) f(); };
    port.onmessage = (m) => { if (m.data === 'ack') { ack++; wakeUp(); } else if (m.data === 'stop') { stop = true; ctl.abort(); wakeUp(); } };
    const waitFor = (cond) => new Promise((res) => { const chk = () => { if (stop || cond()) res(); else waiters.add(chk); }; chk(); });
    // Mã hóa base64 ngay trong trang: Firefox không cho tiện ích (isolated) đọc ArrayBuffer của trang ("Permission denied to access property constructor"), chuỗi thì luôn đọc được.
    const b64 = (buf) => { const v = new Uint8Array(buf); let bin = ''; for (let k = 0; k < v.length; k += 8192) bin += String.fromCharCode.apply(null, v.subarray(k, k + 8192)); return btoa(bin); };
    const send = async (buf) => { port.postMessage({ t: 'd', b: b64(buf), n: buf.byteLength }); sent++; await waitFor(() => sent - ack <= 12); };
    try {
      const u = new URL(String(d.url), location.href);
      if (!/^(https?|blob):$/.test(u.protocol) || u.origin !== location.origin) throw new Error('Địa chỉ không cùng nguồn gốc với trang.');
      const lanes = Math.max(1, Math.min(8, +d.lanes || 4));
      let phase = 'chưa gửi yêu cầu';
      const dbg = (t) => { phase = t; try { port.postMessage({ t: 'dbg', s: t }); } catch { /* ignore */ } };
      const get = (range, ms) => {
        const c = new AbortController();
        ctl.signal.addEventListener('abort', () => c.abort(), { once: true });
        const t = setTimeout(() => c.abort(), ms || HDR_MS);
        return fetch(u.href, { credentials: 'include', signal: c.signal, headers: range ? { Range: range } : undefined }).then((r) => { r.vdAbort = () => c.abort(); return r; }).finally(() => clearTimeout(t));
      };
      // Đọc thân phản hồi có hạn chờ (Telegram có thể trả đầu phản hồi rồi không gửi dữ liệu)
      const readBody = (r, ms) => new Promise((res, rej) => {
        const t = setTimeout(() => { try { r.vdAbort(); } catch { /* ignore */ } rej(Object.assign(new Error('Quá hạn chờ dữ liệu'), { name: 'AbortError' })); }, ms);
        r.arrayBuffer().then((b) => { clearTimeout(t); res(new Uint8Array(b)); }, (e) => { clearTimeout(t); rej(e); });
      });
      const cr = (r) => { const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(r.headers.get('content-range') || ''); return m ? { s: +m[1], e: +m[2], total: m[3] === '*' ? 0 : +m[3] } : null; };

      let first = null, buf0 = null;
      const t0 = Date.now();
      for (let a = 0; a < TRIES; a++) { // Telegram đôi khi từ chối thoáng qua/treo yêu cầu đầu: thử lại có chờ
        try {
          dbg('gửi yêu cầu đầu (lần ' + (a + 1) + ')');
          first = await get('bytes=0-' + (WIN - 1));
          dbg('có phản hồi HTTP ' + first.status + ' sau ' + (Date.now() - t0) + ' ms, đang chờ dữ liệu');
          if (first.status === 503 || first.status === 429) { await sleep(600 * (a + 1)); continue; }
          if (first.status === 206 && cr(first)) { buf0 = await readBody(first, 20000); dbg('nhận khối đầu ' + buf0.length + ' byte sau ' + (Date.now() - t0) + ' ms'); }
          break;
        } catch (e) {
          if (stop) throw e;
          if (a === TRIES - 1) throw e.name === 'AbortError' ? new Error('Telegram không trả dữ liệu (đã thử ' + TRIES + ' lần; giai đoạn cuối: ' + phase + ').') : e;
          dbg('lần ' + (a + 1) + ' không có dữ liệu, thử lại');
          await sleep(600 * (a + 1));
        }
      }
      const c0 = first.status === 206 ? cr(first) : null;
      if (c0 && c0.s === 0 && c0.total > 0) {
        // ---- chế độ Range song song ----
        const total = c0.total, type = first.headers.get('content-type') || '';
        dbg('Range song song: tổng ' + total + ' byte, ' + Math.ceil(total / WIN) + ' khối, loại ' + type);
        if (/text\/html/i.test(type)) throw new Error('Trang trả về trang web thay vì video.');
        port.postMessage({ t: 'head', status: 200, ok: true, type, len: total });
        const nWin = Math.ceil(total / WIN);
        const done = new Map(); let next = 1, emit = 0, buffered = 0, failed = null;
        const bufs0 = [buf0];
        let got0 = bufs0[0].length;
        if (!got0) throw new Error('Nhận được đoạn dữ liệu rỗng.');
        // cửa sổ 0 có thể ngắn hơn WIN (Telegram cắt theo khối): bù phần còn lại bằng chính luồng
        const fetchWin = async (idx, have) => {
          const parts = have ? [have] : [];
          let off = idx * WIN + (have ? have.length : 0);
          const end = Math.min(total, (idx + 1) * WIN) - 1;
          while (off <= end) {
            let r = null, bw = null;
            for (let a = 0; a < TRIES; a++) {
              try {
                const tw = Date.now();
                if (idx <= 4) dbg('khối ' + idx + ': gửi yêu cầu (lần ' + (a + 1) + ')');
                // các khối sau khối đầu phải để Telegram tải thật từ máy chủ nên chờ lâu hơn
                r = await get('bytes=' + off + '-' + end, WIN_MS);
                const c = r.status === 206 ? cr(r) : null;
                if (idx <= 4) dbg('khối ' + idx + ': HTTP ' + r.status + ' sau ' + (Date.now() - tw) + ' ms');
                if (c && c.s === off) { bw = await readBody(r, WIN_MS); if (idx <= 4) dbg('khối ' + idx + ': nhận ' + bw.length + ' byte sau ' + (Date.now() - tw) + ' ms'); break; }
                r = null;
              } catch (e) { if (stop) throw e; if (idx <= 4) dbg('khối ' + idx + ': lần ' + (a + 1) + ' lỗi/quá hạn (' + (e && e.name) + ')'); r = null; }
              await sleep(500 * (a + 1));
            }
            if (!r) throw new Error('Máy chủ trả dữ liệu không đúng vị trí yêu cầu (Range).');
            const b = bw;
            if (!b.length) throw new Error('Nhận được đoạn dữ liệu rỗng.');
            parts.push(b); off += b.length;
          }
          return parts;
        };
        done.set(0, null);
        const lane = async () => {
          for (;;) {
            if (stop || failed) return;
            await waitFor(() => buffered < MAXBUF || failed);
            if (stop || failed || next >= nWin) return;
            const idx = next++;
            try { const p = await fetchWin(idx, null); done.set(idx, p); buffered += p.reduce((x, y) => x + y.length, 0); wakeUp(); } catch (e) { failed = e; wakeUp(); return; }
          }
        };
        const pool = Array.from({ length: Math.min(lanes, Math.max(1, nWin - 1)) }, lane);
        const w0 = fetchWin(0, bufs0[0]).then((p) => { done.set(0, p); buffered += p.reduce((x, y) => x + y.length, 0); wakeUp(); }).catch((e) => { failed = e; wakeUp(); });
        while (emit < nWin && !stop) {
          await waitFor(() => failed || (done.has(emit) && done.get(emit)));
          if (failed) throw failed;
          if (stop) break;
          const p = done.get(emit); done.delete(emit); emit++;
          if (emit <= 3) dbg('gửi khối ' + (emit - 1) + ' về tiện ích');
          for (const b of p) {
            buffered -= b.length;
            // chia nhỏ (512 KB) để mỗi tin nhắn qua cổng tiện ích không quá lớn
            for (let o = 0; o < b.length && !stop; o += CHUNK) { await send(b.buffer.slice(b.byteOffset + o, b.byteOffset + Math.min(b.length, o + CHUNK))); if (emit <= 2 && o === 0) dbg('đã đưa khối ' + (emit - 1) + ' vào cổng tiện ích'); }
            if (stop) break;
          }
          wakeUp();
        }
        await Promise.all([...pool, w0]);
        if (!stop) port.postMessage({ t: 'end' });
        return;
      }

      // ---- một luồng liên tục (máy chủ không hỗ trợ Range) ----
      dbg('Không dùng Range song song (HTTP ' + first.status + ', Content-Range "' + (first.headers.get('content-range') || '') + '")');
      try { if (first.body) first.body.cancel(); } catch { /* bỏ */ }
      const r = await get();
      dbg('luồng liên tục: HTTP ' + r.status + ', dài ' + (r.headers.get('content-length') || '?'));
      port.postMessage({ t: 'head', status: r.status, ok: r.ok, type: r.headers.get('content-type') || '', len: +r.headers.get('content-length') || 0 });
      if (!r.ok || !r.body) return port.postMessage({ t: 'end' });
      const rd = r.body.getReader();
      for (;;) {
        const { done, value } = await rd.read();
        if (done || stop) break;
        await send(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
      }
      if (!stop) port.postMessage({ t: 'end' });
    } catch (e) { try { port.postMessage({ t: 'err', msg: String((e && e.message) || e).slice(0, 200) }); } catch { /* ignore */ } }
  });
})();

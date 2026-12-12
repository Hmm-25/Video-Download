// Tải qua ngữ cảnh trang (xem content.js). Trả { names, size, type } sau khi ghi tuần tự ra các tệp phần OPFS.
import * as store from './storage.js';
import { UserError, HttpError } from './util.js';

const STALL_MS = 45000;

export async function pageFetchDownload(h, { tabId, frameId, url, lanes }, prefix) {
  const sig = h.signal;
  await store.removeMany(await store.listPrefix(prefix));
  const parts = new store.Parts(prefix + 'p');
  let port = null;
  try {
    port = chrome.tabs.connect(tabId, { frameId: frameId || 0, name: 'vd-pagefetch' });
    let loaded = 0, total = 0, type = '', timer = null, onAbort = null, phase = '', gotHead = false, nMsg = 0; const log = [];
    const chain = { p: Promise.resolve() };
    await new Promise((resolve, reject) => {
      const fail = (e) => { clearTimeout(timer); try { if (e && typeof e === 'object') e.vdLog = log.slice(); } catch { /* bỏ */ } reject(e); };
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => fail(new UserError('Mất kết nối với trang: không nhận được dữ liệu trong ' + STALL_MS / 1000 + ' giây.' + (phase ? ' [Nhật ký: ' + log.join(' → ') + '; đã nhận ' + (gotHead ? 'phần đầu' : 'chưa có phần đầu') + ', ' + nMsg + ' khối, ' + loaded + ' byte]' : ' [Trang không phản hồi yêu cầu: kiểm tra tab Telegram còn mở và đang hoạt động]'))), STALL_MS); };
      onAbort = () => fail(new DOMException('Aborted', 'AbortError'));
      if (sig.aborted) return onAbort();
      sig.addEventListener('abort', onAbort, { once: true });
      port.onDisconnect.addListener(() => fail(new UserError('Trang đã đóng hoặc tải lại giữa chừng. Hãy mở lại trang và thử lại.')));
      port.onMessage.addListener((m) => {
        // xử lý tuần tự theo thứ tự đến
        chain.p = chain.p.then(async () => {
          arm();
          if (m.t === 'dbg') { phase = String(m.s || '').slice(0, 120); log.push(phase); if (log.length > 14) log.shift(); return; }
          if (m.t === 'head') {
            gotHead = true;
            if (!m.ok) throw new HttpError(m.status);
            if (/text\/html/i.test(m.type)) throw new UserError('Trang trả về trang web thay vì video.');
            total = m.len; type = m.type;
          } else if (m.t === 'd') {
            nMsg++;
            const bin = atob(m.b), buf = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
            await parts.write(buf); await parts.endItem();
            loaded += buf.length; h.progress(loaded, total);
            port.postMessage({ t: 'ack' });
          } else if (m.t === 'err') throw new UserError('Tải qua trang thất bại: ' + m.msg);
          else if (m.t === 'end') { clearTimeout(timer); resolve(); }
        }).catch(fail);
      });
      arm();
      port.postMessage({ t: 'go', url, lanes });
    }).finally(() => { if (onAbort) sig.removeEventListener('abort', onAbort); clearTimeout(timer); });
    await chain.p;
    await parts.close();
    if (!loaded) throw new UserError('Trang không trả về dữ liệu.');
    if (total && loaded !== total) throw new UserError(`Dữ liệu tải về không đủ (${loaded}/${total} byte).`);
    return { names: parts.names(), size: loaded, type };
  } catch (e) { await parts.abort(); throw e; } finally { try { if (port) port.disconnect(); } catch { /* ignore */ } }
}

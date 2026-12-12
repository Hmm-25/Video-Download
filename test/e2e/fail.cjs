// Kịch bản lỗi khi tải tệp trực tiếp (Chromium headless + tiện ích đã nạp): 429/503, ngắt kết nối giữa chừng, không hỗ trợ Range,
// Content-Range sai, 404, 403, bấm trùng, hủy, tạm dừng/tiếp tục. Chạy: LC_ALL=C.UTF-8 node test/e2e/fail.cjs (từ thư mục gốc dự án)
// Cần playwright-core (đặt PW=/đường/dẫn/playwright-core nếu không ở vị trí mặc định) và Chromium.
const { chromium } = require(process.env.PW || '/opt/node-tools/node_modules/playwright-core');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const EXT = path.resolve(__dirname, '../..');
const BIG = require('crypto').randomBytes(8 * 1048576); // dữ liệu giả 8 MB (đủ lớn để dùng đường tải song song)
const hits = {}; // m -> số request
const srv = http.createServer((q, r) => {
  const U = new URL(q.url, 'http://x'), u = U.pathname, m = U.searchParams.get('m') || 'ok';
  if (u === '/page.html') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end(`<video src="/v.mp4?m=${m}" preload="metadata" width=320></video>`); }
  if (u !== '/v.mp4') { r.writeHead(404); return r.end(); }
  const n = (hits[m] = (hits[m] || 0) + 1);
  const rg = q.headers.range; let a = 0, e = BIG.length - 1, code = 200;
  if (m !== 'norange' && rg) { const x = /bytes=(\d+)-(\d*)/.exec(rg); a = +x[1]; e = x[2] ? Math.min(+x[2], e) : e; code = 206; }
  const h = { 'content-type': 'video/mp4', 'accept-ranges': m === 'norange' ? 'none' : 'bytes', 'content-length': e - a + 1 };
  if (code === 206) h['content-range'] = m === 'badcr' && n > 2 ? `bytes ${a + 1}-${e + 1}/${BIG.length}` : `bytes ${a}-${e}/${BIG.length}`;
  if (m === '404') { r.writeHead(404); return r.end(); }
  if (m === '403') { r.writeHead(403); return r.end(); }
  if (m === 'flaky' && n % 3 === 0) { r.writeHead(n % 2 ? 429 : 503, { 'retry-after': '1' }); return r.end(); }
  if (m === 'drop' && n % 3 === 2) { r.writeHead(code, h); r.write(BIG.subarray(a, a + Math.floor((e - a) * 0.4))); return setTimeout(() => q.socket.destroy(), 30); }
  if (m === 'slow') { r.writeHead(code, h); let off = a; const t = setInterval(() => { if (r.destroyed || off > e) { clearInterval(t); return r.end(); } const k = Math.min(60000, e - off + 1); r.write(BIG.subarray(off, off + k)); off += k; }, 40); return; }
  r.writeHead(code, h); r.end(BIG.subarray(a, e + 1));
}).listen(8201);

const results = []; const rec = (name, ok, info) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : '')); };
(async () => {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'vdf-'));
  const ctx = await chromium.launchPersistentContext(prof, { headless: false, args: ['--headless=new', '--disable-extensions-except=' + EXT, '--load-extension=' + EXT, '--no-sandbox', '--host-resolver-rules=MAP media.example.com 127.0.0.1', '--unsafely-treat-insecure-origin-as-secure=http://media.example.com:8201'] });
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  await sw.evaluate(() => chrome.storage.local.set({ vd_consent: { v: 1, at: 1 }, vd_lang: 'vi' }));
  const pop = await ctx.newPage(); await pop.goto(`chrome-extension://${sw.url().split('/')[2]}/ui/popup.html`);
  const msg = (o) => pop.evaluate((o) => chrome.runtime.sendMessage(o), o);
  const state = (tabId) => msg({ t: 'popup-state', tabId });
  const run = async (mode, opt = {}) => {
    const pg = await ctx.newPage(); await pg.goto(`http://media.example.com:8201/page.html?m=${mode}`); await pg.waitForTimeout(1200);
    const tabId = await sw.evaluate(async (m) => (await chrome.tabs.query({ url: `http://media.example.com:8201/page.html?m=${m}` }))[0].id, mode);
    let src = null; for (let i = 0; i < 25 && !src; i++) { src = (await state(tabId)).sources[0]; if (!src) await pop.waitForTimeout(300); }
    if (!src) return { pg, tabId, noSource: true };
    await pg.evaluate(() => { const v = document.querySelector('video'); v.removeAttribute('src'); v.load(); });
    const first = await msg({ t: 'start', tabId, sourceId: src.id, pageDur: 0 });
    const second = opt.dup ? await msg({ t: 'start', tabId, sourceId: src.id, pageDur: 0 }) : null;
    return { pg, tabId, src, first, second };
  };
  const wait = async (tabId, pred, ms = 45000) => { const t0 = Date.now(); let ts = []; while (Date.now() - t0 < ms) { ts = (await state(tabId)).tasks.filter((t) => t.tabId === tabId); if (ts.length && pred(ts[ts.length - 1], ts)) return ts[ts.length - 1]; await pop.waitForTimeout(250); } return ts[ts.length - 1] || null; };
  const fin = (t) => t.status === 'done' || t.status === 'error' || t.status === 'canceled';
  const clean = async (x) => { try { await x.pg.close(); } catch { /* bỏ */ } await msg({ t: 'clear-history' }); };

  for (const [mode, expect, label] of [['ok', 'done', 'bình thường'], ['flaky', 'done', '429/503 thoáng qua rồi ổn'], ['drop', 'done', 'ngắt kết nối giữa chừng (thử lại)'], ['norange', 'done', 'không hỗ trợ Range'], ['badcr', 'error', 'Content-Range sai vị trí → không được ghép bừa'], ['404', 'error', '404'], ['403', 'error', '403']]) {
    hits[mode] = 0; const x = await run(mode);
    if (x.noSource) { rec(label, false, 'không thấy nguồn'); await clean(x); continue; }
    const t = await wait(x.tabId, fin);
    const good = t && t.status === expect;
    rec(label, good, t ? `${t.status} · ${String(t.msg).slice(0, 90)} · ${t.loaded}/${t.total}` : 'không có tác vụ');
    if (good && expect === 'done') rec(label + ' · đủ dung lượng', t.loaded === BIG.length, `loaded=${t.loaded} cần ${BIG.length}`);
    await clean(x);
  }
  { // bấm trùng
    const x = await run('ok', { dup: true });
    rec('bấm "Tải" hai lần → cùng một tác vụ', !!(x.first && x.second && x.first.taskId === x.second.taskId), `${x.first && x.first.taskId} / ${x.second && x.second.taskId}`);
    const n = (await state(x.tabId)).tasks.filter((t) => t.tabId === x.tabId).length; rec('chỉ có 1 tác vụ trong danh sách', n === 1, 'n=' + n);
    await wait(x.tabId, fin); await clean(x);
  }
  { // hủy
    const x = await run('slow'); await pop.waitForTimeout(600);
    const t0 = (await state(x.tabId)).tasks.filter((t) => t.tabId === x.tabId)[0];
    await msg({ t: 'task-cmd', id: t0.id, cmd: 'cancel' });
    const t = await wait(x.tabId, fin, 10000); rec('hủy giữa chừng', !!t && t.status === 'canceled', t && t.status);
    await clean(x);
  }
  { // tạm dừng / tiếp tục
    const x = await run('slow'); await pop.waitForTimeout(600);
    const t0 = (await state(x.tabId)).tasks.filter((t) => t.tabId === x.tabId)[0];
    await msg({ t: 'task-cmd', id: t0.id, cmd: 'pause' });
    const p = await wait(x.tabId, (t) => t.status === 'paused', 10000); rec('tạm dừng', !!p && p.status === 'paused', p && p.status);
    await msg({ t: 'task-cmd', id: t0.id, cmd: 'resume' });
    const t = await wait(x.tabId, fin); rec('tiếp tục → hoàn tất', !!t && t.status === 'done', t && `${t.status} ${t.msg}`);
    await clean(x);
  }
  { // service worker bị dừng giữa chừng (trình duyệt thu hồi) → khôi phục từ trạng thái đã lưu
    const x = await run('slow'); await pop.waitForTimeout(1500);
    const t0 = (await state(x.tabId)).tasks.filter((t) => t.tabId === x.tabId)[0];
    await msg({ t: 'task-cmd', id: t0.id, cmd: 'pause' });
    await wait(x.tabId, (t) => t.status === 'paused', 10000);
    const cdp = await ctx.newCDPSession(x.pg); await cdp.send('ServiceWorker.enable'); await cdp.send('ServiceWorker.stopAllWorkers'); await pop.waitForTimeout(1500);
    const after = (await state(x.tabId)).tasks.filter((t) => t.id === t0.id)[0];
    rec('sau khi service worker bị dừng, tác vụ còn trong danh sách', !!after, after && `${after.status} · ${String(after.msg).slice(0, 70)}`);
    if (after) { await msg({ t: 'task-cmd', id: t0.id, cmd: 'resume' }); const t = await wait(x.tabId, fin); rec('tiếp tục sau khi khôi phục → hoàn tất đủ dung lượng', !!t && t.status === 'done' && t.loaded === BIG.length, t && `${t.status} ${t.loaded}/${t.total} ${t.msg}`); }
    await clean(x);
  }
  { // chưa đồng ý điều khoản
    await sw.evaluate(() => chrome.storage.local.remove('vd_consent'));
    const x = await run('ok'); rec('chưa đồng ý điều khoản → chặn', !!(x.first && x.first.needConsent), JSON.stringify(x.first).slice(0, 80)); await clean(x);
  }
  const bad = results.filter((v) => !v).length;
  console.log(`\n${results.length - bad}/${results.length} đạt`);
  await ctx.close(); srv.close(); fs.rmSync(prof, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

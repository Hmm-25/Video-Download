// Luồng đồng ý điều khoản lần đầu + đổi ngôn ngữ ở popup (Chromium giả lập). Chạy: LC_ALL=C.UTF-8 node test/e2e/consent.cjs
// Đo thời gian tải tệp trực tiếp với các cấu hình khác nhau. Máy chủ giả có giới hạn tốc độ từng kết nối / tổng.
const { chromium } = require(process.env.PW || '/opt/node-tools/node_modules/playwright-core');
const http = require('http'), fs = require('fs'), path = require('path');
const OUT = require('fs').mkdtempSync(require('os').tmpdir() + '/vdt-'); // hồ sơ trình duyệt + ảnh chụp tạm; xóa tay khi xong
const D = __dirname, EXT = path.resolve(D, '../..');
const BIG = require('crypto').randomBytes(8 * 1048576);
const SCEN = JSON.parse(process.env.SCEN || '{"per":8,"cap":0,"lat":20}'); // MB/s mỗi kết nối, tổng (0 = không giới hạn), ms trễ
let budget = 0; setInterval(() => { budget = SCEN.cap ? SCEN.cap * 1e6 * 0.02 : 1e12; }, 20);
let conns = 0, maxConns = 0, bytesSent = 0;
const srv = http.createServer((q, r) => {
  const u = q.url.split('?')[0];
  if (u === '/page.html') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<video src="/bench.mp4" preload="metadata" width=320></video>'); }
  if (u !== '/bench.mp4') { r.writeHead(404); return r.end(); }
  const rg = q.headers.range; let a = 0, e = BIG.length - 1, code = 200;
  if (rg) { const m = /bytes=(\d+)-(\d*)/.exec(rg); a = +m[1]; e = m[2] ? Math.min(+m[2], e) : e; code = 206; }
  const h = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': e - a + 1 };
  if (code === 206) h['content-range'] = `bytes ${a}-${e}/${BIG.length}`;
  conns++; maxConns = Math.max(maxConns, conns); let closed = false; const dec = () => { if (!closed) { closed = true; conns--; } }; r.on('close', dec);
  if (SCEN.max && conns > SCEN.max) { r.writeHead(429, { 'retry-after': '1' }); return r.end(); }
  setTimeout(() => {
    if (q.destroyed) return;
    r.writeHead(code, h);
    let off = a; const perTick = SCEN.per * 1e6 * 0.02;
    const tick = () => {
      if (r.destroyed || off > e) { return r.end(); }
      let n = Math.min(perTick, e - off + 1, budget); if (n < 1) return setTimeout(tick, 20);
      budget -= n; r.write(BIG.subarray(off, off + n)); off += n; bytesSent += n; setTimeout(tick, 20);
    };
    tick();
  }, SCEN.lat);
}).listen(8200);

(async () => {
  fs.rmSync(path.join(OUT, 'prof'), { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(path.join(OUT, 'prof'), { headless: false, args: ['--headless=new', '--disable-extensions-except=' + EXT, '--load-extension=' + EXT, '--no-sandbox', '--host-resolver-rules=MAP media.example.com 127.0.0.1'] });
  await ctx.addInitScript(() => { const o = Element.prototype.attachShadow; Element.prototype.attachShadow = function (i) { return o.call(this, Object.assign({}, i, { mode: 'open' })); }; }); // chỉ để thử: cho Playwright nhìn vào shadow
  let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const id = sw.url().split('/')[2];
  const ok = (c, m) => console.log((c ? 'PASS ' : 'FAIL ') + m);
  await sw.evaluate(() => chrome.storage.local.set({ vd_lang: 'vi' }));
  const pg = await ctx.newPage(); await pg.goto('http://media.example.com:8200/page.html'); await pg.waitForTimeout(1500);
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'http://media.example.com:8200/*' }))[0].id);
  const pp = await ctx.newPage(); await pp.setViewportSize({ width: 400, height: 760 }); await pp.goto(`chrome-extension://${id}/ui/popup.html?tab=${tabId}`);
  await pp.waitForTimeout(1500);
  const gate = await pp.evaluate(async (tabId) => { const st = await chrome.runtime.sendMessage({ t: 'popup-state', tabId }); return chrome.runtime.sendMessage({ t: 'start', tabId, sourceId: st.sources[0].id, pageDur: 0 }); }, tabId);
  ok(gate && gate.needConsent === true, 'chưa đồng ý -> start bị chặn: ' + JSON.stringify(gate).slice(0, 80));
  await pp.screenshot({ path: path.join(OUT, 'c0-popup-vi.png') });
  await pp.locator('main .btn').first().click();
  await pp.locator('.dlg').waitFor({ timeout: 5000 });
  ok(await pp.locator('#go').isDisabled(), 'nút Xong bị khóa khi chưa tích');
  ok((await pp.locator('.hint').innerText()).includes('tích đồng ý'), 'có gợi ý cần tích');
  const dc = await pp.locator('.dc a').getAttribute('href'); ok(dc === 'https://discord.gg/Q4b7mEyHD8', 'link Discord gắn vào chữ: ' + dc);
  await pp.screenshot({ path: path.join(OUT, 'c1-dialog-vi.png') });
  await pp.locator('.langs button[data-l=en]').click(); await pp.waitForTimeout(300);
  ok((await pp.locator('.dlg h2').innerText()) === 'Welcome to Video Download', 'đổi EN: tiêu đề hộp thoại');
  ok((await pp.locator('.hint').innerText()) === 'Tick the box to continue.', 'đổi EN: gợi ý');
  await pp.screenshot({ path: path.join(OUT, 'c2-dialog-en.png') });
  await pp.locator('label.chk').click(); await pp.waitForTimeout(100);
  ok(await pp.locator('#go').isEnabled(), 'tích xong -> nút Xong mở');
  await pp.locator('#go').click();
  let fin = null;
  for (let i = 0; i < 60; i++) { await pp.waitForTimeout(250); const ts = await pp.evaluate(async (tabId) => (await chrome.runtime.sendMessage({ t: 'popup-state', tabId })).tasks.map((t) => [t.status, t.msg]), tabId); const l = ts[ts.length - 1]; if (l && (l[0] === 'done' || l[0] === 'error')) { fin = l; break; } }
  ok(fin && fin[0] === 'done', 'sau khi đồng ý tải tiếp và xong: ' + JSON.stringify(fin));
  const sto = await sw.evaluate(() => chrome.storage.local.get(['vd_consent', 'vd_lang'])); ok(sto.vd_consent && sto.vd_consent.v === 1 && sto.vd_lang === 'en', 'lưu cục bộ: ' + JSON.stringify(sto));
  await pp.waitForTimeout(600);
  const tabD = await pp.locator('#tab-d').innerText(); ok(/Downloads/.test(tabD), 'popup tiếng Anh: tab = ' + tabD.replace(/\n/g, ' '));
  const msg = await pp.locator('main').innerText(); console.log('MAIN(en):', msg.replace(/\n/g, ' | ').slice(0, 160));
  await pp.screenshot({ path: path.join(OUT, 'c3-popup-en.png'), fullPage: true });
  await pp.locator('.lc button[data-l=vi]').click(); await pp.waitForTimeout(300);
  ok(/Tải xuống/.test(await pp.locator('#tab-d').innerText()), 'đổi lại VI: tab = Tải xuống');
  const gate2 = await pp.evaluate(async (tabId) => { const st = await chrome.runtime.sendMessage({ t: 'popup-state', tabId }); return (await chrome.runtime.sendMessage({ t: 'start', tabId, sourceId: st.sources[0].id, pageDur: 0 })).needConsent || false; }, tabId);
  ok(gate2 === false, 'đã đồng ý -> không hỏi lại');
  for (const pth of ['ui/terms.html', 'ui/about.html']) { const tp = await ctx.newPage(); await tp.goto(`chrome-extension://${id}/${pth}`); await tp.waitForTimeout(400); const vis = await tp.evaluate(() => [...document.querySelectorAll('section[data-lang]')].filter((e) => !e.hidden).map((e) => e.lang)); ok(vis.length === 1, pth + ' hiện đúng 1 ngôn ngữ: ' + vis); await tp.locator('.lc button[data-l=en]').click(); await tp.waitForTimeout(200); ok((await tp.evaluate(() => document.querySelector('section[data-lang=en]').hidden)) === false, pth + ' đổi EN'); await tp.screenshot({ path: path.join(D, 'c4-' + pth.split('/')[1] + '.png') }); await tp.close(); }
  await ctx.close(); srv.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

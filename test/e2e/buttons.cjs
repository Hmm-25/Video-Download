// Nút tải nổi: mỗi video đang hiện có một nút riêng, nút bám theo video khi cuộn, bấm từng nút tải đúng video đó.
// Chạy: LC_ALL=C.UTF-8 node test/e2e/buttons.cjs
const { chromium } = require(process.env.PW || '/opt/node-tools/node_modules/playwright-core');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const EXT = path.resolve(__dirname, '../..');
const A = require('crypto').randomBytes(6 * 1048576), B = require('crypto').randomBytes(7 * 1048576);
const srv = http.createServer((q, r) => {
  const u = q.url.split('?')[0];
  if (u === '/page.html') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<body style="margin:0;height:2600px"><video id=a src="/a.mp4" preload="metadata" style="display:block;width:480px;height:270px;margin:20px"></video><video id=b src="/b.mp4" preload="metadata" style="display:block;width:480px;height:270px;margin:20px"></video><video id=tiny src="/a.mp4" style="display:block;width:100px;height:60px"></video><div style="height:900px"></div><video id=c src="/b.mp4" preload="metadata" style="display:block;width:480px;height:270px;margin:20px"></video>'); }
  const D = u === '/a.mp4' ? A : u === '/b.mp4' ? B : null; if (!D) { r.writeHead(404); return r.end(); }
  const rg = q.headers.range; let a = 0, e = D.length - 1, code = 200;
  if (rg) { const x = /bytes=(\d+)-(\d*)/.exec(rg); a = +x[1]; e = x[2] ? Math.min(+x[2], e) : e; code = 206; }
  const h = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': e - a + 1 }; if (code === 206) h['content-range'] = `bytes ${a}-${e}/${D.length}`;
  r.writeHead(code, h); r.end(D.subarray(a, e + 1));
}).listen(8202);
const res = []; const rec = (n, ok, i) => { res.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (i ? ' — ' + i : '')); };
(async () => {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'vdb-'));
  const ctx = await chromium.launchPersistentContext(prof, { headless: false, viewport: { width: 700, height: 900 }, args: ['--headless=new', '--disable-extensions-except=' + EXT, '--load-extension=' + EXT, '--no-sandbox', '--host-resolver-rules=MAP media.example.com 127.0.0.1'] });
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker'); const id = sw.url().split('/')[2];
  await sw.evaluate(() => chrome.storage.local.set({ vd_consent: { v: 1, at: 1 }, vd_lang: 'vi' }));
  const pg = await ctx.newPage(); await pg.goto('http://media.example.com:8202/page.html'); await pg.waitForTimeout(3000);
  // Shadow DOM của content script là 'closed': đọc qua CDP (DOM.getDocument pierce) để lấy các nút .btn đang hiện và hộp của chúng.
  const cdp = await ctx.newCDPSession(pg);
  const info = async () => {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const btns = []; const walk = (n) => { if (n.attributes && n.attributes.includes('btn') && n.nodeName === 'BUTTON') btns.push(n.nodeId); (n.children || []).forEach(walk); (n.shadowRoots || []).forEach(walk); if (n.contentDocument) walk(n.contentDocument); };
    walk(root);
    const pos = [];
    for (const id of btns) { try { const { model } = await cdp.send('DOM.getBoxModel', { nodeId: id }); const q = model.border; pos.push({ top: Math.round(q[1]), right: Math.round(q[2]) }); } catch { /* display:none */ } }
    pos.sort((x, y) => x.top - y.top);
    const vr = await pg.evaluate(() => { const f = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return { top: r.top, right: r.right }; }; return { a: f('a'), b: f('b') }; });
    return { n: pos.length, pos, a: vr.a, b: vr.b };
  };
  let i0 = await info();
  rec('hai video lớn đang hiện → hai nút (video nhỏ 100x60 bị bỏ qua, video ở xa chưa hiện)', i0.n === 2, JSON.stringify(i0.pos));
  rec('nút nằm ở góc trên phải của từng video', i0.n === 2 && Math.abs(i0.pos[0].top - (i0.a.top + 8)) <= 3 && Math.abs(i0.pos[0].right - (i0.a.right - 8)) <= 3 && Math.abs(i0.pos[1].top - (i0.b.top + 8)) <= 3);
  await pg.evaluate(() => scrollTo(0, 120)); await pg.waitForTimeout(150);
  const i1 = await info();
  rec('cuộn 120 px: nút bám theo video ngay (không chờ vòng quét)', i1.n === 2 && Math.abs(i1.pos[0].top - (Math.max(i1.a.top, 0) + 8)) <= 3 && Math.abs(i1.pos[1].top - (i1.b.top + 8)) <= 3, JSON.stringify(i1.pos) + ' a.top=' + Math.round(i1.a.top) + ' b.top=' + Math.round(i1.b.top) + ' (video a bị cuộn lên một phần: nút giữ ở mép trên khung nhìn)');
  await pg.evaluate(() => scrollTo(0, 1250)); await pg.waitForTimeout(900);
  const i2 = await info(); rec('cuộn tới video thứ ba: chỉ nút của video đang thấy', i2.n === 1, JSON.stringify(i2.pos));
  await pg.evaluate(() => scrollTo(0, 0)); await pg.waitForTimeout(900);
  // bấm lần lượt từng nút
  const click = async (k) => { const p = (await info()).pos[k]; await pg.mouse.click(p.right - 13, p.top + 13); };
  await click(0); await pg.waitForTimeout(1200); await click(1); await pg.waitForTimeout(1500);
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'http://media.example.com:8202/*' }))[0].id);
  const pop = await ctx.newPage(); await pop.goto(`chrome-extension://${id}/ui/popup.html?tab=${tabId}`);
  let tasks = []; for (let i = 0; i < 40; i++) { tasks = (await pop.evaluate((t) => chrome.runtime.sendMessage({ t: 'popup-state', tabId: t }), tabId)).tasks.filter((t) => t.tabId === tabId); if (tasks.length >= 2 && tasks.every((t) => t.status === 'done' || t.status === 'error')) break; await pop.waitForTimeout(500); }
  rec('hai nút → hai tác vụ riêng, cả hai hoàn tất', tasks.length === 2 && tasks.every((t) => t.status === 'done'), tasks.map((t) => `${t.status}:${t.loaded}`).join(' '));
  rec('mỗi tác vụ tải đúng video của nút (6 MB và 7 MB)', tasks.length === 2 && tasks.map((t) => t.loaded).sort().join() === [A.length, B.length].sort().join(), tasks.map((t) => t.loaded).join());
  const bad = res.filter((v) => !v).length; console.log(`\n${res.length - bad}/${res.length} đạt`);
  await ctx.close(); srv.close(); fs.rmSync(prof, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

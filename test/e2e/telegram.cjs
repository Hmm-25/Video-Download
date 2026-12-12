// Telegram Web giả lập (mock.html): tải 1 tệp, tải tất cả, chống trùng, chặn lệch thời lượng, nút sao chép lỗi. Chạy: LC_ALL=C.UTF-8 node test/e2e/telegram.cjs  (LANGV=en để thử bản tiếng Anh; NOCONSENT=1: chưa đồng ý điều khoản)
const { chromium } = require(process.env.PW || '/opt/node-tools/node_modules/playwright-core');
const fs = require('fs'), path = require('path');
let hung = false;
const OUT = require('fs').mkdtempSync(require('os').tmpdir() + '/vdt-'); // hồ sơ trình duyệt + ảnh chụp tạm; xóa tay khi xong
const D = __dirname, EXT = path.resolve(D, '../..');
(async () => {
  const ctx = await chromium.launchPersistentContext(path.join(OUT, 'prof'), { headless: false, args: ['--headless=new', '--disable-extensions-except=' + EXT, '--load-extension=' + EXT, '--no-sandbox'], viewport: { width: 420, height: 800 }, hasTouch: true, isMobile: false });
  { const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker'); if (!process.env.NOCONSENT) await sw.evaluate((lg) => chrome.storage.local.set({ vd_consent: { v: 1, at: 1 }, vd_lang: lg }), process.env.LANGV || 'vi'); else await sw.evaluate(() => chrome.storage.local.clear()); }
  await ctx.route('https://web.telegram.org/**', async (route) => {
    const u = new URL(route.request().url()); let f, type;
    if (u.pathname === '/k/stream/2' && !hung && route.request().headers()['range'] === 'bytes=0-2097151') { hung = true; console.log('HANG first request of stream/2'); await new Promise((r) => setTimeout(r, 14000)); return route.abort().catch(() => {}); }
    if (u.pathname.startsWith('/k/stream/')) { f = path.join(D, 'm' + u.pathname.split('/').pop() + '.mp4'); type = 'video/mp4'; }
    else if (u.pathname === '/p1.jpg') { f = path.join(D, 'p1.jpg'); type = 'image/jpeg'; }
    else { f = path.join(D, 'mock.html'); type = 'text/html'; }
    const b = fs.readFileSync(f); const rg = route.request().headers()['range'];
    if (rg) { const m = /bytes=(\d+)-(\d*)/.exec(rg); const a = +m[1], e = m[2] ? Math.min(+m[2], b.length - 1) : b.length - 1; return route.fulfill({ status: 206, headers: { 'content-type': type, 'content-range': `bytes ${a}-${e}/${b.length}`, 'accept-ranges': 'bytes' }, body: b.subarray(a, e + 1) }); }
    route.fulfill({ status: 200, headers: { 'content-type': type, 'accept-ranges': 'bytes' }, body: b });
  });
  ctx.on('page', (p) => { p.on('framenavigated', (f) => { if (/save\.html/.test(f.url())) console.log('SAVE', decodeURIComponent(f.url()).slice(-160)); }); });
  const pg = await ctx.newPage();
  pg.on('console', (m) => { if (/vdtg|error/i.test(m.text())) console.log('PAGE:', m.text().slice(0, 200)); });
  pg.on('pageerror', (e) => console.log('PAGEERR', e.message));
  await pg.goto('https://web.telegram.org/k/#@test');
  await pg.waitForSelector('#vdtg-root', { timeout: 10000 });
  const rect = () => pg.evaluate(() => { const r = document.getElementById('vdtg-root').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), document.getElementById('vdtg-root').className]; });
  console.log('initial', await rect());
  // kéo thả
  const h = await pg.evaluate(() => { const r = document.querySelector('.vdtg-head').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await pg.mouse.move(h[0], h[1]); await pg.mouse.down(); await pg.mouse.move(h[0] - 100, h[1] + 300, { steps: 8 }); await pg.mouse.up();
  const r2 = await rect(); console.log('after drag', r2);
  await pg.reload(); await pg.waitForSelector('#vdtg-root'); console.log('after reload', await rect());
  // kéo ra ngoài màn hình: phải bị kẹp
  const h2 = await pg.evaluate(() => { const r = document.querySelector('.vdtg-head').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await pg.mouse.move(h2[0], h2[1]); await pg.mouse.down(); await pg.mouse.move(-500, 2000, { steps: 5 }); await pg.mouse.up();
  console.log('clamped', await rect());
  // chạm nhẹ để mở rộng
  const h3 = await pg.evaluate(() => { const r = document.querySelector('.vdtg-head').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await pg.mouse.click(h3[0], h3[1]);
  console.log('expanded', await rect());
  // đưa bảng lên đầu để không che nút
  const rows = () => pg.evaluate(() => [...document.querySelectorAll('.vdtg-qi')].map((r) => r.innerText.replace(/\n/g, ' | ')).reverse());
  const wait = async (fn, ms) => { const e = Date.now() + ms; while (Date.now() < e) { if (await fn()) return true; await pg.waitForTimeout(400); } return false; };
  console.log('switches', await pg.evaluate(() => [...document.querySelectorAll('.vdtg-opt')].map((n) => { const r = n.querySelector('.vdtg-sw').getBoundingClientRect(); return [Math.round(r.width), n.getAttribute('aria-checked')]; })));
  await pg.evaluate(() => document.querySelectorAll('.vdtg-opt')[3].click());
  console.log('after toggle byChat', await pg.evaluate(() => document.querySelectorAll('.vdtg-opt')[3].getAttribute('aria-checked') + ' ' + localStorage.getItem('vd_tg_prefs')));
  await pg.evaluate(() => document.querySelectorAll('.vdtg-opt')[3].click());
  // 1) nút trên tin nhắn 101
  await pg.evaluate(() => document.querySelector('.bubble[data-mid="101"] .vdtg-ib').click());
  const ok1 = await wait(async () => (await rows()).some((r) => /Xong/.test(r)), 40000);
  console.log('single done:', ok1, await rows());
  // 2) tải tất cả
  await pg.evaluate(() => [...document.querySelectorAll('.vdtg-btn')].find((b) => /tất cả|all in chat/i.test(b.textContent)).click());
  await wait(async () => { const r = await rows(); return r.length >= 5 && !r.some((x) => /Chờ|Đang|Thử lại|Waiting|Getting|Retry|Downloading/.test(x.replace(/Đã tải/, ''))); }, 90000);
  console.log('status:', await pg.evaluate(() => document.querySelector('.vdtg-status').textContent));
  console.log('summary:', await pg.evaluate(() => document.querySelector('.vdtg-sum').textContent));
  for (const r of await rows()) console.log('ROW', r);
  await pg.screenshot({ path: path.join(OUT, 'tg-panel.png') });
  await pg.evaluate(() => { window.__clip = ''; navigator.clipboard.writeText = (t) => { window.__clip = t; return Promise.resolve(); }; });
  const nb = await pg.locator('.vdtg-cp').count(); console.log('COPYBTN', nb);
  if (nb) { await pg.locator('.vdtg-cp').first().click(); await pg.waitForTimeout(500); console.log('REPORT\n' + await pg.evaluate(() => window.__clip)); }
  console.log('viewer left?', await pg.evaluate(() => !!document.querySelector('.media-viewer-whole'))); console.log('html', await pg.evaluate(() => document.documentElement.className));
  await wait(async () => !(await pg.evaluate(() => document.documentElement.className)), 15000);
  console.log('html after:', JSON.stringify(await pg.evaluate(() => document.documentElement.className)), await pg.evaluate(() => document.querySelector('.vdtg-status').textContent));
  await pg.screenshot({ path: path.join(OUT, 'shot.png') });
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });

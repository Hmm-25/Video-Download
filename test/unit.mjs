// Kiểm thử đơn vị (Node >= 18, không cần trình duyệt): node test/unit.mjs
// sources.js/storage.js chạm vào chrome.* khi nạp: dùng bản giả tối thiểu (không thực thi gì).
const noop = () => {}, ev = { addListener: noop, removeListener: noop };
globalThis.chrome = { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: ev }, runtime: { getURL: (p) => 'chrome-extension://x/' + p, onMessage: ev, id: 'x' }, tabs: { onRemoved: ev, onUpdated: ev, query: async () => [] }, action: { setBadgeText: noop, setBadgeBackgroundColor: noop }, webRequest: {}, declarativeNetRequest: {} };
const { isSafeUrl, safeName, friendlyError, refererValue, HttpError, UserError } = await import('../background/util.js');
const { backoffDelay, parseRetryAfter, classify, RetryBudget, withRetry, breaker } = await import('../background/retry.js');
const sched = await import('../background/sched.js');
const { parsePlaylist, toItems } = await import('../background/hls.js');
const { parseXml } = await import('../background/dash.js');
const { extractMediaUrls } = await import('../background/sources.js');

let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; } catch (e) { fail++; console.log('FAIL', name, '-', e.message); } };
const eq = (a, b, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} nhận ${JSON.stringify(a)}, cần ${JSON.stringify(b)}`); };
const ok = (c, m = 'điều kiện sai') => { if (!c) throw new Error(m); };

// ---- isSafeUrl ----
for (const u of ['https://example.com/a.mp4', 'http://cdn.example.co.uk:8080/x?y=1', 'https://8.8.8.8/x', 'https://[2606:4700::1111]/x'])
  await t('safe ' + u, () => ok(isSafeUrl(u)));
for (const u of ['http://localhost/x', 'http://127.0.0.1/x', 'http://2130706433/x', 'http://0x7f.0.0.1/x', 'http://[::1]/x', 'http://[::ffff:127.0.0.1]/x', 'http://[::ffff:7f00:1]/x',
  'http://10.0.0.1/', 'http://192.168.1.1/', 'http://172.16.0.1/', 'http://169.254.169.254/latest', 'http://100.64.0.1/', 'http://[fe80::1]/', 'http://[fc00::1]/',
  'http://intranet/x', 'http://foo.local/x', 'http://foo.internal/x', 'http://localhost./x', 'http://user:pw@example.com/', 'file:///etc/passwd', 'ftp://example.com/x',
  'javascript:alert(1)', 'data:text/html,x', 'blob:https://example.com/abc', 'http://0.0.0.0/', 'http://[::]/', 'http://[64:ff9b::7f00:1]/', 'http://[2002:7f00:1::]/', '', 'not a url', 'http://a b/'])
  await t('unsafe ' + u, () => ok(!isSafeUrl(u)));

// ---- safeName ----
await t('safeName cơ bản', () => eq(safeName('a/b\\c:d*e?f"g<h>i|j'), 'a b c d e f g h i j'));
await t('safeName rỗng', () => eq(safeName('...'), 'video'));
await t('safeName tên Windows', () => eq(safeName('CON'), '_CON'));
await t('safeName cắt 100 ký tự', () => ok(Array.from(safeName('x'.repeat(300))).length === 100));
await t('safeName không kết thúc bằng dấu chấm/khoảng trắng sau khi cắt', () => { const n = safeName('a'.repeat(99) + '. bcd'); ok(!/[. ]$/.test(n), JSON.stringify(n)); });
await t('safeName emoji không cắt đôi', () => { const n = safeName('😀'.repeat(150)); ok(!/[\ud800-\udbff]$/.test(n) && Array.from(n).length === 100); });
await t('safeName ký tự điều khiển', () => eq(safeName('a\u0000b‮c'), 'a bc'));
await t('safeName tiếng Việt giữ nguyên', () => eq(safeName('Bài hát đẹp'), 'Bài hát đẹp'));

// ---- friendlyError / referer ----
await t('friendlyError 403', () => ok(/403/.test(friendlyError(new HttpError(403)))));
await t('friendlyError 429', () => ok(/429/.test(friendlyError(new HttpError(429)))));
await t('friendlyError abort', () => eq(friendlyError(new DOMException('x', 'AbortError')), 'Đã hủy.'));
await t('friendlyError UserError', () => eq(friendlyError(new UserError('abc')), 'abc'));
await t('referer cùng origin bỏ hash/tài khoản', () => eq(refererValue('https://a.com/p?q=1#frag', 'https://a.com/v.mp4'), 'https://a.com/p?q=1'));
await t('referer khác origin chỉ origin', () => eq(refererValue('https://a.com/p?q=1', 'https://b.com/v.mp4'), 'https://a.com/'));
await t('referer lỗi → rỗng', () => eq(refererValue('xx', 'yy'), ''));

// ---- retry ----
await t('backoff trong khoảng', () => { for (let a = 0; a < 12; a++) { const d = backoffDelay(a, { rand: () => 0.999 }); ok(d >= 0 && d <= 30000); } });
await t('Retry-After số giây', () => eq(parseRetryAfter('5', 0), 5000));
await t('Retry-After chặn trên', () => eq(parseRetryAfter('99999', 0), 120000));
await t('Retry-After ngày HTTP quá khứ', () => eq(parseRetryAfter('Wed, 21 Oct 2015 07:28:00 GMT', Date.now()), 0));
await t('Retry-After rác', () => eq(parseRetryAfter('abc', 0), 0));
await t('classify 404 không thử lại', () => eq(classify(new HttpError(404)).retry, false));
await t('classify 503 thử lại', () => eq(classify(new HttpError(503)).retry, true));
await t('classify 403 tối đa 2', () => eq(classify(new HttpError(403)).max, 2));
await t('classify UserError', () => eq(classify(new UserError('x')).retry, false));
await t('withRetry thành công sau lỗi tạm', async () => { breaker.reset(); let n = 0; const r = await withRetry(async () => { if (++n < 3) throw new HttpError(500); return 'ok'; }, null, 5, { rand: () => 0 }); eq([r, n], ['ok', 3]); });
await t('withRetry không thử lại 404', async () => { let n = 0; try { await withRetry(async () => { n++; throw new HttpError(404); }, null, 5); } catch { /* đúng */ } eq(n, 1); });
await t('withRetry hết ngân sách', async () => { breaker.reset(); const b = new RetryBudget(2); let n = 0; try { await withRetry(async () => { n++; throw new HttpError(500); }, null, 10, { budget: b, rand: () => 0 }); } catch (e) { ok(/Quá nhiều lần/.test(e.message)); } eq(n, 3); });
await t('withRetry hủy giữa chừng', async () => { breaker.reset(); const c = new AbortController(); setTimeout(() => c.abort(), 20); const t0 = Date.now(); try { await withRetry(async () => { throw new HttpError(500, 5000); }, c.signal, 5, { rand: () => 0 }); ok(false, 'phải ném'); } catch (e) { eq(e.name, 'AbortError'); } ok(Date.now() - t0 < 1000); });

// ---- scheduler ----
await t('sched giới hạn số tác vụ, FIFO, ưu tiên resume', async () => {
  sched.configure({ maxTasks: 2 });
  const order = [], rel = {};
  const go = (id, p) => sched.acquireSlot(id, { priority: p }).then((r) => { order.push(id); rel[id] = r; });
  await go('a', 1); await go('b', 1);
  const pc = go('c', 1), pd = go('d', 0);
  await new Promise((r) => setTimeout(r, 10));
  eq(sched.stats().running, 2); eq(sched.queuePosition('d'), 1); eq(sched.queuePosition('c'), 2);
  rel.a(); await pd; rel.b(); await pc;
  eq(order, ['a', 'b', 'd', 'c']);
  rel.c(); rel.d(); eq(sched.stats().running, 0);
});
await t('sched hủy khi đang xếp hàng', async () => {
  sched.configure({ maxTasks: 1 });
  const r1 = await sched.acquireSlot('x'); const c = new AbortController();
  const p = sched.acquireSlot('y', { signal: c.signal }); c.abort();
  try { await p; ok(false); } catch (e) { eq(e.name, 'AbortError'); }
  eq(sched.stats().queued, 0); r1(); sched.configure({ maxTasks: 3 });
});
await t('sched release hai lần không làm hỏng', async () => { sched.configure({ maxTasks: 1 }); const r = await sched.acquireSlot('z'); r(); r(); eq(sched.stats().running, 0); sched.configure({ maxTasks: 3 }); });
await t('sched max-min fairness', () => {
  sched.configure({ maxConns: 12 });
  const l = [sched.join('p', () => 2), sched.join('q', () => 16), sched.join('r', () => 16)];
  eq([sched.allowed('p'), sched.allowed('q'), sched.allowed('r')], [2, 5, 5]); l.forEach((f) => f());
});
await t('sched khi tổng nhu cầu < ngân sách', () => { sched.configure({ maxConns: 24 }); const l = [sched.join('p', () => 3), sched.join('q', () => 4)]; eq([sched.allowed('p'), sched.allowed('q')], [3, 4]); l.forEach((f) => f()); });

// ---- HLS ----
const media = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:7\n#EXTINF:6.0,\nseg1.ts\n#EXTINF:5.5,\nhttps://cdn.example.com/seg2.ts?x=1\n#EXT-X-ENDLIST\n';
await t('HLS media cơ bản', () => { const p = parsePlaylist(media, 'https://a.com/p/index.m3u8'); ok(p.media); eq(p.media.segs.length, 2); eq(p.media.segs[0].u, 'https://a.com/p/seg1.ts'); eq(p.media.segs[1].u, 'https://cdn.example.com/seg2.ts?x=1'); eq(p.media.segs[0].seq, 7); ok(p.media.endlist); });
await t('HLS live (không ENDLIST)', () => ok(!parsePlaylist(media.replace('#EXT-X-ENDLIST\n', ''), 'https://a.com/x.m3u8').media.endlist));
await t('HLS DRM SAMPLE-AES được đánh dấu', () => ok(parsePlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="k"\n#EXTINF:1,\na.ts\n#EXT-X-ENDLIST', 'https://a.com/x.m3u8').media.drm));
await t('HLS AES-128 có khóa', () => { const m = parsePlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k.key",IV=0x00000000000000000000000000000001\n#EXTINF:1,\na.ts\n#EXT-X-ENDLIST', 'https://a.com/d/x.m3u8').media; ok(!m.drm); eq(m.segs[0].key.uri, 'https://a.com/d/k.key'); });
await t('HLS master chọn các luồng', () => { const p = parsePlaylist('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720\nhd.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=300000,RESOLUTION=640x360\nsd.m3u8\n', 'https://a.com/m.m3u8'); ok(p.master && p.master.variants.length === 2); eq(p.master.variants[p.master.best].url, 'https://a.com/hd.m3u8'); });
await t('HLS không phải playlist', () => { try { parsePlaylist('<html>', 'https://a.com/x'); ok(false, 'phải ném'); } catch (e) { eq(e.name, 'UserError'); } });
await t('HLS BOM + CRLF', () => ok(parsePlaylist('﻿' + media.replace(/\n/g, '\r\n'), 'https://a.com/x.m3u8').media.segs.length === 2));
await t('HLS EXT-X-MAP tạo mục init một lần', () => { const m = parsePlaylist('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:1,\na.m4s\n#EXTINF:1,\nb.m4s\n#EXT-X-ENDLIST', 'https://a.com/x.m3u8').media; const it = toItems(m.segs); eq(it.filter((x) => x.init).length, 1); eq(it.length, 3); });
await t('HLS BYTERANGE cộng dồn offset', () => { const m = parsePlaylist('#EXTM3U\n#EXTINF:1,\n#EXT-X-BYTERANGE:100@0\na.ts\n#EXTINF:1,\n#EXT-X-BYTERANGE:50\na.ts\n#EXT-X-ENDLIST', 'https://a.com/x.m3u8').media; ok(m.segs[1].br, 'thiếu br'); });

// ---- XML nhỏ (MPD) ----
await t('XML thuộc tính + CDATA + thực thể', () => { const r = parseXml('<?xml version="1.0"?><MPD a="1" b=\'x&amp;y\'><BaseURL><![CDATA[http://a/b?c=1&d=2]]></BaseURL><P/></MPD>'); eq(r.name, 'MPD'); eq(r.attrs.b, 'x&y'); eq(r.kids.length, 2); ok(/c=1&d=2/.test(r.kids[0].text), r.kids[0].text); });
await t('XML xóa tiền tố namespace', () => eq(parseXml('<x:MPD xmlns:x="u"><x:Period/></x:MPD>').kids[0].name, 'Period'));
await t('XML quá lớn bị chặn', () => { try { parseXml('<a>' + '<b/>'.repeat(210000) + '</a>'); ok(false, 'phải ném'); } catch (e) { eq(e.name, 'UserError'); } });
await t('XML rỗng', () => eq(parseXml(''), null));

// ---- trích URL media trong văn bản/JSON ----
await t('extractMediaUrls bắt .m3u8/.mp4, bỏ trùng, giải escape', () => {
  const u = extractMediaUrls('x "https:\\/\\/cdn.a.com\\/v\\/index.m3u8?t=1" y src="//cdn.a.com/b.mp4" again https://cdn.a.com/b.mp4', 'https://page.com/');
  const s = JSON.stringify(u); ok(/index\.m3u8\?t=1/.test(s) && /b\.mp4/.test(s), s);
});
await t('extractMediaUrls bỏ URL nội bộ', () => { const u = extractMediaUrls('"http://127.0.0.1/a.mp4" "http://192.168.0.2/b.m3u8"', 'https://page.com/'); eq(u.length, 0, JSON.stringify(u)); });

// ---- tệp i18n cho MAIN world phải giống hệt bản chính ----
await t('content/tg/i18n-main.js giống hệt content/i18n.js', async () => { const fs = await import('node:fs'); ok(fs.readFileSync(new URL('../content/i18n.js', import.meta.url), 'utf8') === fs.readFileSync(new URL('../content/tg/i18n-main.js', import.meta.url), 'utf8')); });
await t('manifest.json và manifest.firefox.json cùng version, không còn nhãn beta', async () => { const fs = await import('node:fs'); const a = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')), b = JSON.parse(fs.readFileSync(new URL('../manifest.firefox.json', import.meta.url), 'utf8')); eq(a.version, b.version); ok(!/beta/i.test(a.name + b.name + (a.version_name || ''))); });
await t('mọi tệp JS trong tiện ích không lỗi cú pháp', async () => { const fs = await import('node:fs'), cp = await import('node:child_process'); const root = new URL('..', import.meta.url).pathname; const files = []; for (const d of ['background', 'content', 'content/tg', 'ui']) for (const f of fs.readdirSync(root + d)) if (f.endsWith('.js')) files.push(root + d + '/' + f); for (const f of files) { const esm = f.includes('/background/'); const r = cp.spawnSync(process.execPath, esm ? ['--input-type=module', '--check'] : ['--check', f], { input: esm ? fs.readFileSync(f) : undefined, encoding: 'utf8' }); ok(r.status === 0, f + ': ' + (r.stderr || '').split('\n').slice(0, 3).join(' ')); } });

console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);

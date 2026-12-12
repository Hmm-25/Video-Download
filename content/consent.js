// Hộp thoại xác nhận ở lần tải đầu tiên: chọn ngôn ngữ + đồng ý điều khoản (bắt buộc) + liên kết Discord.
// Dùng trong trang (content script), popup và cầu nối Telegram. Nội dung nguồn tiếng Việt, dịch bằng VDI18N.
(() => {
  if (globalThis.VDConsent) return;
  const DISCORD = 'https://discord.gg/Q4b7mEyHD8';
  const send = (m) => new Promise((res) => { try { chrome.runtime.sendMessage(m, (r) => res(chrome.runtime.lastError ? null : r)); } catch { res(null); } });
  const CSS = `
    :host{all:initial}
    *{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
    .scrim{position:fixed;inset:0;background:rgba(10,14,20,.6);display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto}
    .dlg{--bg:#fff;--ink:#172230;--mut:#5d6b7c;--line:#dbe1e9;--acc:#1f86e6;--accink:#fff;--warn:#b3261e;background:var(--bg);color:var(--ink);width:min(100%,400px);border-radius:16px;padding:20px 18px 16px;box-shadow:0 12px 40px rgba(0,0,0,.4);font-size:14px;line-height:1.5;max-height:100%;overflow:auto}
    @media (prefers-color-scheme:dark){.dlg{--bg:#1b212a;--ink:#e8edf3;--mut:#9aa8b8;--line:#2b3440;--acc:#4aa0f2;--accink:#08121d;--warn:#ff8a80}}
    h2{margin:0 0 4px;font-size:17px}.sub{margin:0 0 12px;color:var(--mut);font-size:13px}
    .lab{font-size:12px;font-weight:600;color:var(--mut);margin:0 0 6px}
    .langs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}
    .langs button{font:inherit;font-weight:700;border:2px solid var(--line);background:transparent;color:var(--ink);border-radius:12px;padding:10px 8px;cursor:pointer}
    .langs button[aria-pressed=true]{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 14%,transparent)}
    .sum{border:1px solid var(--line);border-radius:10px;padding:10px 12px;font-size:13px;color:var(--mut);max-height:130px;overflow:auto;margin-bottom:12px}
    .sum b{color:var(--ink)}
    label.chk{display:flex;gap:10px;align-items:flex-start;cursor:pointer;margin:8px 0}
    label.chk input{position:absolute;opacity:0;width:1px;height:1px}
    .box{flex:none;width:22px;height:22px;border-radius:6px;border:2px solid var(--mut);display:grid;place-items:center;margin-top:1px}
    input:checked+.box{background:var(--acc);border-color:var(--acc)}
    input:checked+.box::after{content:"";width:6px;height:11px;border:solid var(--accink);border-width:0 2.5px 2.5px 0;transform:rotate(45deg) translate(-1px,-1px)}
    input:focus-visible+.box,button:focus-visible,a:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
    a{color:var(--acc);text-underline-offset:3px}.req{color:var(--warn);font-weight:700}
    .dc{margin:8px 0 0}.hint{min-height:18px;margin:6px 0 0;font-size:12px;color:var(--warn)}
    .go{font:inherit;font-weight:700;width:100%;margin-top:10px;padding:12px;border:0;border-radius:12px;background:var(--acc);color:var(--accink);cursor:pointer}
    .go[disabled]{opacity:.4;cursor:not-allowed}
    .later{display:block;margin:10px auto 0;background:none;border:0;color:var(--mut);font:inherit;font-size:13px;cursor:pointer;padding:6px}`;
  const HTML = `<style>${CSS}</style><div class="scrim"><div class="dlg" role="dialog" aria-modal="true" aria-labelledby="t">
    <h2 id="t">Chào mừng đến Video Download</h2><p class="sub">Chọn ngôn ngữ và xác nhận để bắt đầu tải.</p>
    <p class="lab">Ngôn ngữ</p><div class="langs"><button type="button" data-l="vi">🇻🇳 VI</button><button type="button" data-l="en">🇬🇧 EN</button></div>
    <div class="sum"><b>Tóm tắt:</b> Miễn phí; được sao chép, sửa và đăng lại công khai nếu ghi rõ nguồn (tác giả latervipro và liên kết dự án gốc); chỉ tải nội dung bạn có quyền tải; không vượt DRM; xử lý trên máy bạn, không tài khoản, không quảng cáo.</div>
    <label class="chk"><input type="checkbox" id="ag"><span class="box"></span><span>Tôi đã đọc và đồng ý với <a href="#" id="tl">điều khoản sử dụng</a> <span class="req">*</span></span></label>
    <p class="dc"><a href="${DISCORD}" target="_blank" rel="noopener noreferrer">Tham gia cộng đồng Discord</a></p>
    <p class="hint" id="hint"></p><button type="button" class="go" id="go" disabled>Xong, bắt đầu tải</button>
    <button type="button" class="later" id="later">Để sau</button></div></div>`;
  let pending = null;
  function open() {
    if (pending) return pending;
    pending = new Promise((resolve) => {
      const host = document.createElement('div');
      host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647';
      const sh = host.attachShadow({ mode: 'closed' });
      sh.innerHTML = HTML;
      const $ = (s) => sh.querySelector(s);
      const V = globalThis.VDI18N;
      if (V) V.watch(sh);
      const mark = () => sh.querySelectorAll('.langs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.l === (V ? V.lang : 'vi'))));
      const sync = () => { const ok = $('#ag').checked; $('#go').disabled = !ok; $('#hint').textContent = ok ? '' : 'Cần tích đồng ý để tiếp tục.'; };
      mark(); sync();
      if (V) V.onChange(mark);
      sh.querySelectorAll('.langs button').forEach((b) => b.addEventListener('click', () => { if (V) V.save(b.dataset.l); mark(); }));
      $('#ag').addEventListener('change', sync);
      $('#tl').addEventListener('click', (e) => { e.preventDefault(); send({ t: 'open-page', page: 'terms' }); });
      const close = (ok) => { host.remove(); document.removeEventListener('keydown', key, true); pending = null; resolve(ok); };
      const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(false); } };
      document.addEventListener('keydown', key, true);
      $('#later').addEventListener('click', () => close(false));
      $('#go').addEventListener('click', async () => {
        const r = await send({ t: 'consent-set', agree: true, lang: V ? V.lang : undefined });
        close(!!(r && r.ok));
      });
      (document.fullscreenElement || document.documentElement).appendChild(host);
      $('#ag').focus();
    });
    return pending;
  }
  async function ensure() {
    const r = await send({ t: 'consent-get' });
    if (r && r.accepted) return true;
    return open();
  }
  globalThis.VDConsent = { open, ensure, DISCORD };
})();

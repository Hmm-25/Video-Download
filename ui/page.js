(() => {
  const set = (l) => {
    document.documentElement.lang = l;
    document.querySelectorAll('[data-lang]').forEach((e) => { e.hidden = e.dataset.lang !== l; });
    document.querySelectorAll('.lc button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.l === l)));
    const t = document.querySelector('meta[name=vd-title-' + l + ']'); if (t) document.title = t.content;
  };
  document.querySelectorAll('.ver').forEach((e) => { e.textContent = 'v' + (chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version); });
  VDI18N.init(set); VDI18N.onChange(set);
  document.querySelectorAll('.lc button').forEach((b) => b.addEventListener('click', () => VDI18N.save(b.dataset.l)));
})();

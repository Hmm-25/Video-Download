// Lưu trữ: cài đặt, trạng thái phiên, lịch sử (đã lọc), và tệp tạm OPFS.

const hasSession = !!(chrome.storage && chrome.storage.session);
const memSession = new Map();

export const session = {
  async get(key) {
    if (!hasSession) return memSession.get(key);
    try { return (await chrome.storage.session.get(key))[key]; } catch { return memSession.get(key); }
  },
  async set(key, val) {
    memSession.set(key, val);
    if (!hasSession) return;
    try { await chrome.storage.session.set({ [key]: val }); } catch { /* quá hạn mức: bỏ qua */ }
  },
  async remove(key) {
    memSession.delete(key);
    if (hasSession) { try { await chrome.storage.session.remove(key); } catch { /* ignore */ } }
  }
};

export async function getSettings() {
  const r = await chrome.storage.local.get('settings');
  return { floating: true, format: 'auto', connections: 8, accel: true, scheduler: true, rangeStrict: true, integrity: true, ...(r.settings || {}) };
}
export async function setSettings(patch) {
  const cur = await getSettings();
  await chrome.storage.local.set({ settings: { ...cur, ...patch } });
}

// Lịch sử: KHÔNG lưu URL/token, chỉ thông tin hiển thị.
export async function getHistory() {
  const r = await chrome.storage.local.get('history');
  return r.history || [];
}
export async function addHistory(t) {
  const list = await getHistory();
  list.unshift({
    id: t.id, status: t.status, fmt: t.fmt, filename: t.filename, host: t.host,
    bytes: t.bytes || t.loaded || 0, endedAt: t.endedAt || Date.now(), msg: t.msg || ''
  });
  await chrome.storage.local.set({ history: list.slice(0, 50) });
}
export async function clearHistory() {
  await chrome.storage.local.remove('history');
}

// ---- OPFS: dữ liệu tạm chia thành nhiều "tệp phần" nhỏ. createWritable chỉ lưu khi close(), nên mỗi phần đã đóng
// là bền vững (sống sót khi service worker bị dừng) và là điểm tiếp tục tải. Tệp cuối ghép lazily bằng Blob.
export const PART = 24 * 1024 * 1024;
const rootDir = () => navigator.storage.getDirectory();

export async function writeSmall(name, data) {
  const fh = await (await rootDir()).getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(data);
  await w.close();
}
export async function readSmall(name) {
  try { return await (await (await rootDir()).getFileHandle(name)).getFile(); } catch { return null; }
}
export async function removeOut(name) {
  if (!name) return;
  try { await (await rootDir()).removeEntry(name); } catch { /* ignore */ }
}
export async function removeMany(names) { for (const n of names) await removeOut(n); }
export async function listPrefix(prefix) {
  const out = [];
  try {
    for await (const [n, h] of (await rootDir()).entries()) if (n.startsWith(prefix) && h.kind === 'file') out.push(n);
  } catch { /* ignore */ }
  return out.sort();
}

// Ghi nối tiếp, xoay sang tệp phần mới ở ranh giới "mục" (segment) khi phần hiện tại đủ lớn.
export class Parts {
  constructor(prefix, existing = []) {
    this.prefix = prefix; this.parts = existing.map((p) => ({ ...p })); this.w = null; this.name = ''; this.curBytes = 0;
    this.bytes = this.parts.reduce((a, p) => a + p.size, 0); this.seq = this.parts.length;
    this.onRotate = null;
  }
  async write(buf) {
    if (!this.w) {
      this.name = this.prefix + String(this.seq++).padStart(5, '0');
      const fh = await (await rootDir()).getFileHandle(this.name, { create: true });
      this.w = await fh.createWritable();
      this.curBytes = 0;
    }
    await this.w.write(buf);
    this.curBytes += buf.byteLength; this.bytes += buf.byteLength;
  }
  async endItem() { if (this.w && this.curBytes >= PART) await this.rotate(); }
  async rotate() {
    if (!this.w) return;
    const w = this.w; this.w = null;
    await w.close();
    this.parts.push({ name: this.name, size: this.curBytes });
    if (this.onRotate) this.onRotate(this.parts);
  }
  async close() { await this.rotate(); }
  async abort() { try { if (this.w) await this.w.abort(); } catch { /* ignore */ } this.w = null; await removeMany([...this.parts.map((p) => p.name), this.name]); this.parts = []; }
  names() { return this.parts.map((p) => p.name); }
}

// Đọc theo vùng byte trên một dãy tệp phần (Blob ghép lazily, không nạp hết vào RAM).
export async function partsBlob(names) {
  const root = await rootDir();
  const files = [];
  for (const n of names) files.push(await (await root.getFileHandle(n)).getFile());
  return new Blob(files);
}
export async function readRange(blob, a, b) { return new Uint8Array(await blob.slice(a, b).arrayBuffer()); }

export async function writeManifest(name, m) { await writeSmall(name, new TextEncoder().encode(JSON.stringify(m))); }

// Dọn: giữ tệp thuộc các tiền tố trong keep (ví dụ "t<id>_"), xóa phần còn lại.
export async function cleanupOut(keepPrefixes) {
  try {
    const root = await rootDir();
    const names = [];
    for await (const [n] of root.entries()) names.push(n);
    for (const n of names) if (![...keepPrefixes].some((k) => n.startsWith(k))) await root.removeEntry(n).catch(() => {});
  } catch { /* ignore */ }
}
export async function freeSpace() {
  try { const e = await navigator.storage.estimate(); return (e.quota || 0) - (e.usage || 0); } catch { return 0; }
}

// Trạng thái có thể tiếp tục (bền qua khi tắt trình duyệt): storage.local
export async function getResumes() { return (await chrome.storage.local.get('resumes')).resumes || {}; }
export async function setResume(id, rs) { const all = await getResumes(); all[id] = rs; await chrome.storage.local.set({ resumes: all }); }
export async function delResume(id) { const all = await getResumes(); if (id in all) { delete all[id]; await chrome.storage.local.set({ resumes: all }); } }

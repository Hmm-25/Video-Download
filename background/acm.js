// Adaptive Connection Manager: tìm số kết nối "đầu gối" (nhỏ nhất vẫn đạt ~mức tốc độ đỉnh) bằng thử tăng/giảm từng bước 2
// theo từng epoch, dựa trên tốc độ thực đo. Không phụ thuộc DOM/chrome: thuần logic, test được bằng đồng hồ giả.
//
// ctl = new ConnController({ cap, start, min, auto, hostKey })
// ctl.tick(nowMs, bytesLoaded) gọi thường xuyên (mỗi lần có tiến độ); ctl.target() = số kết nối được phép.
// ctl.onRate() = nhận 429/503 -> giảm một nửa, tạm ngừng tăng. ctl.onError() = lỗi mạng.

export const ACM = { epoch: 3000, settle: 1000, upGain: 1.08, downKeep: 0.97, degrade: 0.85, fastEvery: 4000, slowEvery: 12000, rateCool: 30000, recheck: 60000, step: 2 };

export class ConnController {
  constructor(o = {}) {
    this.cap = Math.max(1, Math.min(16, o.cap || 8));
    this.auto = o.auto !== false && this.cap > 1;
    this.min = Math.max(1, Math.min(o.min ?? 2, this.cap));
    this.n = Math.max(this.min, Math.min(this.cap, o.start || 8));
    this.changes = 0;
    this.events = [];
    this.trial = null;          // { from, to, g0, startAt }
    this.settled = false;       // đã có lần thử tăng không có lợi
    this.floor = this.min;      // dưới mức này giảm làm chậm
    this.ceil = this.cap;       // trên mức này tăng không có lợi
    this.coolUntil = 0;
    this.lastProbe = null;      // thời điểm bắt đầu thử gần nhất
    this.base = null;           // { t, b } mốc đo
    this.g = 0;                 // tốc độ ổn định gần nhất (B/s)
    this.resetAt = 0;           // định kỳ quên ceil/floor để thích nghi khi điều kiện mạng đổi
  }
  target() { return this.auto ? this.n : this.cap; }
  _set(n, now, why) { n = Math.max(this.min, Math.min(this.cap, n)); if (n === this.n) return false; this.events.push({ t: now, from: this.n, to: n, why }); this.n = n; this.changes++; this.base = { t: now + ACM.settle, b: null }; return true; }
  onRate(now = Date.now()) {
    if (!this.auto) return;
    this.trial = null; this.coolUntil = now + ACM.rateCool;
    this.ceil = Math.max(this.min, Math.floor(this.n / 2));
    this._set(Math.floor(this.n / 2), now, 'rate');
  }
  onError(now = Date.now()) { if (this.auto && this.n > this.min + 1) { this.trial = null; this._set(this.n - ACM.step, now, 'error'); } }
  tick(now, bytes) {
    if (!this.auto) return;
    const b = this.base;
    if (!b) { this.base = { t: now, b: bytes }; this.lastProbe = now; return; }
    if (b.b == null) { if (now >= b.t) b.b = bytes; else return; b.t = now; return; } // bỏ giây đầu sau khi đổi để tránh nhiễu khởi động
    if (now - b.t < ACM.epoch) return;
    const g = (bytes - b.b) / ((now - b.t) / 1000);
    this.base = { t: now, b: bytes };
    if (g <= 0) return;
    if (this.trial) { this._judge(now, g); return; }
    this.g = this.g ? this.g * 0.5 + g * 0.5 : g;
    if (this.g > 0 && g < this.g * ACM.degrade && this.n > this.min) { this._set(this.n - ACM.step, now, 'degrade'); this.g = g; return; }
    if (!this.resetAt) this.resetAt = now + ACM.recheck;
    if (now >= this.resetAt) { this.ceil = this.cap; this.floor = this.min; this.settled = false; this.resetAt = now + ACM.recheck; }
    const every = this.settled ? ACM.slowEvery : ACM.fastEvery;
    if (now - this.lastProbe < every) return;
    this.lastProbe = now;
    if (now >= this.coolUntil && this.n < Math.min(this.cap, this.ceil)) { this.trial = { from: this.n, up: true, g0: this.g }; this._set(Math.min(this.cap, this.n + ACM.step), now, 'probe-up'); }
    else if (this.n > Math.max(this.min, this.floor)) { this.trial = { from: this.n, up: false, g0: this.g }; this._set(this.n - ACM.step, now, 'probe-down'); }
  }
  _judge(now, g) {
    const t = this.trial; this.trial = null;
    if (t.up) {
      if (g >= t.g0 * ACM.upGain) { this.g = g; this.ceil = this.cap; }                          // có lợi: giữ, sẽ thử tiếp
      else { this.settled = true; this.ceil = t.from; this._set(t.from, now, 'revert-up'); this.g = t.g0; }  // không lợi: quay lại
    } else {
      if (g >= t.g0 * ACM.downKeep) { this.g = g; this.settled = true; }                        // ít kết nối hơn mà vẫn đủ nhanh
      else { this.floor = t.from; this._set(t.from, now, 'revert-down'); this.g = t.g0; }
    }
  }
}

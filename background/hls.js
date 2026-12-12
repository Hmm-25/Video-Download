// HLS: phân tích playlist thành "kế hoạch tải" (plan). Việc tải/ghép nằm ở stream.js.
// Hỗ trợ: VOD, AES-128, EXT-X-MAP, EXT-X-BYTERANGE, audio rendition riêng (ghép vào tệp cuối).
// Không hỗ trợ (báo rõ lý do): livestream, DRM/SAMPLE-AES/KEYFORMAT khác identity, playlist rỗng.
// Mọi URL (master, variant, audio, segment, key, map) đều phải qua isSafeUrl trước khi tải.

import { isSafeUrl, UserError, HttpError } from './util.js';

function parseAttrs(s) {
  const o = {};
  const re = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g;
  let m;
  while ((m = re.exec(s))) o[m[1]] = m[3] !== undefined ? m[3] : m[2];
  return o;
}
const abs = (u, base) => new URL(u, base).href;

export function parsePlaylist(text, base) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length || !lines[0].startsWith('#EXTM3U')) throw new UserError('Không phải playlist HLS hợp lệ.');
  try {
    if (lines.some((l) => l.startsWith('#EXT-X-STREAM-INF'))) {
      const variants = [];
      const audio = {};
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (l.startsWith('#EXT-X-MEDIA:')) {
          const a = parseAttrs(l.slice(13));
          if (a.TYPE === 'AUDIO') (audio[a['GROUP-ID']] ||= []).push({ uri: a.URI ? abs(a.URI, base) : '', def: a.DEFAULT === 'YES', auto: a.AUTOSELECT === 'YES', name: a.NAME || '', lang: a.LANGUAGE || '' });
        } else if (l.startsWith('#EXT-X-STREAM-INF:')) {
          const a = parseAttrs(l.slice(18));
          const u = lines.slice(i + 1).find((x) => !x.startsWith('#'));
          if (!u) continue;
          const m = /^(\d+)x(\d+)$/.exec(a.RESOLUTION || '');
          variants.push({
            url: abs(u, base), bw: +(a['AVERAGE-BANDWIDTH'] || a.BANDWIDTH) || 0,
            w: m ? +m[1] : 0, h: m ? +m[2] : 0, audio: a.AUDIO || '', codecs: a.CODECS || ''
          });
        }
      }
      if (!variants.length) throw new UserError('Master playlist không có luồng nào.');
      variants.length = Math.min(variants.length, 40);
      for (const v of variants) {
        const g = (audio[v.audio] || []).filter((x) => x.uri);
        v.audioUri = g.length ? (g.find((x) => x.def) || g.find((x) => x.auto) || g[0]).uri : '';
        v.sepAudio = !!v.audioUri;
      }
      let best = 0;
      variants.forEach((v, i) => {
        const b = variants[best];
        if (v.h > b.h || (v.h === b.h && v.bw > b.bw)) best = i;
      });
      return { master: { variants, best } };
    }

    const segs = [];
    let key = null, map = null, dur = 0, endlist = false, drm = false, aes = false, pend = 0, seq = 0, pendBr = null, lastEnd = new Map(), disc = 0;
    const maps = new Set();
    const br = (spec, uri) => {
      const [len, off] = spec.split('@');
      const l = +len;
      const o = off != null ? +off : lastEnd.get(uri) || 0;
      lastEnd.set(uri, o + l);
      return { len: l, off: o };
    };
    for (const l of lines) {
      if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) seq = +l.split(':')[1] || 0;
      else if (l.startsWith('#EXTINF:')) pend = parseFloat(l.slice(8)) || 0;
      else if (l.startsWith('#EXT-X-KEY:')) {
        const a = parseAttrs(l.slice(11));
        if (a.METHOD === 'NONE') key = null;
        else if (a.METHOD === 'AES-128' && a.URI && (!a.KEYFORMAT || a.KEYFORMAT === 'identity')) {
          key = { uri: abs(a.URI, base), iv: a.IV ? a.IV.replace(/^0x/i, '') : null };
          aes = true;
        } else { drm = true; key = null; }
      } else if (l.startsWith('#EXT-X-MAP:')) {
        const a = parseAttrs(l.slice(11));
        const u = abs(a.URI, base);
        map = { u, br: a.BYTERANGE ? br(a.BYTERANGE, u) : null };
        maps.add(u + (a.BYTERANGE || ''));
      } else if (l.startsWith('#EXT-X-BYTERANGE:')) pendBr = l.slice(17).trim();
      else if (l === '#EXT-X-DISCONTINUITY') disc++;
      else if (l === '#EXT-X-ENDLIST') endlist = true;
      else if (!l.startsWith('#')) {
        const u = abs(l, base);
        segs.push({ u, br: pendBr ? br(pendBr, u) : null, dur: pend, key, map, seq: seq + segs.length });
        pendBr = null;
        dur += pend; pend = 0;
        if (segs.length > 30000) throw new UserError('Playlist quá lớn.');
      }
    }
    return { media: { segs, dur, endlist, drm, aes, disc, maps: maps.size } };
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError('Playlist HLS không đọc được: ' + e.message);
  }
}

async function fetchText(url, signal) {
  if (!isSafeUrl(url)) throw new UserError('Địa chỉ không được phép (mạng nội bộ hoặc giao thức không hỗ trợ).');
  const r = await fetch(url, { signal, credentials: 'include', cache: 'no-store' });
  if (!r.ok) throw new HttpError(r.status);
  if (!isSafeUrl(r.url)) throw new UserError('Bị chuyển hướng tới địa chỉ không được phép.');
  const t = await r.text();
  if (t.length > 5e6) throw new UserError('Playlist quá lớn.');
  return t;
}

const label = (v) => (v.h ? v.h + 'p' : v.bw ? Math.round(v.bw / 1000) + 'kbps' : '');

// Chuyển danh sách đoạn thành các "mục" tải tuần tự: [init?] + đoạn. Mục có: u, br, key, seq, init.
export function toItems(segs) {
  const items = [];
  let lastMap = null;
  for (const s of segs) {
    if (s.map && (!lastMap || lastMap.u !== s.map.u || JSON.stringify(lastMap.br) !== JSON.stringify(s.map.br))) {
      items.push({ u: s.map.u, br: s.map.br, key: null, seq: 0, init: true });
      lastMap = s.map;
    }
    items.push({ u: s.u, br: s.br, key: s.key, seq: s.seq, init: false, dur: s.dur });
  }
  return items;
}

function assertSafeAll(urls) {
  for (const u of urls) if (!isSafeUrl(u)) throw new UserError('Playlist chứa địa chỉ không được phép (mạng nội bộ/giao thức lạ) — đã chặn.');
}

async function loadMedia(url, signal) {
  const p = parsePlaylist(await fetchText(url, signal), url);
  if (!p.media) throw new UserError('Playlist lồng nhiều tầng chưa được hỗ trợ.');
  return p.media;
}
const mediaUrls = (m) => m.segs.flatMap((s) => [s.u, s.key && s.key.uri, s.map && s.map.u]).filter(Boolean);
function mediaProblem(m) {
  if (!m.segs.length) return 'Playlist không có đoạn video nào.';
  if (!m.endlist) return 'Đây là livestream (chưa kết thúc) — livestream chưa được hỗ trợ.';
  if (m.drm) return 'Nguồn có mã hóa/DRM (SAMPLE-AES/KEYFORMAT) — không thể tải.';
  return '';
}

// Trả về { summary, plan }. plan = { kind:'segments', streams:[{role, items, dur}], warn }
export async function analyze(url, signal, variantIdx) {
  const first = parsePlaylist(await fetchText(url, signal), url);
  let master = null, media = first.media, chosen = 0, v = null, audioMedia = null;
  if (first.master) {
    master = first.master;
    assertSafeAll(master.variants.flatMap((x) => [x.url, x.audioUri]).filter(Boolean));
    chosen = Number.isInteger(variantIdx) && master.variants[variantIdx] ? variantIdx : master.best;
    v = master.variants[chosen];
    media = await loadMedia(v.url, signal);
    if (v.audioUri) {
      try { audioMedia = await loadMedia(v.audioUri, signal); } catch (e) { if (e.name === 'AbortError') throw e; audioMedia = null; }
    }
  }
  let unsupported = mediaProblem(media);
  if (!unsupported) assertSafeAll(mediaUrls(media));
  let warn = '';
  if (audioMedia) {
    const ap = mediaProblem(audioMedia);
    if (ap) { warn = 'Âm thanh riêng không tải được (' + ap.replace(/\.$/, '') + ') — tệp sẽ không có tiếng.'; audioMedia = null; } else assertSafeAll(mediaUrls(audioMedia));
  } else if (v && v.sepAudio) warn = 'Không đọc được playlist âm thanh riêng — tệp sẽ không có tiếng.';
  const streams = [{ role: 'video', items: toItems(media.segs), dur: media.dur }];
  if (audioMedia) streams.push({ role: 'audio', items: toItems(audioMedia.segs), dur: audioMedia.dur });
  const summary = {
    proto: 'hls',
    variants: master ? master.variants.map((x) => ({ label: label(x), h: x.h, bw: x.bw })) : [],
    chosen, label: v ? label(v) : '', duration: Math.round(media.dur), segCount: media.segs.length,
    estBytes: v && v.bw ? Math.round((v.bw * media.dur) / 8) : 0,
    aes: media.aes, separateAudio: !!(v && v.sepAudio), mergeAudio: !!audioMedia, unsupported,
    variantUrls: master ? master.variants.map((x) => x.url.split('#')[0]) : []
  };
  // ranh giới chỉ để thông báo (không tự cắt/bỏ gì)
  return { summary, plan: { kind: 'segments', proto: 'hls', streams, warn, label: summary.label, boundaries: { disc: media.disc || 0, maps: media.maps || 0 } } };
}

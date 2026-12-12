/* 툴바 아이콘
 * 평소엔 회색 동그라미. 확인 안 한 완료가 있으면 그 서비스 아이콘 + 초록 ✓(또는 개수),
 * 장애 중인 서비스가 있으면 그 서비스 아이콘 + 빨간 ⚠. 여러 장이면 번갈아 보여 준다.
 * pending(storage.session)·statusState(storage.local)·설정이 바뀌면 스스로 다시 그린다.
 */
import { SITE_NAME } from '../shared/sites.js';
import { serial, getSettings, loadPending } from './store.js';

const SIZES = [16, 32];
const DEFAULT_ROTATE_MS = 1200;
const GLYPHS = { // 파비콘을 못 가져왔을 때 쓰는 대체 그림
  chatgpt: { bg: '#10a37f', text: 'G' },
  gemini: { bg: '#4b7bec', text: '✦' },
  claude: { bg: '#d97757', text: 'C' },
};
export const PREVIEW_PAGES = { chatgpt: 'https://chatgpt.com/', gemini: 'https://gemini.google.com/app', claude: 'https://claude.ai/' };
export const VENDOR_BRAND = { openai: 'chatgpt', claude: 'claude', google: 'gemini' };
const BRAND_NAME = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' };

/* ---------- 그림 재료 ---------- */

// 크롬 파비콘 캐시에서 아이콘을 꺼낸다 (네트워크 요청 없음). 캐시에 없으면 돌아오는 기본 지구본은 걸러낸다.
const globeKey = new Map();
async function faviconBitmap(pageUrl, size) {
  const load = async (u) => {
    const url = new URL(chrome.runtime.getURL('/_favicon/'));
    url.searchParams.set('pageUrl', u);
    url.searchParams.set('size', String(size));
    const res = await fetch(url);
    if (!res.ok) throw new Error(`favicon ${res.status}`);
    return createImageBitmap(await res.blob());
  };
  const print = (bmp) => {
    const g = new OffscreenCanvas(size, size).getContext('2d');
    g.drawImage(bmp, 0, 0, size, size);
    return g.getImageData(0, 0, size, size).data.join(',');
  };
  if (!globeKey.has(size)) {
    let key = null;
    try { key = print(await load('https://no-such-site.invalid/')); } catch { /* 기본 아이콘 없음 */ }
    globeKey.set(size, key);
  }
  const bmp = await load(pageUrl);
  if (globeKey.get(size) && print(bmp) === globeKey.get(size)) throw new Error('favicon not cached');
  return bmp;
}

// 사용자가 icons 폴더에 넣은 그림 (chatgpt / claude / gemini / app / idle .png|webp|jpg|jpeg)
const EXTS = ['png', 'webp', 'jpg', 'jpeg'];
export async function customIconUrl(name) {
  for (const ext of EXTS) {
    const url = chrome.runtime.getURL(`icons/${name}.${ext}`);
    try { if ((await fetch(url)).ok) return url; } catch { /* 없음 */ }
  }
  return null;
}
async function customBitmap(name) {
  const url = await customIconUrl(name);
  if (!url) return null;
  try { return await createImageBitmap(await (await fetch(url)).blob()); } catch { return null; }
}

function drawGlyph(g, brand, S) {
  const gl = GLYPHS[brand];
  if (!gl) {
    g.fillStyle = '#9aa0a6';
    g.beginPath();
    g.arc(S / 2, S / 2, S * 0.41, 0, Math.PI * 2);
    g.fill();
    return;
  }
  g.fillStyle = gl.bg;
  g.beginPath();
  g.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#ffffff';
  g.font = `bold ${Math.round(S * 0.62)}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(gl.text, S / 2, S / 2 + S * 0.04);
}

// 비율 유지, 큰 그림은 절반씩 줄여 가며 축소 (16px 에서도 덜 깨지게)
function drawScaled(g, bmp, S) {
  let src = bmp;
  let w = bmp.width;
  let h = bmp.height;
  while (Math.max(w, h) >= S * 4) {
    const c = new OffscreenCanvas(Math.ceil(w / 2), Math.ceil(h / 2));
    const cg = c.getContext('2d');
    cg.imageSmoothingQuality = 'high';
    cg.drawImage(src, 0, 0, c.width, c.height);
    src = c;
    w = c.width;
    h = c.height;
  }
  const k = S / Math.max(w, h);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, (S - w * k) / 2, (S - h * k) / 2, w * k, h * k);
}

// 배지 둘레를 투명하게 파서 어떤 툴바 색에서도 또렷하게
function punch(g, x, y, w, h, r) {
  g.save();
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
  g.restore();
}

function drawCheckBadge(g, S) {
  const b = Math.max(9, Math.round(S * 0.5));
  const x = S - b;
  const y = S - b;
  const pad = Math.max(1, Math.round(S * 0.07));
  punch(g, x - pad, y - pad, b + pad * 2, b + pad * 2, (b + pad * 2) * 0.34);
  g.fillStyle = '#12a37a';
  g.beginPath();
  g.roundRect(x, y, b, b, b * 0.3);
  g.fill();
  g.strokeStyle = '#ffffff';
  g.lineWidth = Math.max(1.4, b * 0.18);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x + b * 0.26, y + b * 0.53);
  g.lineTo(x + b * 0.44, y + b * 0.71);
  g.lineTo(x + b * 0.76, y + b * 0.34);
  g.stroke();
}

// 빨간 ⚠ 삼각형 배지 (장애)
function drawWarnBadge(g, S) {
  const b = Math.max(10, Math.round(S * 0.56));
  const x = S - b;
  const y = S - b;
  const pad = Math.max(1, Math.round(S * 0.06));
  g.save();
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.moveTo(x + b / 2, y - pad * 1.6);
  g.lineTo(x + b + pad, y + b + pad * 0.6);
  g.lineTo(x - pad, y + b + pad * 0.6);
  g.closePath();
  g.fill();
  g.restore();
  g.fillStyle = '#e5322d';
  g.beginPath();
  g.moveTo(x + b / 2, y);
  g.lineTo(x + b, y + b);
  g.lineTo(x, y + b);
  g.closePath();
  g.fill();
  g.fillStyle = '#ffffff';
  const bar = Math.max(1, Math.round(b * 0.14));
  const cx = Math.round(x + b / 2 - bar / 2);
  g.fillRect(cx, Math.round(y + b * 0.34), bar, Math.max(2, Math.round(b * 0.34)));
  g.fillRect(cx, Math.round(y + b * 0.78), bar, bar);
}

// 3×5 점 글꼴 숫자 (16px 에서도 또렷하게)
const DIGITS = {
  0: ['111', '101', '101', '101', '111'], 1: ['010', '110', '010', '010', '111'],
  2: ['111', '001', '111', '100', '111'], 3: ['111', '001', '111', '001', '111'],
  4: ['101', '101', '111', '001', '001'], 5: ['111', '100', '111', '001', '111'],
  6: ['111', '100', '111', '101', '111'], 7: ['111', '001', '001', '010', '010'],
  8: ['111', '101', '111', '101', '111'], 9: ['111', '101', '111', '001', '111'],
};
function drawCountBadge(g, S, n) {
  const text = String(Math.min(Math.max(1, Math.round(n)), 99));
  const h = Math.max(9, Math.round(S * 0.5));
  const px = S >= 32 ? 2 : 1;
  const textW = text.length * 3 * px + (text.length - 1) * px;
  const w = Math.max(h, textW + 2 * (px + 1));
  const x = S - w;
  const y = S - h;
  const pad = Math.max(1, Math.round(S * 0.07));
  punch(g, x - pad, y - pad, w + pad * 2, h + pad * 2, (h + pad * 2) / 2);
  g.fillStyle = '#12a37a';
  g.beginPath();
  g.roundRect(x, y, w, h, h / 2);
  g.fill();
  g.fillStyle = '#ffffff';
  let tx = x + Math.round((w - textW) / 2);
  const ty = y + Math.round((h - 5 * px) / 2);
  for (const ch of text) {
    DIGITS[ch].forEach((row, r) => {
      for (let c = 0; c < 3; c++) if (row[c] === '1') g.fillRect(tx + c * px, ty + r * px, px, px);
    });
    tx += 4 * px;
  }
}

// badge: 'check' | 'warn' | 숫자
function composeFrame(bmp, brand, S, badge) {
  const g = new OffscreenCanvas(S, S).getContext('2d');
  if (bmp) drawScaled(g, bmp, S);
  else drawGlyph(g, brand, S);
  if (badge === 'warn') drawWarnBadge(g, S);
  else if (typeof badge === 'number') drawCountBadge(g, S, badge);
  else drawCheckBadge(g, S);
  return g.getImageData(0, 0, S, S);
}

const baseCache = new Map(); // 브랜드 → { bmp: {16, 32}, source }
async function baseForBrand(brand, pageUrl) {
  const cached = baseCache.get(brand);
  if (cached && cached.source !== 'glyph') return cached; // 대체 그림이었으면 다음엔 파비콘을 다시 시도
  const custom = await customBitmap(brand);
  const bmp = {};
  let source = custom ? 'custom' : 'favicon';
  for (const S of SIZES) {
    let b = custom;
    if (!b) {
      try { b = pageUrl ? await faviconBitmap(pageUrl, S) : null; } catch { /* 파비콘 없음 */ }
      if (!b) source = 'glyph';
    }
    bmp[S] = b;
  }
  const base = { bmp, source };
  baseCache.set(brand, base);
  return base;
}

export async function frameFor(brand, pageUrl, badge = 'check') {
  const base = await baseForBrand(brand, pageUrl || PREVIEW_PAGES[brand]);
  const image = {};
  for (const S of SIZES) image[S] = composeFrame(base.bmp[S], brand, S, badge);
  return { brand, image, source: base.source, badge };
}

/* ---------- 장애 목록 → 아이콘에 올릴 서비스 ---------- */
export function outageList(statusState, cfg) {
  const out = [];
  if (!cfg.statusWatch || !statusState?.vendors) return out;
  for (const [vendor, v] of Object.entries(statusState.vendors)) {
    if (!cfg[`status_${vendor}`]) continue;
    const bad = (v.incidents || []).filter((i) => i.level === 'major' || i.level === 'minor');
    if (bad.length) out.push({ vendor, brand: VENDOR_BRAND[vendor], incidents: bad });
  }
  return out;
}

/* ---------- 그리기 ---------- */
let rotation = null; // { timer, frames, idx }
function stopRotation() {
  if (rotation) clearInterval(rotation.timer);
  rotation = null;
}

async function setIdleIcon() {
  const custom = await customBitmap('idle');
  if (custom) {
    const image = {};
    for (const S of SIZES) {
      const g = new OffscreenCanvas(S, S).getContext('2d');
      drawScaled(g, custom, S);
      image[S] = g.getImageData(0, 0, S, S);
    }
    await chrome.action.setIcon({ imageData: image });
  } else {
    // 서비스 워커(bg/main.js)에서 setIcon 의 path 는 워커 위치 기준으로 풀리므로 '/' 로 시작하는 절대 경로를 쓴다
    await chrome.action.setIcon({ path: { 16: '/icons/idle16.png', 32: '/icons/idle32.png' } });
  }
  await chrome.action.setTitle({ title: 'AI 답변 완료 알림' });
  await chrome.storage.session.set({ iconState: { mode: 'idle', frames: [] } });
}

export function refreshIcon() {
  return serial('icon', async () => {
    const cfg = await getSettings();
    let pending = (await loadPending()).sort((a, b) => a.at - b.at);
    // 닫힌 탭의 항목은 정리
    const alive = [];
    for (const p of pending) {
      try { await chrome.tabs.get(p.tabId); alive.push(p); } catch { /* 닫힌 탭 */ }
    }
    if (alive.length !== pending.length) {
      pending = alive;
      const ids = new Set(alive.map((p) => p.tabId));
      await serial('pending', async () => {
        const list = (await chrome.storage.session.get('pending')).pending || [];
        await chrome.storage.session.set({ pending: list.filter((p) => ids.has(p.tabId)) });
      });
    }
    const { statusState } = await chrome.storage.local.get('statusState');
    const outages = outageList(statusState, cfg);
    if (!cfg.toolbarIcon || (!pending.length && !outages.length)) {
      stopRotation();
      chrome.alarms.clear('icon-keepalive');
      await setIdleIcon();
      return;
    }
    const frames = [];
    const byBrand = new Map(); // 먼저 끝난 순서대로 서비스별 1장
    for (const p of pending) if (!byBrand.has(p.brand)) byBrand.set(p.brand, p);
    const badge = cfg.badgeCount ? pending.length : 'check';
    for (const [brand, p] of byBrand) frames.push(await frameFor(brand, p.url, badge));
    for (const o of outages) frames.push(await frameFor(o.brand, PREVIEW_PAGES[o.brand], 'warn'));

    const lines = [];
    if (pending.length) {
      const names = [...new Set(pending.map((p) => SITE_NAME[p.site] || p.site))].join(', ');
      lines.push(`완료: ${names} — 확인 안 한 알림 ${pending.length}개`);
    }
    for (const o of outages) lines.push(`⚠ ${BRAND_NAME[o.brand]} 장애: ${o.incidents[0].title}${o.incidents.length > 1 ? ` 외 ${o.incidents.length - 1}건` : ''}`);
    lines.push('(아이콘을 눌러 목록 보기)');
    await chrome.action.setTitle({ title: lines.join('\n') });

    await chrome.storage.session.set({ iconState: {
      mode: 'busy', frames: frames.map((f) => `${f.brand}:${f.badge}`), count: pending.length, outages: outages.map((o) => o.vendor),
    } });
    stopRotation();
    const show = (f) => chrome.action.setIcon({ imageData: f.image });
    if (frames.length === 1) {
      chrome.alarms.clear('icon-keepalive');
      show(frames[0]);
      return;
    }
    // 여러 장이면 번갈아 표시. setIcon 호출이 서비스 워커를 깨어 있게 해 주고, 꺼지면 알람이 다시 시작한다.
    rotation = { frames, idx: 0, timer: null };
    const tick = () => {
      if (!rotation) return;
      show(rotation.frames[rotation.idx % rotation.frames.length]);
      rotation.idx += 1;
    };
    tick();
    rotation.timer = setInterval(tick, Math.min(5000, Math.max(200, Number(cfg.rotateMs) || DEFAULT_ROTATE_MS)));
    chrome.alarms.create('icon-keepalive', { periodInMinutes: 1 });
  });
}

export const isRotating = () => Boolean(rotation);

// 테스트 버튼: 서비스별 완료 아이콘을 0.7초씩 차례로 보여 주고 원래대로
export async function previewIcon(badge = 'check') {
  const frames = [];
  for (const [brand, url] of Object.entries(PREVIEW_PAGES)) frames.push(await frameFor(brand, url, badge));
  await serial('icon', async () => {
    stopRotation();
    for (const f of frames) {
      await chrome.action.setIcon({ imageData: f.image });
      await new Promise((r) => setTimeout(r, 700));
    }
  });
  await refreshIcon();
  return frames.map((f) => ({ brand: f.brand, source: f.source }));
}

// 아이콘에 영향을 주는 저장값이 바뀌면 다시 그린다
chrome.storage.onChanged.addListener((ch, area) => {
  if ((area === 'session' && ch.pending)
    || (area === 'local' && ch.statusState)
    || (area === 'sync' && (ch.toolbarIcon || ch.rotateMs || ch.badgeCount || ch.statusWatch
      || ch.status_openai || ch.status_claude || ch.status_google))) {
    refreshIcon();
  }
});

/* 릴리즈 노트 페이지: ChatGPT·Claude·Gemini 영어 원문을 받아 구글 번역(gtx)으로 한국어로 보여 준다
 *   흐름: 저장본을 바로 그림 → 10분이 지났거나 [새로고침]이면 원문 받기 → 해석 → 저장 → 그리기
 *         → 번역(글마다, 동시 3개, 캐시) → 그 글만 다시 그리기
 *   남의 HTML 은 화면에 넣지 않는다: 글자는 textContent, 링크는 그 업체의 https 주소만.
 *   저장 (storage.local): releases = { [업체]: { fetchedAt, entries, error } } · relTr = { [textKey]: 번역 } · releasesUi = { vendor, original }
 */
import {
  RELEASE_SOURCES, STALE_MS, TR_MAX, CHUNK_MAX, FETCH_TIMEOUT_MS,
  fmtDateKo, chunkLines, joinTranslated, gtxUrl, parseGtx, splitTranslated, textKey, trimCache,
  needsTranslation, safeHref, isChallenge,
} from './shared/releases.js';
import { parseReleases } from './shared/releases-parse.js';
import { el, ago, setServiceIcon } from './shared/ui.js';

const $ = (sel) => document.querySelector(sel);
const VENDORS = Object.keys(RELEASE_SOURCES);
const TR_PARALLEL = 3;
const RETRY_MS = 60_000; // 이 페이지 안에서: 받기·번역에 실패한 것은 1분 동안 저절로 다시 묻지 않음 (다시 열면 바로)
// Claude 의 단계 꼬리표만 옮긴다 (나머지는 제품·분야 이름)
const STAGE_KO = {
  'generally available': '정식 출시', beta: '베타', 'research preview': '연구 미리보기', preview: '미리보기',
  deprecated: '지원 종료 예정', 'coming soon': '출시 예정',
};
const ERR_TEXT = {
  challenge: '사이트가 사람 확인을 요구해서 못 읽었어요. 원문 페이지를 열어 확인을 통과한 뒤 [새로고침]을 눌러 보세요.',
  empty: '글을 찾지 못했어요. 사이트 모양이 바뀐 것 같아요.',
  timeout: '원문 페이지가 20초 안에 오지 않아 받지 못했어요.',
  network: '원문 페이지를 받지 못했어요. 인터넷 연결을 확인해 보세요.',
};

const state = {
  vendor: VENDORS[0],
  original: false,
  releases: {},          // 업체 → { fetchedAt, entries, error }
  tr: {},                // textKey → 번역
  loading: new Set(),    // 받는 중인 업체
  loadFailedAt: {},      // 업체 → 이 페이지에서 받기에 실패한 시각
  trFailedAt: new Map(), // textKey → 이 페이지에서 번역에 실패한 시각
  trBusy: {},            // 업체 → { done, total }
  trAgain: new Set(),    // 번역 중에 새 글이 와서 끝나고 한 번 더 볼 업체
};

const srcLines = (e) => [e.title, ...e.blocks.map((b) => b.text)];
const srcText = (e) => srcLines(e).join('\n');

/* ---------- 저장 ---------- */
// storage.local 의 key 를 읽어 고쳐 쓴다. 이 페이지 안에서는 차례대로 (다른 업체 저장본을 덮어쓰지 않게)
let writes = Promise.resolve();
function persist(key, change) {
  writes = writes.then(async () => {
    const cur = (await chrome.storage.local.get(key))[key];
    await chrome.storage.local.set({ [key]: change(cur && typeof cur === 'object' ? cur : {}) });
  }).catch(() => { /* 저장 실패: 화면은 그대로 */ });
  return writes;
}
const saveUi = () => chrome.storage.local.set({ releasesUi: { vendor: state.vendor, original: state.original } });

// 저장본이 이상하면 버린다 (다른 버전이 남긴 값 등)
function cleanData(d) {
  if (!d || typeof d !== 'object') return null;
  const entries = Array.isArray(d.entries) ? d.entries.filter((e) => e && typeof e.title === 'string' && Array.isArray(e.blocks)) : [];
  return { fetchedAt: Number(d.fetchedAt) || 0, entries, error: typeof d.error === 'string' ? d.error : '' };
}

/* ---------- 원문 받기 ---------- */
class FetchError extends Error {
  constructor(code) { super(code); this.code = code; }
}

async function fetchText(url, credentials) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      credentials,
      cache: 'no-cache',
      signal: ctl.signal,
      referrerPolicy: 'no-referrer',
      // 브라우저가 한국어면 한국어판(늦게 갱신)으로 보내는 사이트가 있어서 영어판을 달라고 한다
      headers: { 'Accept-Language': 'en-US,en;q=0.9' },
    });
    const text = await res.text();
    if (!res.ok && !isChallenge(text)) throw new FetchError(`http:${res.status}`);
    return text;
  } catch (e) {
    if (e instanceof FetchError) throw e;
    throw new FetchError(ctl.signal.aborted ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
  }
}

// Cloudflare 사람 확인 페이지면 그 사이트 쿠키를 실어 한 번 더 (사용자가 그 사이트에서 확인을 통과했으면 지나간다)
async function getPage(url) {
  let html = await fetchText(url, 'omit');
  if (isChallenge(html)) html = await fetchText(url, 'include');
  if (isChallenge(html)) throw new FetchError('challenge');
  return html;
}

async function load(vendor) {
  if (state.loading.has(vendor)) return;
  state.loading.add(vendor);
  render();
  const src = RELEASE_SOURCES[vendor];
  const prev = state.releases[vendor] || { fetchedAt: 0, entries: [] };
  let next;
  try {
    const html = await getPage(src.url);
    const entries = parseReleases(vendor, new DOMParser().parseFromString(html, 'text/html'), src.url);
    // 글이 0개면 사이트 모양이 바뀐 것: 저장본을 지우지 않는다
    next = entries.length ? { fetchedAt: Date.now(), entries, error: '' } : { fetchedAt: prev.fetchedAt, entries: prev.entries, error: 'empty' };
  } catch (e) {
    next = { fetchedAt: prev.fetchedAt, entries: prev.entries, error: e instanceof FetchError ? e.code : 'network' };
  }
  state.releases[vendor] = next;
  if (next.error) state.loadFailedAt[vendor] = Date.now();
  else delete state.loadFailedAt[vendor];
  await persist('releases', (all) => ({ ...all, [vendor]: next }));
  state.loading.delete(vendor);
  render();
  translate(vendor);
}

/* ---------- 번역 ---------- */
async function gtx(text) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(gtxUrl(text), { credentials: 'omit', signal: ctl.signal, referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const r = parseGtx(await res.json());
    if (!r) throw new Error('번역 응답 모양이 다름');
    return r.text;
  } finally {
    clearTimeout(timer);
  }
}

// 글 하나: 제목·문단을 줄로 이어 1800자 이하 조각으로 보내고, 번역을 다시 잇는다
async function translateEntry(e) {
  const chunks = chunkLines(srcLines(e), CHUNK_MAX);
  const out = [];
  for (const c of chunks) out.push(await gtx(c));
  return joinTranslated(chunks, out);
}

async function translate(vendor) {
  if (state.original) return;
  if (state.trBusy[vendor]) {
    state.trAgain.add(vendor);
    return;
  }
  const now = Date.now();
  const todo = (state.releases[vendor]?.entries || []).filter((e) => {
    const text = srcText(e);
    const key = textKey(text);
    return needsTranslation(text) && !(key in state.tr) && now - (state.trFailedAt.get(key) || 0) >= RETRY_MS;
  });
  if (!todo.length) return;
  const busy = { done: 0, total: todo.length };
  state.trBusy[vendor] = busy;
  renderStatus();
  const added = {};
  const queue = [...todo];
  const worker = async () => {
    for (let e = queue.shift(); e; e = queue.shift()) {
      const key = textKey(srcText(e));
      try {
        const text = await translateEntry(e);
        state.tr[key] = text;
        added[key] = text;
        state.trFailedAt.delete(key);
      } catch {
        state.trFailedAt.set(key, Date.now()); // 영어 그대로 + 안내
      }
      busy.done += 1;
      redraw(vendor, e);
    }
  };
  await Promise.all(Array.from({ length: Math.min(TR_PARALLEL, todo.length) }, worker));
  delete state.trBusy[vendor];
  if (Object.keys(added).length) await persist('relTr', (all) => trimCache({ ...all, ...added }, TR_MAX));
  if (vendor === state.vendor) renderStatus();
  if (state.trAgain.delete(vendor)) translate(vendor);
}

/* ---------- 그리기 (글자만) ---------- */
function article(vendor, e) {
  const src = RELEASE_SOURCES[vendor];
  const a = el('article', 'rel');
  a.dataset.id = e.id;
  const text = srcText(e);
  const key = textKey(text);
  const wantKo = !state.original && needsTranslation(text);
  const tr = wantKo ? state.tr[key] : undefined;
  const lines = tr != null ? splitTranslated(tr, 1 + e.blocks.length) : null;
  if (tr == null && needsTranslation(text)) a.lang = 'en'; // 영어 그대로 보여 줄 때

  const head = el('div', 'rel-head');
  head.append(el('h3', '', lines ? lines[0] : e.title));
  const href = safeHref(e.url, src.url, src.host);
  if (href) {
    const link = el('a', 'orig', '원문 ↗');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    head.append(link);
  }
  a.append(head);

  if (tr != null && !lines) {
    a.append(el('p', 'blk whole', tr)); // 번역의 줄 수가 원문과 다름: 어긋나게 짝짓지 않고 통째로 한 문단
  } else {
    let list = null;
    e.blocks.forEach((b, i) => {
      const t = lines ? lines[i + 1] : b.text;
      if (b.t === 'li') {
        if (!list) a.append((list = el('ul')));
        list.append(el('li', 'blk', t));
        return;
      }
      list = null;
      a.append(el(b.t === 'h' ? 'h4' : 'p', 'blk', t));
    });
  }

  const tags = Array.isArray(e.tags) ? e.tags : [];
  if (tags.length) {
    const box = el('div', 'tags');
    for (const t of tags) {
      const ko = STAGE_KO[String(t).toLowerCase()];
      box.append(el('span', ko ? 'tag stage' : 'tag', state.original || !ko ? t : ko));
    }
    a.append(box);
  }
  if (wantKo && tr == null && state.trFailedAt.has(key)) a.append(el('p', 'tr-fail', '번역이 안 돼서 영어 원문을 보여 줘요.'));
  return a;
}

// 번역이 끝난 글 하나만 바꿔 그린다 (읽던 자리가 흔들리지 않게)
function redraw(vendor, e) {
  if (vendor !== state.vendor) return;
  const old = [...document.querySelectorAll('#entries article.rel')].find((x) => x.dataset.id === e.id);
  old?.replaceWith(article(vendor, e));
  renderStatus();
}

function errText(code) {
  if (/^http:\d+$/.test(code)) return `원문 페이지를 받지 못했어요 (HTTP ${code.slice(5)}).`;
  return ERR_TEXT[code] || ERR_TEXT.network;
}

function renderStatus() {
  const vendor = state.vendor;
  const data = state.releases[vendor];
  const parts = [RELEASE_SOURCES[vendor].host];
  if (state.loading.has(vendor)) parts.push('받는 중…');
  else if (data?.fetchedAt) parts.push(`${ago(data.fetchedAt)} 확인`);
  const busy = state.trBusy[vendor];
  if (busy) parts.push(`번역 중 ${busy.done}/${busy.total}`);
  else if (!state.original) {
    const failed = (data?.entries || []).filter((e) => !(textKey(srcText(e)) in state.tr) && state.trFailedAt.has(textKey(srcText(e)))).length;
    if (failed) parts.push(`번역 못 한 글 ${failed}개`);
  }
  $('#rel-status').textContent = parts.join(' · ');
}

function renderError() {
  const box = $('#rel-error');
  const vendor = state.vendor;
  const data = state.releases[vendor];
  if (!data?.error || state.loading.has(vendor)) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const link = el('a', 'open-src', '원문 열기 ↗');
  link.href = RELEASE_SOURCES[vendor].url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  box.replaceChildren(el('span', '', `${errText(data.error)}${data.entries.length ? ' 저장해 둔 글을 보여 줘요.' : ''}`), ' ', link);
  box.hidden = false;
}

function render() {
  const vendor = state.vendor;
  for (const b of document.querySelectorAll('button.rtab')) b.setAttribute('aria-selected', String(b.dataset.vendor === vendor));
  $('#src-link').href = RELEASE_SOURCES[vendor].url;
  renderStatus();
  renderError();
  const entries = state.releases[vendor]?.entries || [];
  const frag = document.createDocumentFragment();
  let day = '';
  for (const e of entries) {
    if (e.date !== day) {
      day = e.date;
      frag.append(el('h2', 'day', fmtDateKo(day) || day));
    }
    frag.append(article(vendor, e));
  }
  if (!entries.length) frag.append(el('p', 'empty', state.loading.has(vendor) ? '불러오는 중…' : '아직 받은 글이 없어요.'));
  $('#entries').replaceChildren(frag);
}

/* ---------- 시작 ---------- */
function select(vendor) {
  if (vendor !== state.vendor) window.scrollTo(0, 0);
  state.vendor = vendor;
  saveUi();
  render();
  const data = state.releases[vendor];
  const stale = !data?.fetchedAt || Date.now() - data.fetchedAt > STALE_MS;
  const failedLately = Date.now() - (state.loadFailedAt[vendor] || 0) < RETRY_MS;
  if (stale && !failedLately) load(vendor);
  else translate(vendor);
}

async function init() {
  const got = await chrome.storage.local.get({ releases: {}, relTr: {}, releasesUi: {} });
  for (const v of VENDORS) {
    const d = cleanData(got.releases?.[v]);
    if (d) state.releases[v] = d;
  }
  state.tr = got.relTr && typeof got.relTr === 'object' ? got.relTr : {};
  const ui = got.releasesUi || {};
  state.original = ui.original === true;
  $('#original').checked = state.original;
  for (const b of document.querySelectorAll('button.rtab')) {
    const img = b.querySelector('img');
    setServiceIcon(img, b.dataset.brand, b.dataset.page, () => img.remove());
    b.addEventListener('click', () => select(b.dataset.vendor));
  }
  $('#refresh').addEventListener('click', () => load(state.vendor));
  $('#original').addEventListener('change', () => {
    state.original = $('#original').checked;
    saveUi();
    render();
    translate(state.vendor);
  });
  setInterval(renderStatus, 30_000); // 'N분 전 확인'
  select(VENDORS.includes(ui.vendor) ? ui.vendor : VENDORS[0]);
}

init();

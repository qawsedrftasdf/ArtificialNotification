/* 팝업: 첫 화면은 장애 카드 + 알림 목록(확인 안 한 알림 + 이전 알림), 설정 버튼을 누르면 설정 화면
 * sounds.js(일반 스크립트)의 AIDN_SOUNDS·aidnPlaySound·aidnListCustomSounds·aidnSoundName 을 쓴다.
 */
import { DEFAULTS } from './shared/defaults.js';
import { SITE_NAME } from './shared/sites.js';
import { VENDORS, LEVEL_KO, STATUS_STEPS, snapEvery, fmtEvery } from './bg/status-parse.js';

const $ = (sel) => document.querySelector(sel);

const KIND = {
  notified: '알림 보냄',
  present: '보고 있어서 생략',
  followup: '같은 질문의 이어진 답변 → 조용히 표시',
  repeat: '같은 세션 반복 → 조용히 표시',
  disabled: '꺼 둔 사이트라 생략',
  closed: '탭이 닫혀서 생략',
  left: '다른 사이트로 옮겨 가서 생략',
  'no-message': '새 메시지 없음',
  superseded: '끝 신호를 놓친 이전 요청 정리',
  stale: '오래 멈춘 신호 정리',
  lost: '신호가 끊겨 끝을 확인 못 함',
  discarded: '크롬이 탭을 꺼서 확인 못 함 → 목록에 표시',
  frozen: '에너지 절약으로 탭이 멈춤 → 늦게 감지될 수 있음',
  bubble: '말풍선',
  outage: '장애 알림',
  recovered: '복구 알림',
  'status-error': '상태 페이지 확인 실패',
};
const SOURCE = {
  net: '네트워크', hook: '페이지 요청', dom: '화면', duet: 'Duet 활동', msg: '새 메시지',
  task: '작업 상태', browser: '크롬', test: '테스트', status: '상태 페이지',
};
const BRAND_LABEL = { chatgpt: 'ChatGPT · Codex · GPT Dots', claude: 'Claude · Claude Code · Duet', gemini: 'Gemini' };
const LEVEL_ORDER = { major: 0, minor: 1, maintenance: 2, info: 3 };
const STATUS_HOSTS = new Set(Object.values(VENDORS).map((V) => new URL(V.page).host));
// 칸으로 고르는 슬라이더: 슬라이더 값은 칸 번호, 저장 값은 그 칸의 값
const STEPS = { statusEverySec: STATUS_STEPS };

let cfg = { ...DEFAULTS };

/* ---------- 설정 화면 ---------- */
async function init() {
  cfg = await chrome.storage.sync.get(DEFAULTS);
  // 소리 목록: 기본 소리 + sounds 폴더에 넣은 파일(파일 이름이 곧 목록 이름, 개수 제한 없음)
  const presetSel = $('#sound-preset');
  const builtin = document.createElement('optgroup');
  builtin.label = '기본 소리';
  for (const [key, info] of Object.entries(AIDN_SOUNDS)) builtin.append(new Option(info.name, key));
  presetSel.append(builtin);
  let mine = [];
  try { mine = await aidnListCustomSounds(); } catch { /* 폴더를 읽지 못함 */ }
  const custom = document.createElement('optgroup');
  custom.label = '직접 넣은 소리';
  for (const m of mine) custom.append(new Option(m.name, m.key));
  if (cfg.soundPreset === 'custom') { // 예전 설정: custom.* 파일
    const legacy = mine.find((m) => m.name === 'custom');
    if (legacy) cfg.soundPreset = legacy.key;
  }
  const chosen = cfg.soundPreset;
  if ((chosen.startsWith('file:') || chosen === 'custom') && !mine.some((m) => m.key === chosen)) {
    custom.append(new Option(`${aidnSoundName(chosen)} (파일 없음)`, chosen));
  }
  if (custom.children.length) presetSel.append(custom);
  for (const el of document.querySelectorAll('[data-key]')) {
    const key = el.dataset.key;
    if (el.type === 'checkbox') el.checked = Boolean(cfg[key]);
    else if (STEPS[key]) el.value = String(Math.max(0, STEPS[key].indexOf(snapEvery(cfg[key]))));
    else el.value = cfg[key];
    el.addEventListener('change', () => save(el));
    if (el.type === 'range') el.addEventListener('input', syncUi);
  }
  syncUi();
  renderEvents();
  renderStatusLine();
}

function save(el) {
  let value = el.value;
  if (el.type === 'checkbox') value = el.checked;
  else if (STEPS[el.dataset.key]) value = STEPS[el.dataset.key][Number(el.value)] ?? DEFAULTS[el.dataset.key];
  else if (el.type === 'range' || el.dataset.num) value = Number(el.value);
  cfg[el.dataset.key] = value;
  chrome.storage.sync.set({ [el.dataset.key]: value });
  syncUi();
}

const checked = (key) => document.querySelector(`[data-key="${key}"]`).checked;
function syncUi() {
  const sound = checked('sound');
  $('#volume-row').classList.toggle('disabled', !sound);
  $('#preset-row').classList.toggle('disabled', !sound);
  $('#sound-hint').classList.toggle('disabled', !sound);
  $('#volume-out').textContent = `${document.querySelector('[data-key="volume"]').value}%`;
  const toolbar = checked('toolbarIcon');
  $('#rotate-row').classList.toggle('disabled', !toolbar);
  $('#count-row').classList.toggle('disabled', !toolbar);
  $('#rotate-out').textContent = `${(Number(document.querySelector('[data-key="rotateMs"]').value) / 1000).toFixed(1)}초`;
  $('#bubble-row').classList.toggle('disabled', !checked('bubble'));
  for (const el of document.querySelectorAll('.status-sub')) el.classList.toggle('disabled', !checked('statusWatch'));
  $('#every-out').textContent = fmtEvery(STATUS_STEPS[Number(document.querySelector('[data-key="statusEverySec"]').value)] ?? 60);
}

function setStatus(text, warn = false) {
  const el = $('#status');
  el.textContent = text;
  el.classList.toggle('warn', warn);
}

$('#test').addEventListener('click', async () => {
  const btn = $('#test');
  btn.disabled = true;
  setStatus('보내는 중…');
  try {
    const r = await chrome.runtime.sendMessage({ type: 'test' });
    if (!r || r.error) throw new Error(r?.error || '응답 없음');
    if (r.permission === 'denied') {
      setStatus('이 확장 프로그램의 알림이 Chrome에서 차단돼 있어요.\nChrome 설정에서 알림을 허용해 주세요.', true);
      return;
    }
    if (!r.desktop && !r.sound) {
      setStatus('데스크톱 알림과 알림음이 모두 꺼져 있어요.', true);
      return;
    }
    const lines = [];
    if (r.desktop) lines.push(r.notifyError ? `알림 실패: ${r.notifyError}` : '알림을 보냈어요. 화면 구석에 안 보이면 아래 ‘문제 해결’을 보세요.');
    if (r.sound) {
      if (r.soundError) lines.push(`소리 재생 실패: ${r.soundError}`);
      else lines.push(`알림음(${aidnSoundName(r.soundUsed)})을 재생했어요.${soundNoteText(r.soundNote)}`);
    }
    if (r.toolbarIcon && r.icons?.length) {
      const SRC = { custom: '직접 넣은 그림', favicon: '사이트 파비콘', glyph: '기본 글자' };
      const BR = { chatgpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude' };
      lines.push(`툴바 아이콘 미리보기 중 — ${r.icons.map((i) => `${BR[i.brand]}: ${SRC[i.source]}`).join(', ')}`);
    }
    setStatus(lines.join('\n'), Boolean(r.notifyError || r.soundError));
  } catch (e) {
    setStatus(`테스트 실패: ${e.message}`, true);
  } finally {
    btn.disabled = false;
    renderEvents();
  }
});

function soundNoteText(note) {
  const text = String(note || '');
  const i = text.indexOf(':');
  const kind = i < 0 ? text : text.slice(0, i);
  const file = i < 0 ? '' : text.slice(i + 1);
  if (kind === 'missing-custom') return `\nsounds 폴더에 '${file}' 파일이 없어 맑은 종으로 재생했어요.`;
  if (kind === 'bad-custom') return `\n'${file}' 파일을 재생할 수 없어 맑은 종으로 재생했어요.`;
  return '';
}

$('#sound-preview').addEventListener('click', async () => {
  try {
    const r = await aidnPlaySound($('#sound-preset').value, $('[data-key="volume"]').value);
    let note = '';
    if (r.missingCustom) note = `missing-custom:${r.missingCustom}`;
    if (r.badCustom) note = `bad-custom:${r.badCustom}`;
    setStatus(soundNoteText(note).trim(), Boolean(note));
  } catch (e) {
    setStatus(`소리 재생 실패: ${e.message}`, true);
  }
});

const timeText = (t) => new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const clock = (t) => new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

async function renderEvents() {
  const { events = [] } = await chrome.storage.session.get('events');
  if (!events.length) return;
  $('#events').replaceChildren(...events.slice(0, 8).map((e) => {
    const li = document.createElement('li');
    const time = document.createElement('time');
    time.textContent = timeText(e.t);
    const text = document.createElement('span');
    const who = e.source === 'status' ? `${VENDORS[e.site]?.name || e.site} 상태` : (SITE_NAME[e.site] || e.site);
    const parts = [who, KIND[e.kind] || e.kind];
    if (e.kind === 'outage' || e.kind === 'recovered' || e.kind === 'status-error') {
      if (e.detail) parts.push(`“${e.detail}”`);
    } else if (e.kind === 'notified' && e.detail) {
      parts.push(`${e.site === 'codex' ? '작업' : '세션'} “${e.detail.length > 18 ? `${e.detail.slice(0, 17)}…` : e.detail}”`);
    } else if (e.source && e.source !== 'test') {
      parts.push(SOURCE[e.source] || e.source);
    }
    if (e.notifyError || e.soundError) parts.push('오류');
    text.textContent = parts.join(' · ');
    li.append(time, text);
    return li;
  }));
}

/* ---------- 아이콘 ---------- */
function faviconUrl(pageUrl) {
  const url = new URL(chrome.runtime.getURL('/_favicon/'));
  url.searchParams.set('pageUrl', pageUrl);
  url.searchParams.set('size', '32');
  return url.toString();
}

// icons 폴더에 직접 넣은 그림(chatgpt.png 등)이 있으면 그걸, 없으면 사이트 파비콘을 쓴다.
function setServiceIcon(img, brand, pageUrl, onFail = null) {
  const list = brand ? ['png', 'webp', 'jpg', 'jpeg'].map((ext) => chrome.runtime.getURL(`icons/${brand}.${ext}`)) : [];
  if (pageUrl) list.push(faviconUrl(pageUrl));
  let i = 0;
  img.onerror = () => {
    i += 1;
    if (i < list.length) img.src = list[i];
    else onFail?.();
  };
  img.src = list[0];
}

// 대표 아이콘: icons/app.png 등을 넣었으면 그걸 보여 줌
(() => {
  const img = $('#app-icon');
  const list = ['png', 'webp', 'jpg', 'jpeg'].map((ext) => chrome.runtime.getURL(`icons/app.${ext}`));
  list.push(chrome.runtime.getURL('icons/icon48.png'));
  let i = 0;
  img.onerror = () => {
    i += 1;
    if (i < list.length) img.src = list[i];
  };
  img.src = list[0];
})();

function ago(t) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return new Date(t).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
}

const BRAND_PAGE = { chatgpt: 'https://chatgpt.com/', claude: 'https://claude.ai/', gemini: 'https://gemini.google.com/app' };

/* ---------- 장애 카드 ---------- */
function openStatus(url, vendor) {
  let target = VENDORS[vendor]?.page || VENDORS.openai.page;
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' && STATUS_HOSTS.has(u.host)) target = u.href;
  } catch { /* 업체 상태 페이지로 */ }
  chrome.tabs.create({ url: target });
  window.close();
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function outageCard(vendor, v, inc) {
  const V = VENDORS[vendor];
  const card = el('div', `outage lv-${inc.level}`);
  card.tabIndex = 0;
  card.setAttribute('role', 'link');
  card.dataset.vendor = vendor;
  card.dataset.id = inc.id;
  card.setAttribute('aria-label', `${V.name} ${LEVEL_KO[inc.level]}: ${inc.title}`);

  const icon = el('button', 'o-icon');
  icon.type = 'button';
  icon.title = `${V.name} 상태 페이지 열기 (${new URL(V.page).host})`;
  const img = document.createElement('img');
  img.alt = '';
  setServiceIcon(img, V.brand, BRAND_PAGE[V.brand], () => { icon.classList.add('glyph'); icon.dataset.letter = V.name[0]; });
  icon.append(img);
  icon.addEventListener('click', (ev) => { ev.stopPropagation(); openStatus(V.page, vendor); });

  const body = el('div', 'o-body');
  const meta = el('div', 'o-meta');
  meta.append(el('b', '', `${V.name} ${LEVEL_KO[inc.level]}`));
  if (inc.stage) meta.append(el('span', 'o-stage', inc.stage));
  const when = inc.startedAt || inc.updatedAt;
  if (when) {
    const t = el('time', '', `· ${ago(when)}`);
    t.dataset.at = String(when);
    meta.append(t);
  }
  body.append(meta, el('div', 'o-title', inc.title));

  // 마우스를 올리면(또는 키보드로 고르면) 펼쳐지는 자세한 내용
  const tip = el('div', 'o-tip');
  tip.setAttribute('role', 'note');
  const facts = [];
  if (inc.stage) facts.push(['단계', inc.stage]);
  if (inc.startedAt) facts.push(['시작', clock(inc.startedAt)]);
  if (inc.updatedAt) facts.push(['업데이트', clock(inc.updatedAt)]);
  if (inc.components?.length) facts.push(['영향', inc.components.join(', ')]);
  const dl = el('dl');
  for (const [k, val] of facts) dl.append(el('dt', '', k), el('dd', '', val));
  tip.append(dl);
  if (inc.update) tip.append(el('p', 'o-update', inc.update));
  const foot = v.error
    ? `상태 페이지 확인 실패(${v.error}) · 마지막 확인 ${v.okAt ? ago(v.okAt) : '없음'}`
    : `${new URL(V.page).host} · ${v.checkedAt ? `${ago(v.checkedAt)} 확인` : ''}`;
  tip.append(el('small', 'o-foot', `${foot} · 누르면 상태 페이지가 열려요`));
  body.append(tip);

  card.append(icon, body);
  card.addEventListener('click', () => openStatus(inc.url, vendor));
  card.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') openStatus(inc.url, vendor); });
  return card;
}

async function renderOutages() {
  const { statusState } = await chrome.storage.local.get('statusState');
  const vendors = statusState?.vendors || {};
  const cards = [];
  const bad = {}; // brand → 알림 단계(major/minor) 사건 수
  if (cfg.statusWatch) {
    for (const vendor of Object.keys(VENDORS)) {
      if (!cfg[`status_${vendor}`]) continue;
      const v = vendors[vendor];
      if (!v?.incidents?.length) continue;
      const list = [...v.incidents].sort((a, b) => (LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]) || ((b.startedAt || 0) - (a.startedAt || 0)));
      for (const inc of list) cards.push(outageCard(vendor, v, inc));
      const n = list.filter((i) => i.level === 'major' || i.level === 'minor').length;
      if (n) bad[VENDORS[vendor].brand] = n;
    }
  }
  const box = $('#outages');
  box.replaceChildren(...cards);
  box.hidden = cards.length === 0;
  for (const b of document.querySelectorAll('.brand')) {
    const n = bad[b.dataset.brand] || 0;
    b.classList.toggle('warn', n > 0);
    b.dataset.warn = n ? `${VENDORS[b.dataset.vendor].name} 장애 ${n}건 — 눌러서 상태 페이지 열기` : '';
    b.title = brandTitle(b);
  }
}

function brandTitle(b) {
  const label = BRAND_LABEL[b.dataset.brand];
  const n = Number(b.dataset.count || 0);
  const lines = [n ? `${label}: 확인 안 한 알림 ${n}개` : `${label}: 확인 안 한 알림 없음`];
  if (b.dataset.warn) lines.push(b.dataset.warn);
  return lines.join('\n');
}

async function renderStatusLine() {
  const { statusState } = await chrome.storage.local.get('statusState');
  const vendors = statusState?.vendors || {};
  const parts = [];
  for (const [vendor, V] of Object.entries(VENDORS)) {
    if (!cfg.statusWatch || !cfg[`status_${vendor}`]) continue;
    const v = vendors[vendor];
    if (!v?.checkedAt) parts.push(`${V.name} 확인 전`);
    else if (v.error) parts.push(`${V.name} 확인 실패(${v.error})`);
    else {
      const n = (v.incidents || []).length;
      parts.push(`${V.name} ${n ? `${n}건` : '정상'} · ${ago(v.checkedAt)}`);
    }
  }
  $('#status-checked').textContent = parts.length ? parts.join(' / ') : '장애 감시가 꺼져 있어요';
}

$('#status-check').addEventListener('click', async () => {
  const btn = $('#status-check');
  btn.disabled = true;
  btn.textContent = '확인 중…';
  try {
    await chrome.runtime.sendMessage({ type: 'status-check' });
  } catch { /* 결과는 저장값으로 다시 그림 */ }
  btn.disabled = false;
  btn.textContent = '지금 확인';
  renderStatusLine();
});

/* ---------- 알림 목록 ---------- */
const entryId = (p) => p.id || `${p.tabId}|main`;

async function tabOf(tabId) {
  if (!Number.isInteger(tabId)) return null;
  try { return await chrome.tabs.get(tabId); } catch { return null; }
}

function entryItem(p, tab, past) {
  const li = el('li', 'entry');
  li.dataset.id = entryId(p);
  const img = document.createElement('img');
  img.className = 'svc-icon';
  img.alt = '';
  setServiceIcon(img, p.brand, (tab && tab.url) || p.url || p.link || '');
  const body = el('div', 'body');
  const meta = el('div', 'meta');
  meta.append(el('b', 'svc', SITE_NAME[p.site] || p.site));
  const time = el('time', '', `· ${ago(p.at)}`);
  time.dataset.at = String(p.at);
  meta.append(time);
  const TAG = { 'needs-input': '확인 필요', discarded: '확인 못 함', error: '오류' };
  if (TAG[p.note]) meta.append(el('span', `tag${p.note === 'error' ? ' err' : ''}`, TAG[p.note]));
  body.append(meta, el('div', 'ttl', p.title || (tab ? (tab.title || '').replace(/^✅\s*/, '') : '') || '제목 없음'));
  if (p.preview) body.append(el('div', 'pv', p.preview));
  const btn = el('button', 'view-btn', '보기');
  btn.type = 'button';
  if (!tab && !p.link) {
    btn.disabled = true;
    btn.textContent = '닫힘';
    btn.title = '그 탭이 닫혔어요';
  }
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    const entry = past ? { ...p, id: '' } : p; // 지난 알림은 목록에서 지울 것이 없음
    await chrome.runtime.sendMessage({ type: 'open-entry', entry });
    window.close();
  });
  li.append(img, body, btn);
  return li;
}

async function renderPending() {
  const { pending = [] } = await chrome.storage.session.get('pending');
  const items = [];
  const counts = {};
  for (const p of [...pending].sort((a, b) => b.at - a.at)) {
    const tab = await tabOf(p.tabId);
    if (!tab) continue; // 닫힌 탭 (곧 정리됨)
    counts[p.brand] = (counts[p.brand] || 0) + 1;
    items.push(entryItem(p, tab, false));
  }
  $('#pending').replaceChildren(...items);
  $('#empty').hidden = items.length > 0;
  $('#clear-pending').hidden = items.length < 2;
  $('#list-title').textContent = items.length ? `확인 안 한 알림 ${items.length}개` : '확인 안 한 알림';
  for (const b of document.querySelectorAll('.brand')) {
    const n = counts[b.dataset.brand] || 0;
    b.classList.toggle('off', n === 0);
    b.dataset.count = String(n);
    b.querySelector('.count').textContent = n ? String(n > 99 ? '99+' : n) : '';
    b.title = brandTitle(b);
  }
}

async function renderHistory() {
  const { history = [], pending = [] } = await chrome.storage.session.get(['history', 'pending']);
  const items = [];
  for (const h of history) {
    if (pending.some((p) => entryId(p) === h.id && p.at <= h.at)) continue; // 아직 확인 안 한 것은 위 목록에
    items.push(entryItem(h, await tabOf(h.tabId), true));
    if (items.length >= 20) break;
  }
  $('#history').replaceChildren(...items);
  $('#history-empty').hidden = items.length > 0;
}

function brandIcons() {
  for (const b of document.querySelectorAll('.brand')) {
    setServiceIcon(b.querySelector('img'), b.dataset.brand, b.dataset.page, () => b.classList.add('glyph'));
    // 장애 중인 서비스 아이콘을 누르면 그 상태 페이지로
    b.addEventListener('click', () => {
      if (b.classList.contains('warn')) openStatus(VENDORS[b.dataset.vendor].page, b.dataset.vendor);
    });
  }
}

$('#toggle-history').addEventListener('click', async () => {
  const sec = $('#history-section');
  sec.hidden = !sec.hidden;
  $('#toggle-history').textContent = sec.hidden ? '이전 알림 보기' : '이전 알림 숨기기';
  if (!sec.hidden) await renderHistory();
});

// 설정 화면 ↔ 알림 목록
function showView(name) {
  $('#view-list').hidden = name !== 'list';
  $('#view-settings').hidden = name !== 'settings';
  if (name === 'settings') { renderEvents(); renderStatusLine(); } else renderOutages();
}
$('#open-settings').addEventListener('click', () => showView('settings'));
$('#back').addEventListener('click', () => showView('list'));

// 열려 있는 동안 "N분 전" 갱신
setInterval(() => {
  for (const t of document.querySelectorAll('time[data-at]')) t.textContent = `· ${ago(Number(t.dataset.at))}`;
}, 30_000);

// 말풍선 미리보기: 설정 창을 닫아야 말풍선을 열 수 있어서, 닫은 뒤 백그라운드가 띄운다
$('#bubble-preview').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'bubble-preview' });
  window.close();
});

// 설명서: 확장 폴더 안의 설명서.txt 를 새 탭으로 연다
$('#open-manual').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL(encodeURIComponent('설명서.txt')) });
  window.close();
});

// 진단: 지금 보고 있는 탭에서 감시 스크립트가 무엇을 보는지 (대화 내용 제외) 복사
$('#diag').addEventListener('click', async () => {
  const out = $('#diag-out');
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const r = await chrome.runtime.sendMessage({ type: 'diag', tabId: tab.id });
    out.value = JSON.stringify(r, null, 1);
    out.hidden = false;
    try {
      await navigator.clipboard.writeText(out.value);
      setStatus('진단 정보를 복사했어요. 대화창에 붙여넣어 주세요.');
    } catch {
      out.select();
      setStatus('아래 내용을 전체 선택해서 복사해 주세요.');
    }
  } catch (e) {
    setStatus(`진단 실패: ${e.message}`, true);
  }
});

$('#clear-pending').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'clear-pending' });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.events) renderEvents();
  if (area === 'session' && changes.pending) renderPending();
  if (area === 'session' && (changes.history || changes.pending) && !$('#history-section').hidden) renderHistory();
  if (area === 'local' && changes.statusState) { renderOutages(); renderStatusLine(); }
  if (area === 'sync') {
    for (const [k, c] of Object.entries(changes)) cfg[k] = c.newValue ?? DEFAULTS[k];
    if (Object.keys(changes).some((k) => k === 'statusWatch' || k.startsWith('status_'))) { renderOutages(); renderStatusLine(); }
  }
});

brandIcons();
renderPending();
if (location.hash === '#settings') showView('settings');
init().then(renderOutages);

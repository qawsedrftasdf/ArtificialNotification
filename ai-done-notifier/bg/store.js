/* 저장소 도우미: 서비스 워커는 수시로 꺼지므로 상태는 storage 에 둔다
 *   storage.session : 탭 상태(tab:<id>), 확인 안 한 알림(pending), 지난 알림(history), 최근 기록(events) — 브라우저를 닫으면 지워짐
 *   storage.sync    : 설정
 *   storage.local   : 장애 상태(statusState)
 */
import { DEFAULTS } from '../shared/defaults.js';
import { withTimings } from './episode.js';

// 같은 키의 작업을 순서대로 (읽고-고치고-쓰기 경합 방지)
const queues = new Map();
export function serial(key, fn) {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.then(fn);
  const tail = next.catch((e) => console.warn('[AI 답변 알림]', e));
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return next;
}

export const getSettings = () => chrome.storage.sync.get(DEFAULTS);

let debugOn = false;
let timingsCache = null;
chrome.storage.sync.get({ debug: false }).then((v) => { debugOn = v.debug; }, () => {});
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'sync' && ch.debug) debugOn = Boolean(ch.debug.newValue);
  if (area === 'session' && ch.__timings) timingsCache = null;
});
export const dlog = (...a) => { if (debugOn) console.log('[AI 답변 알림]', ...a); };

// 테스트에서만 storage.session.__timings 로 기다리는 시간을 줄인다
export async function getTimings() {
  if (!timingsCache) {
    const { __timings } = await chrome.storage.session.get('__timings');
    timingsCache = withTimings(__timings);
  }
  return timingsCache;
}

/* ---------- 탭 상태 ---------- */
const tabKey = (tabId) => `tab:${tabId}`;
export async function loadTab(tabId) {
  const k = tabKey(tabId);
  const st = (await chrome.storage.session.get(k))[k] || {};
  st.eps ||= {};        // 진행 중인 에피소드 (main, duet:<채널>:<스레드>)
  st.done ||= {};       // 에피소드 자리별 마지막 finalize 시각
  st.busy ||= {};       // 작업 중 표시 (탭 지키기)
  return st;
}
export const saveTab = (tabId, st) => chrome.storage.session.set({ [tabKey(tabId)]: st });
export const dropTab = (tabId) => chrome.storage.session.remove(tabKey(tabId));
export async function allTabStates() {
  const all = await chrome.storage.session.get(null);
  return Object.entries(all).filter(([k]) => k.startsWith('tab:')).map(([k, v]) => [Number(k.slice(4)), v]);
}

/* ---------- 최근 기록 (팝업 설정 화면 "최근 기록") ---------- */
export function logEvent(e) {
  dlog(e.kind, e.site || '', e.detail || '', e.heading || '');
  return serial('events', async () => {
    const { events = [] } = await chrome.storage.session.get('events');
    events.unshift({ t: Date.now(), ...e });
    await chrome.storage.session.set({ events: events.slice(0, 30) });
  });
}

/* ---------- 확인 안 한 알림 (툴바 아이콘·팝업 목록) ---------- */
export const entryId = (p) => p.id || `${p.tabId}|main`;
export async function loadPending() {
  return (await chrome.storage.session.get('pending')).pending || [];
}
export function addPending(entry) {
  if (entry?.tabId == null) return Promise.resolve();
  return serial('pending', async () => {
    const list = (await loadPending()).filter((p) => entryId(p) !== entry.id);
    list.push(entry);
    await chrome.storage.session.set({ pending: list.slice(-50) });
  });
}
export function editPending(drop) {
  return serial('pending', async () => {
    const list = await loadPending();
    const rest = list.filter((p) => !drop(p));
    if (rest.length !== list.length) await chrome.storage.session.set({ pending: rest });
    return rest.length !== list.length;
  });
}

export function addHistory(entry, heading) {
  return serial('history', async () => {
    const { history = [] } = await chrome.storage.session.get('history');
    history.unshift({ ...entry, heading, at: Date.now() });
    await chrome.storage.session.set({ history: history.slice(0, 50) });
  });
}

// 탭을 가리지 않는 기록 (세션·작업 단위 중복 방지). 1시간 지난 건 지운다. fn(기존) → { result, value }
export async function claimRecent(key, fn) {
  let result;
  await serial('recent', async () => {
    const { recent = {} } = await chrome.storage.session.get('recent');
    const r = fn(recent[key] || null);
    result = r.result;
    if (!r.value) return;
    const now = Date.now();
    for (const [k, v] of Object.entries(recent)) if (now - (v.at || 0) > 60 * 60_000) delete recent[k];
    recent[key] = r.value;
    await chrome.storage.session.set({ recent });
  });
  return result;
}

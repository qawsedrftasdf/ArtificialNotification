/* 서비스 장애 감시: 공식 상태 페이지를 주기적으로 읽어 장애가 생기거나 풀리면 알린다
 *   간격은 설정 statusEverySec(30초~10분, 기본 1분). Gemini 는 파일이 커서 최소 1분 (chrome.alarms 'status:<업체>')
 *   결과는 storage.local.statusState 에 두고, 툴바 아이콘(icon.js)과 팝업이 이것을 보고 그린다.
 *   요청에는 쿠키·로그인 정보를 싣지 않는다 (credentials: 'omit').
 */
import { VENDORS, parseVendor, diffIncidents, LEVEL_KO, periodSec, recentCheckMs } from './status-parse.js';
import { getSettings, serial, logEvent } from './store.js';

const FETCH_TIMEOUT_MS = 20_000;
const enabled = (cfg, v) => Boolean(cfg.statusWatch && cfg[`status_${v}`]);

async function loadState() {
  const { statusState } = await chrome.storage.local.get('statusState');
  const s = statusState && typeof statusState === 'object' ? statusState : {};
  s.vendors ||= {};
  return s;
}

async function fetchJson(url) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    // no-cache: 늘 서버에 확인하되, 바뀌지 않았으면 304 로 작게 받는다 (자주 확인해도 큰 파일을 매번 받지 않게)
    const res = await fetch(url, { credentials: 'omit', cache: 'no-cache', signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    throw new Error(e?.name === 'AbortError' ? '응답 없음(시간 초과)' : String(e?.message || e));
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- 주기 ---------- */
export async function start() {
  const cfg = await getSettings();
  const state = await loadState();
  for (const [v, V] of Object.entries(VENDORS)) {
    const name = `status:${v}`;
    if (!enabled(cfg, v)) {
      await chrome.alarms.clear(name);
      continue;
    }
    const sec = periodSec(cfg, v);
    const a = await chrome.alarms.get(name);
    if (a && Math.abs(a.periodInMinutes - sec / 60) < 0.001) continue;
    const last = state.vendors[v]?.checkedAt || 0;
    // 마지막 확인에서 한 주기가 지났으면 곧바로, 아니면 남은 시간 뒤에
    const when = Math.max(Date.now() + 3000, last + sec * 1000);
    await chrome.alarms.create(name, { when, periodInMinutes: sec / 60 });
  }
}

export const onAlarm = (vendor) => checkVendor(vendor);

export async function checkAll({ force = false } = {}) {
  const cfg = await getSettings();
  const out = {};
  for (const v of Object.keys(VENDORS)) {
    if (enabled(cfg, v)) out[v] = await checkVendor(v, { force });
  }
  return { ok: true, vendors: out };
}

/* ---------- 한 업체 확인 ---------- */
export function checkVendor(vendor, { force = false } = {}) {
  return serial('status', async () => {
    const V = VENDORS[vendor];
    if (!V) return null;
    const cfg = await getSettings();
    if (!enabled(cfg, vendor)) return { ok: false, skipped: true };
    const now = Date.now();
    const state = await loadState();
    const prev = state.vendors[vendor] || { incidents: [], alerted: {} };
    // 알람이 몰려 깨어난 경우 등: 주기의 절반(최대 1분) 안에 확인했으면 다시 읽지 않음 (지금 확인 버튼은 예외)
    if (!force && prev.checkedAt && now - prev.checkedAt < recentCheckMs(periodSec(cfg, vendor))) return { ok: !prev.error, cached: true };

    let incidents;
    try {
      incidents = parseVendor(vendor, await fetchJson(V.api), now);
    } catch (e) {
      const error = String(e?.message || e).slice(0, 120);
      state.vendors[vendor] = { ...prev, checkedAt: now, error };
      await chrome.storage.local.set({ statusState: state });
      if (prev.error !== error) logEvent({ site: vendor, source: 'status', kind: 'status-error', detail: error });
      return { ok: false, error };
    }

    // 알림을 끈 동안에는 "알린 사건" 기록도 두지 않는다 (보내지 않은 알림의 복구 알림 방지)
    const notify = Boolean(cfg.statusNotify);
    const d = diffIncidents(notify ? prev.alerted : {}, incidents);
    state.vendors[vendor] = { checkedAt: now, okAt: now, error: '', incidents, alerted: notify ? d.alerted : {} };
    await chrome.storage.local.set({ statusState: state });
    if (notify) {
      for (const a of d.alerts) await notifyIncident(vendor, a);
      if (cfg.statusRecovery) for (const r of d.recovered) await notifyRecovered(vendor, r);
    }
    return { ok: true, count: incidents.length, alerts: d.alerts.length, recovered: d.recovered.length };
  });
}

/* ---------- 알림 ---------- */
let seq = 0;
const uid = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

async function remember(nid, url) {
  const { statusTargets = {} } = await chrome.storage.session.get('statusTargets');
  statusTargets[nid] = url;
  const ids = Object.keys(statusTargets);
  if (ids.length > 30) ids.slice(0, ids.length - 30).forEach((k) => delete statusTargets[k]);
  await chrome.storage.session.set({ statusTargets });
}

async function show(vendor, opts, url, log) {
  const nid = `status:${vendor}:${uid()}`; // 알림마다 새 id (Windows 는 같은 id 를 다시 쓰면 팝업 없이 넣음)
  try {
    await chrome.notifications.create(nid, {
      type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), priority: 2, ...opts,
    });
    await remember(nid, url);
    log.nid = nid;
  } catch (e) {
    log.notifyError = String(e?.message || e);
  }
  await logEvent(log);
}

function notifyIncident(vendor, { incident: inc, kind }) {
  const V = VENDORS[vendor];
  const heading = kind === 'worse' ? `⚠️ ${V.name} 장애가 커졌어요` : `⚠️ ${V.name} ${LEVEL_KO[inc.level]}`;
  const context = [inc.stage, inc.components.slice(0, 3).join(', ')].filter(Boolean).join(' · ') || new URL(V.page).host;
  return show(vendor, { title: heading, message: inc.title, contextMessage: context.slice(0, 120) }, inc.url || V.page,
    { site: vendor, source: 'status', kind: 'outage', heading, detail: inc.title.slice(0, 40) });
}

function notifyRecovered(vendor, r) {
  const V = VENDORS[vendor];
  const heading = `✅ ${V.name} 복구됨`;
  return show(vendor, {
    title: heading, message: r.title || '장애가 해결됐어요', contextMessage: `${new URL(V.page).host} 에서 해결로 표시했어요`,
  }, r.url || V.page, { site: vendor, source: 'status', kind: 'recovered', heading, detail: String(r.title || '').slice(0, 40) });
}

// 상태 페이지 주소만 연다 (다른 주소면 그 업체 상태 페이지로)
const ALLOWED = new Set(Object.values(VENDORS).map((V) => new URL(V.page).host));
export function safeStatusUrl(url, vendor) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' && ALLOWED.has(u.host)) return u.href;
  } catch { /* 이상한 주소 */ }
  return VENDORS[vendor]?.page || VENDORS.openai.page;
}

export async function onNotificationClicked(nid) {
  chrome.notifications.clear(nid);
  const vendor = nid.split(':')[1];
  const { statusTargets = {} } = await chrome.storage.session.get('statusTargets');
  try {
    const tab = await chrome.tabs.create({ url: safeStatusUrl(statusTargets[nid], vendor) });
    await chrome.windows.update(tab.windowId, { focused: true });
  } catch { /* 창이 없음 */ }
}

// 설정이 바뀌면 주기를 다시 맞추고, 새로 켰으면 바로 한 번 확인
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'sync') return;
  const keys = ['statusWatch', 'statusEverySec', ...Object.keys(VENDORS).map((v) => `status_${v}`)].filter((k) => ch[k]);
  if (!keys.length) return;
  start().then(() => {
    if (keys.some((k) => ch[k].newValue === true)) checkAll();
  });
});

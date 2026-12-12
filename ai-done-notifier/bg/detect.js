/* 감지: 신호(네트워크·페이지·화면) → 에피소드 → 끝나면 알릴지 판단
 * 에피소드 상태는 storage.session 의 탭 상태에 두고, 끝을 기다리는 타이머는 setTimeout + chrome.alarms(백업) 둘 다 건다.
 * 서비스 워커가 꺼졌다 켜져도 resumeAll() 이 밀린 에피소드를 이어서 처리한다.
 */
import { siteOfPage, siteOfStream, isGeminiPulse, sessionIdOf, brandOf, SITE_NAME } from '../shared/sites.js';
import { apply, sweep, isDue, nextCheck, isActive, hold, expireAt, isExpired } from './episode.js';
import { shouldFollowupQuiet, isCcRepeat, turnReliable, flashText, netError, isDotsInterim } from './policy.js';
import {
  serial, getSettings, getTimings, loadTab, saveTab, allTabStates, logEvent, addPending, claimRecent, dlog,
} from './store.js';
import { askPage, tabView, lookingAtUrlPart, makeEntry, alertUser, cleanTitle } from './alert.js';
import { setBusy } from './keep.js';

const MAIN = 'main';

/* ---------- 신호 받기 ---------- */

export function onBeforeRequest(d) {
  if (d.tabId < 0 || d.method !== 'POST') return;
  const site = siteOfStream(d.url);
  if (site) feed(d.tabId, MAIN, { type: 'on', id: `net:${d.requestId}`, kind: 'net', site });
}

export function onPulseRequest(d) {
  if (d.tabId >= 0 && isGeminiPulse(d.url)) feed(d.tabId, MAIN, { type: 'pulse', site: 'gemini' }, { quietIfNone: true });
}

function netEnd(d, error) {
  if (d.tabId < 0 || d.method !== 'POST') return;
  const site = siteOfStream(d.url);
  if (site) feed(d.tabId, MAIN, { type: 'off', id: `net:${d.requestId}`, kind: 'net', site, error });
}
// 사용자 중지·페이지가 닫은 스트림은 보통의 끝, HTTP 오류·연결 끊김은 "오류로 끝남" (policy.netError).
export const onNetEnd = (d) => netEnd(d, netError(d));

// content.js 가 보내는 메시지. 처리했으면 true.
export function onPageMessage(msg, sender) {
  const tabId = sender.tab?.id;
  if (tabId == null || !msg) return false;
  const frameId = sender.frameId ?? 0;
  const site = siteOfPage(sender.url || sender.tab.url);
  const dom = `dom:${frameId}`;
  switch (msg.type) {
    case 'gen':
      if (!site) return true;
      feed(tabId, MAIN, msg.on
        ? { type: 'on', id: dom, kind: 'dom', site }
        : { type: 'off', id: dom, kind: 'dom', site, since: msg.since, info: msg.info, agent: msg.agent }, { frameId });
      return true;
    case 'beat':
      feed(tabId, MAIN, { type: 'beat', id: dom, at: msg.at, agent: msg.agent }, { quietIfNone: true });
      return true;
    case 'hook':
      if (!site) return true;
      feed(tabId, MAIN, msg.phase === 'start'
        ? { type: 'on', id: `hook:${frameId}:${msg.id}`, kind: 'hook', site }
        : { type: 'off', id: `hook:${frameId}:${msg.id}`, kind: 'hook', site }, { frameId });
      return true;
    case 'pulse':
      if (site) feed(tabId, MAIN, { type: 'pulse', site, newMsg: Boolean(msg.newMsg), info: msg.info }, { frameId });
      return true;
    case 'duet': {
      const ekey = `duet:${String(msg.chan || '').slice(0, 80)}:${String(msg.root || '').slice(0, 80) || MAIN}`;
      feed(tabId, ekey, msg.working
        ? { type: 'on', id: 'duet', kind: 'duet', site: 'duet' }
        : { type: 'off', id: 'duet', kind: 'duet', site: 'duet' }, { frameId });
      return true;
    }
    case 'duet-closed': // Duet 활동 스트림이 닫힘: duetReconnect(15초) 안에 다시 연결돼 상태가 오지 않으면 그 채널 에피소드는 버림
      closeDuet(tabId, String(msg.chan || '').slice(0, 80));
      return true;
    case 'session-end':
      onSessionEnd(tabId, frameId, msg);
      return true;
    case 'task-end':
      if (msg.site === 'codex' && typeof msg.taskId === 'string') onCodexTask(tabId, msg);
      return true;
    default:
      return false;
  }
}

/* ---------- 에피소드 진행 ---------- */

const timers = new Map(); // tabId → { at, timer }

function feed(tabId, ekey, ev, { frameId = null, quietIfNone = false } = {}) {
  return serial(tabId, async () => {
    const t = await getTimings();
    const st = await loadTab(tabId);
    const before = st.eps[ekey] || null;
    if (!before && quietIfNone) return; // 진행 중인 에피소드가 없으면 할 일 없음 (Gemini 재조회, 심장 박동)
    const now = Date.now();
    const ep = apply(before, ev, now, t, st.done[ekey] || 0);
    if (!ep) return;
    if (ep.dropped?.length) {
      for (const id of ep.dropped) logEvent({ site: ep.site, kind: 'superseded', detail: id.split(':')[0] });
      delete ep.dropped;
    }
    st.eps[ekey] = ep;
    if (frameId != null && (ev.kind === 'dom' || ev.type === 'pulse')) st.frameId = frameId;
    if (!before) dlog('에피소드 시작', tabId, ekey, ep.site, ev.kind || ev.type);
    await saveTab(tabId, st);
    schedule(tabId, st, t);
    syncBusy(tabId, st);
  });
}

function syncBusy(tabId, st) {
  const busy = Object.values(st.eps).some(isActive);
  if (Boolean(st.busy.ep) !== busy) setBusy(tabId, 'ep', busy);
}

function schedule(tabId, st, t) {
  let next = 0;
  for (const ep of Object.values(st.eps)) {
    const n = nextCheck(ep, t);
    if (n && (!next || n < next)) next = n;
  }
  const cur = timers.get(tabId);
  if (!next) {
    if (cur) clearTimeout(cur.timer);
    timers.delete(tabId);
    chrome.alarms.clear(`ep:${tabId}`);
    return;
  }
  if (cur && cur.at === next) return;
  if (cur) clearTimeout(cur.timer);
  const delay = Math.max(0, next - Date.now()) + 20;
  timers.set(tabId, { at: next, timer: setTimeout(() => { timers.delete(tabId); check(tabId); }, delay) });
  // 서비스 워커가 그 사이 꺼져도 깨워 주는 백업 (압축해제 확장은 30초 하한이 없음)
  chrome.alarms.create(`ep:${tabId}`, { when: next + 1500 });
}

export async function check(tabId) {
  const due = [];
  await serial(tabId, async () => {
    const t = await getTimings();
    const st = await loadTab(tabId);
    const now = Date.now();
    for (const [ekey, ep] of Object.entries(st.eps)) {
      const { dropped } = sweep(ep, now, t);
      for (const id of dropped) logEvent({ site: ep.site, kind: 'stale', detail: id.split(':')[0] });
      if (isExpired(ep, now)) { // 신호가 끊겨 끝을 알 수 없게 됨 → 알리지 않고 버림
        delete st.eps[ekey];
        logEvent({ site: ep.site, kind: 'lost' });
        continue;
      }
      if (isDue(ep, now)) {
        due.push([ekey, ep]);
        delete st.eps[ekey];
        st.done[ekey] = now;
      }
    }
    await saveTab(tabId, st);
    schedule(tabId, st, t);
    syncBusy(tabId, st);
  });
  for (const [ekey, ep] of due) {
    try {
      await finalize(tabId, ekey, ep);
    } catch (e) {
      console.warn('[AI 답변 알림] finalize', e);
    }
  }
}

// 서비스 워커가 (다시) 켜질 때: 저장된 에피소드를 이어서 처리
export async function resumeAll() {
  const t = await getTimings();
  for (const [tabId, raw] of await allTabStates()) {
    if (!raw?.eps || !Object.keys(raw.eps).length) continue;
    try {
      await chrome.tabs.get(tabId);
    } catch {
      await chrome.storage.session.remove(`tab:${tabId}`);
      continue;
    }
    const st = await loadTab(tabId);
    if (Object.values(st.eps).some((ep) => isDue(ep, Date.now()))) check(tabId);
    else schedule(tabId, st, t);
  }
}

function closeDuet(tabId, chan) {
  return serial(tabId, async () => {
    const t = await getTimings();
    const st = await loadTab(tabId);
    const prefix = `duet:${chan}:`;
    let changed = false;
    for (const [ekey, ep] of Object.entries(st.eps)) {
      if (ekey.startsWith(prefix) && isActive(ep)) {
        expireAt(ep, Date.now() + t.duetReconnect);
        changed = true;
      }
    }
    if (!changed) return;
    await saveTab(tabId, st);
    schedule(tabId, st, t);
  });
}

export function forgetTab(tabId) {
  const cur = timers.get(tabId);
  if (cur) clearTimeout(cur.timer);
  timers.delete(tabId);
  chrome.alarms.clear(`ep:${tabId}`);
}

// 페이지를 새로 불러오면 예전 페이지의 화면 신호는 무효 (새 페이지가 다시 보고함).
// 새로 고침이면 새 페이지가 "아직 생성 중"을 다시 알릴 수 있게 잠깐(8초) 더 기다린다.
const RELOAD_GRACE_MS = 8000;
export function onNavigate(tabId) {
  return serial(tabId, async () => {
    const st = await loadTab(tabId);
    const eps = Object.values(st.eps);
    if (!eps.length) return;
    const now = Date.now();
    const t = await getTimings();
    for (const ep of eps) {
      for (const [id, s] of Object.entries(ep.src)) if (s.kind !== 'net') delete ep.src[id];
      hold(ep, now + RELOAD_GRACE_MS, now, t);
    }
    await saveTab(tabId, st);
    schedule(tabId, st, t);
    syncBusy(tabId, st);
  });
}

// 작업 중에 크롬이 탭을 꺼 버리거나(메모리 부족 등) 멈추면 기록한다.
export async function onTabLost(tabId, tab, kind) {
  let site = '';
  await serial(tabId, async () => {
    const st = await loadTab(tabId);
    const active = Object.values(st.eps).some(isActive) || Object.keys(st.busy).length > 0;
    if (!active) return;
    site = siteOfPage(tab.url) || Object.values(st.eps)[0]?.site || '';
    if (kind === 'discarded') {
      st.eps = {}; // 페이지가 사라졌으므로 다시 열릴 때 새로 보고받는다
      st.busy = {};
      if (st.keptAlive) chrome.tabs.update(tabId, { autoDiscardable: true }).catch(() => {});
      st.keptAlive = false;
      chrome.alarms.clear(`keep:${tabId}`);
      forgetTab(tabId);
    }
    await saveTab(tabId, st);
  });
  if (!site) return;
  await logEvent({ site, source: 'browser', kind });
  if (kind !== 'discarded') return;
  // 끝났는지 알 수 없게 됐으므로 소리 없이 목록에 남겨 둔다
  await addPending({
    ...makeEntry(tabId, site, { url: tab.url || '' }, {
      title: cleanTitle(tab.title),
      preview: `메모리가 부족해 크롬이 이 탭을 잠시 껐어요. ${SITE_NAME[site] || 'AI'}가 끝났는지 확인하지 못했으니 눌러서 확인하세요.`,
    }),
    note: 'discarded',
  });
}

/* ---------- 끝난 에피소드: 알릴지 판단 ---------- */

async function finalize(tabId, ekey, ep) {
  const cfg = await getSettings();
  const { site } = ep;
  const base = { site, source: ep.last || 'net' };
  if (!cfg[`site_${site}`]) return logEvent({ ...base, kind: 'disabled' });

  const st0 = await loadTab(tabId);
  const frameId = st0.frameId ?? 0;
  const page = await askPage(tabId, { type: 'query' }, 1000, frameId);
  // 보고 있는지는 최상위 문서 기준 (iframe 은 그 안을 클릭했을 때만 포커스가 잡힘)
  const top = frameId ? ((await askPage(tabId, { type: 'query' }, 800, 0)) || page) : page;
  const view = await tabView(tabId, top);
  if (!view.exists) return logEvent({ ...base, kind: 'closed' });

  // 그 사이 다른 사이트로 옮겨 갔으면 알리지 않음
  const nowSite = siteOfPage(view.url);
  if (!nowSite || brandOf(nowSite) !== brandOf(site)) return logEvent({ ...base, kind: 'left' });

  // 페이지의 최신 모습이 우선, 페이지가 답하지 않으면(멈춘 탭) 끝날 때 받아 둔 정보
  const info = { ...(ep.info || {}) };
  if (page) {
    for (const k of ekey === MAIN ? Object.keys(page) : ['preview', 'title']) {
      if (page[k] !== '' && page[k] != null) info[k] = page[k];
    }
  }
  if (!info.title) info.title = cleanTitle(view.title);
  const needsInput = ekey === MAIN && Boolean(info.needsInput);
  const turn = ekey === MAIN ? String(info.turn || '') : '';
  const now = Date.now();

  if (site === 'dots' && !ep.newMsgs) return logEvent({ ...base, kind: 'no-message' });
  // Dots 가 "생각 중"·"~해 볼게요" 같은 중간 안내만 남기고 멈춘 것 → 알리지 않음 (결과 메시지가 오면 그때 알림)
  if (site === 'dots' && isDotsInterim(info)) return logEvent({ ...base, kind: 'interim' });

  const ccKey = site === 'claudecode' ? `cc:${sessionIdOf(view.url) || `tab${tabId}`}` : '';
  if (cfg.onlyWhenAway && view.looking) {
    if (ccKey) await claimRecent(ccKey, () => ({ value: { at: now, turn } }));
    return logEvent({ ...base, kind: 'present' });
  }

  const entry = makeEntry(tabId, site, view, info, ekey, frameId);
  if (needsInput) entry.note = 'needs-input';
  if (ep.error) entry.note = 'error';

  // Claude Code: 같은 세션이 같은 질문으로 다시 멈춘 것 → 소리 없이 목록에만
  if (ccKey) {
    const repeat = await claimRecent(ccKey, (rec) => (isCcRepeat(rec, now, turn, false)
      ? { result: true } : { result: false, value: { at: now, turn } }));
    if (repeat) {
      await addPending(entry);
      return logEvent({ ...base, kind: 'repeat' });
    }
  }

  await addPending(entry);
  if (ekey === MAIN) {
    // 같은 질문에 이미 알렸고 아직 그 탭을 안 봤으면 뒤이은 답변 조각은 조용히
    if (shouldFollowupQuiet(st0, turn, needsInput)) {
      if (cfg.titleFlash) askPage(tabId, { type: 'alerted', flash: true, text: flashText(site) });
      return logEvent({ ...base, kind: 'followup' });
    }
    if (turnReliable(turn)) {
      await serial(tabId, async () => {
        const st = await loadTab(tabId);
        st.notifiedTurn = turn;
        st.notifiedAt = now;
        await saveTab(tabId, st);
      });
    }
  }
  await alertUser(tabId, site, cfg, {
    title: info.title, preview: info.preview, needsInput, error: ep.error, frameId,
  }, base.source, entry);
}

export async function markSeen(tabId) {
  await serial(tabId, async () => {
    const st = await loadTab(tabId);
    st.seenAt = Date.now();
    await saveTab(tabId, st);
  });
}

/* ---------- Claude Code 사이드바: 다른 세션이 끝남 (세션 단위로 바로 판단) ---------- */
async function onSessionEnd(tabId, frameId, msg) {
  const cfg = await getSettings();
  const base = { site: 'claudecode', source: 'dom', detail: String(msg.title || '').slice(0, 40) };
  if (!cfg.site_claudecode) return logEvent({ ...base, kind: 'disabled' });
  const sid = String(msg.key || msg.title || '').slice(0, 120);
  if (!sid) return undefined;
  const now = Date.now();
  if (cfg.onlyWhenAway && /^session_/.test(sid) && await lookingAtUrlPart(sid)) {
    await claimRecent(`cc:${sid}`, () => ({ value: { at: now, turn: '' } }));
    return logEvent({ ...base, kind: 'present' });
  }
  const repeat = await claimRecent(`cc:${sid}`, (rec) => (isCcRepeat(rec, now, '', true)
    ? { result: true } : { result: false, value: { at: now, turn: '' } }));
  if (repeat) return logEvent({ ...base, kind: 'repeat' });
  const view = await tabView(tabId, null);
  if (!view.exists) return undefined;
  let origin = 'https://claude.ai';
  try { origin = new URL(view.url).origin; } catch { /* 기본값 */ }
  if (origin === 'https://a.claude.ai') origin = 'https://claude.ai';
  const isId = /^session_/.test(sid);
  const entry = {
    ...makeEntry(tabId, 'claudecode', view, { title: msg.title }, `s:${sid}`, frameId),
    sessionKey: sid, matchKey: isId ? sid : '', link: isId ? `${origin}/code/${sid}` : '',
  };
  await addPending(entry);
  return alertUser(tabId, 'claudecode', cfg, {
    session: String(msg.title || sid), sessionKey: sid, frameId,
  }, 'dom', entry);
}

/* ---------- Codex 작업 완료: 여러 탭이 같은 작업 목록을 보므로 작업 단위로 한 번만 ---------- */
async function onCodexTask(tabId, msg) {
  const cfg = await getSettings();
  if (!cfg.site_codex) return logEvent({ site: 'codex', source: 'task', kind: 'disabled' });
  if (!(msg.endedAt - msg.startedAt >= 1000)) return undefined;
  const gkey = `codex:${msg.taskId}`;
  const fresh = await claimRecent(gkey, (rec) => (rec && rec.at >= msg.startedAt
    ? { result: false } : { result: true, value: { at: Date.now() } }));
  if (!fresh) return undefined;
  const view = await tabView(tabId, await askPage(tabId, { type: 'query' }, 1000, 0));
  if (!view.exists) return undefined;
  let origin = 'https://chatgpt.com';
  let path = '';
  try { const u = new URL(view.url); origin = u.origin; path = u.pathname; } catch { /* 기본값 */ }
  const looking = (view.looking && (view.url.includes(msg.taskId) || /^\/codex\/?$/.test(path)))
    || await lookingAtUrlPart(msg.taskId);
  if (cfg.onlyWhenAway && looking) return logEvent({ site: 'codex', source: 'task', kind: 'present' });
  const failed = msg.result === 'failed';
  const title = String(msg.title || '').trim().slice(0, 120) || 'Codex 작업';
  const entry = {
    ...makeEntry(tabId, 'codex', view, { title, preview: failed ? '작업이 실패했어요' : '작업이 끝났어요' }, gkey, 0),
    matchKey: msg.taskId, link: `${origin}/codex/tasks/${msg.taskId}`,
  };
  await addPending(entry);
  return alertUser(tabId, 'codex', cfg, {
    title, message: title, failed, preview: entry.preview,
    context: failed ? '작업이 실패했어요. 눌러서 확인하세요.' : 'Codex 작업이 끝났어요. 눌러서 확인하세요.',
  }, 'task', entry);
}

/* AI 답변 완료 알림 — 백그라운드(서비스 워커) 진입점
 * 모든 리스너는 여기 최상위에서 바로 등록한다 (MV3: 워커가 깨어날 때 이벤트를 놓치지 않도록).
 */
import { NET_FILTER, PULSE_FILTER, PAGE_MATCHES, siteOfPage } from '../shared/sites.js';
import { getSettings, loadTab, saveTab, dropTab, logEvent, editPending, serial } from './store.js';
import * as detect from './detect.js';
import * as alert from './alert.js';
import { refreshIcon, isRotating } from './icon.js';
import { setBusy, releaseKeep, clearFrameBusy } from './keep.js';
import * as status from './status.js';

/* ---------- 네트워크 ---------- */
chrome.webRequest.onBeforeRequest.addListener(detect.onBeforeRequest, NET_FILTER);
chrome.webRequest.onBeforeRequest.addListener(detect.onPulseRequest, PULSE_FILTER);
chrome.webRequest.onCompleted.addListener(detect.onNetEnd, NET_FILTER);
chrome.webRequest.onErrorOccurred.addListener(detect.onNetEnd, NET_FILTER);

/* ---------- 페이지·팝업 메시지 ---------- */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen' || msg.target === 'bubble') return undefined;
  if (sender.tab && detect.onPageMessage(msg, sender)) return undefined;
  const tabId = sender.tab?.id;
  const reply = (p) => {
    p.then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  };
  switch (msg.type) {
    case 'busy':
      if (tabId != null) setBusy(tabId, `f${sender.frameId ?? 0}`, Boolean(msg.busy));
      return undefined;
    case 'seen':
      if (tabId != null) {
        alert.clearTabNotifications(tabId);
        alert.clearPending(tabId, sender.tab?.url || '');
        detect.markSeen(tabId);
      }
      return undefined;
    case 'open-entry': return reply(alert.openEntry(msg.entry).then((ok) => ({ ok })));
    case 'clear-pending': return reply(chrome.storage.session.set({ pending: [] }).then(() => ({ ok: true })));
    case 'test': return reply(alert.runTest());
    case 'diag': return reply(runDiag(msg.tabId));
    case 'bubble-preview':
      // 설정 팝업이 닫힌 뒤에 띄운다 (팝업이 열려 있으면 다른 팝업을 열 수 없음)
      setTimeout(() => alert.showBubble({
        site: 'test', brand: 'test', heading: '✅ 말풍선 미리보기', tabId: null,
        title: '답변이 끝나면 여기에 이렇게 떠요', preview: '',
      }).then((r) => logEvent({ site: 'test', source: 'test', kind: 'bubble', detail: r })), 400);
      sendResponse({ ok: true });
      return undefined;
    case 'status-check': return reply(status.checkAll({ force: true }));
    default: return undefined;
  }
});

/* ---------- 알람 ---------- */
chrome.alarms.onAlarm.addListener((alarm) => {
  const { name } = alarm;
  if (name.startsWith('ep:')) detect.check(Number(name.slice(3)));
  else if (name.startsWith('keep:')) releaseKeep(Number(name.slice(5)));
  else if (name.startsWith('status:')) status.onAlarm(name.slice(7));
  else if (name === 'icon-keepalive' && !isRotating()) refreshIcon();
});

/* ---------- 알림 클릭 ---------- */
chrome.notifications.onClicked.addListener((id) => {
  if (id.startsWith('ai-done:')) alert.onNotificationClicked(id);
  else if (id.startsWith('status:')) status.onNotificationClicked(id);
});

/* ---------- 탭 ---------- */
async function seenTab(tabId, url) {
  await alert.clearPending(tabId, url);
  await detect.markSeen(tabId);
}

chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  try {
    if ((await chrome.windows.get(windowId)).focused) await seenTab(tabId, (await chrome.tabs.get(tabId)).url || '');
  } catch { /* 무시 */ }
});

chrome.tabs.onUpdated.addListener(async (tabId, change, tab) => {
  if (change.discarded === true) detect.onTabLost(tabId, tab, 'discarded');
  if (change.frozen === true) detect.onTabLost(tabId, tab, 'frozen');
  if (change.status === 'loading' && change.url) {
    detect.onNavigate(tabId);
    clearFrameBusy(tabId);
  }
  if (change.url && tab.active) {
    try {
      if ((await chrome.windows.get(tab.windowId)).focused) await alert.clearPending(tabId, change.url);
    } catch { /* 무시 */ }
  }
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (tab) await seenTab(tab.id, tab.url || '');
  } catch { /* 무시 */ }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  dropTab(tabId);
  detect.forgetTab(tabId);
  chrome.alarms.clear(`keep:${tabId}`);
  editPending((p) => p.tabId === tabId);
});

chrome.tabs.onReplaced.addListener(async (added, removed) => {
  // 탭 id 가 바뀌는 경우: 상태와 목록을 새 id 로 옮긴다
  const old = await loadTab(removed);
  await dropTab(removed);
  detect.forgetTab(removed);
  await saveTab(added, old);
  await serial('pending', async () => {
    const { pending = [] } = await chrome.storage.session.get('pending');
    for (const p of pending) {
      if (p.tabId === removed) {
        p.tabId = added;
        p.id = `${added}|${p.key || 'main'}`;
      }
    }
    await chrome.storage.session.set({ pending });
  });
  try {
    const tab = await chrome.tabs.get(added);
    if (tab.discarded) await detect.onTabLost(added, tab, 'discarded');
  } catch { /* 무시 */ }
});

/* ---------- 진단 (팝업 › 문제 해결 › 진단 정보 복사). 대화 내용은 담지 않는다 ---------- */
async function runDiag(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const cfg = await getSettings();
  const mask = (u) => String(u || '').replace(/(session|chan|task)_[A-Za-z0-9_-]+/g, '$1_…');
  let frames = [];
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => window.__aiDoneNotifier?.diag?.() || { loaded: false, url: location.origin + location.pathname, top: window === window.top },
    });
    frames = results.map((r) => ({ frameId: r.frameId, ...(r.result || {}) }));
  } catch (e) {
    frames = [{ error: String(e) }];
  }
  const st = await loadTab(tabId);
  const { events = [] } = await chrome.storage.session.get('events');
  let tabUrl = '';
  try { const u = new URL(tab.url); tabUrl = mask(u.origin + u.pathname); } catch { /* 무시 */ }
  return {
    version: chrome.runtime.getManifest().version,
    chrome: (navigator.userAgent.match(/Chrome\/[\d.]+/) || [''])[0],
    tab: tabUrl,
    site: siteOfPage(tab.url),
    tabState: { discarded: tab.discarded, frozen: tab.frozen, autoDiscardable: tab.autoDiscardable, keptAlive: Boolean(st.keptAlive), busy: Object.keys(st.busy) },
    episodes: Object.fromEntries(Object.entries(st.eps).map(([k, ep]) => [mask(k), {
      site: ep.site, sources: Object.values(ep.src).map((s) => s.kind), settling: Boolean(ep.settleAt), newMsgs: ep.newMsgs,
    }])),
    settings: Object.fromEntries(Object.entries(cfg).filter(([k]) => k.startsWith('site_') || k === 'onlyWhenAway' || k === 'keepAlive')),
    detectorFrame: st.frameId ?? null,
    frames: frames.map((f) => ({ ...f, url: mask(f.url) })),
    recent: events.slice(0, 8).map((e) => `${new Date(e.t).toLocaleTimeString('ko-KR', { hour12: false })} ${e.site}/${e.kind}/${e.source || ''}${e.detail ? `/${e.detail}` : ''}`),
  };
}

/* ---------- 설치·업데이트·시작 ---------- */
export const versionLess = (a, b) => {
  const pa = String(a || '0').split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0);
  return false;
};

// 이전 버전에서 올라올 때 한 번만 설정을 옮긴다 (3.0.0: Claude 채팅 알림 기본 켬).
// 폴더를 덮어쓰고 크롬을 다시 켜는 식으로 올리면 onInstalled·onStartup 이 오지 않을 수 있어서(직접 확인),
// 서비스 워커가 켜질 때마다 local 의 기록(migratedTo)을 보고 판단한다.
const SETTINGS_VERSION = '3.0.0';
function migrateSettings() {
  return serial('migrate', async () => {
    const { migratedTo = '' } = await chrome.storage.local.get('migratedTo');
    if (migratedTo && !versionLess(migratedTo, SETTINGS_VERSION)) return;
    // 기록이 없으면 v2 에서 올라왔거나(v2 는 기록을 남기지 않았음) 새로 설치한 것.
    // v2 의 기본값이던 "Claude 채팅 끔"이 저장돼 있으면 켠다. 저장값이 없으면 새 기본값(켬)이 그대로 쓰인다.
    if (versionLess(migratedTo || '2.2.0', '3.0.0')) {
      const { site_claude: claudeOn } = await chrome.storage.sync.get('site_claude');
      if (claudeOn === false) await chrome.storage.sync.set({ site_claude: true });
    }
    await chrome.storage.local.set({ migratedTo: SETTINGS_VERSION });
  });
}

chrome.runtime.onInstalled.addListener(async (details) => {
  // 이미 열려 있던 탭에도 감시 스크립트를 넣는다 (이전 인스턴스는 스스로 정리됨)
  const tabs = await chrome.tabs.query({ url: PAGE_MATCHES });
  for (const t of tabs) {
    if (details.reason === 'update' && t.autoDiscardable === false) await chrome.tabs.update(t.id, { autoDiscardable: true }).catch(() => {});
    chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['content.js'] }).catch(() => {});
    if (!/^https:\/\/a\.claude\.ai\//.test(t.url || '')) {
      chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['page-hook.js'], world: 'MAIN' }).catch(() => {});
    }
  }
  status.start();
});

chrome.runtime.onStartup.addListener(() => {
  refreshIcon();
  status.start();
});

// 서비스 워커가 (다시) 켜질 때마다
migrateSettings();
detect.resumeAll();
refreshIcon();
status.start();

// 서비스 워커 콘솔에서 쓰는 도구 (문제 해결·테스트용)
globalThis.aidn = { detect, status, refreshIcon, versionLess };

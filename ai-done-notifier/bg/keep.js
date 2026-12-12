/* 작업 중인 탭 지키기
 * 크롬 메모리 절약 모드는 오래 안 본 탭을 메모리에서 내려 버린다(탭은 보이지만 페이지는 사라짐).
 * 그러면 감시 스크립트도 사라져 완료를 알 수 없으므로, 작업 중인 탭(+ Dots·Duet 탭)은 autoDiscardable=false 로 지킨다.
 * 작업이 끝나고 KEEP_GRACE_MS 뒤에 원래대로 돌려놓는다. 사용자가 직접 false 로 둔 탭은 건드리지 않는다.
 */
import { serial, getSettings, loadTab, saveTab } from './store.js';

export const KEEP_GRACE_MS = 2 * 60_000;

// src: 'ep'(백그라운드가 본 에피소드) 또는 'f<frameId>'(페이지가 보고한 작업 중 표시)
export async function setBusy(tabId, src, busy) {
  const cfg = await getSettings();
  await serial(tabId, async () => {
    const st = await loadTab(tabId);
    if (Boolean(st.busy[src]) === busy) return;
    if (busy) st.busy[src] = Date.now();
    else delete st.busy[src];
    if (Object.keys(st.busy).length) {
      chrome.alarms.clear(`keep:${tabId}`);
      if (cfg.keepAlive && !st.keptAlive) {
        try {
          const tab = await chrome.tabs.get(tabId);
          if (tab.autoDiscardable !== false) {
            await chrome.tabs.update(tabId, { autoDiscardable: false });
            st.keptAlive = true;
          }
        } catch { /* 탭이 닫힘 */ }
      }
    } else if (st.keptAlive) {
      chrome.alarms.create(`keep:${tabId}`, { when: Date.now() + KEEP_GRACE_MS });
    }
    await saveTab(tabId, st);
  });
}

export async function releaseKeep(tabId) {
  await serial(tabId, async () => {
    const st = await loadTab(tabId);
    if (!st.keptAlive || Object.keys(st.busy).length) return;
    try { await chrome.tabs.update(tabId, { autoDiscardable: true }); } catch { /* 탭이 닫힘 */ }
    st.keptAlive = false;
    await saveTab(tabId, st);
  });
}

// 페이지를 새로 불러오면 예전 페이지가 보고한 "작업 중" 표시는 무효 (새 페이지가 다시 보고함)
export async function clearFrameBusy(tabId) {
  await serial(tabId, async () => {
    const st = await loadTab(tabId);
    const keys = Object.keys(st.busy).filter((k) => k.startsWith('f'));
    if (!keys.length) return;
    for (const k of keys) delete st.busy[k];
    if (!Object.keys(st.busy).length && st.keptAlive) chrome.alarms.create(`keep:${tabId}`, { when: Date.now() + KEEP_GRACE_MS });
    await saveTab(tabId, st);
  });
}

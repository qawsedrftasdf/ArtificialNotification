/* 툴바 아이콘 아래 말풍선: 방금 끝난 답변을 잠깐 보여 주고 저절로 닫힌다 (마우스를 올리면 멈춤) */
import { DEFAULTS } from './shared/defaults.js';

const $ = (sel) => document.querySelector(sel);
let seconds = 5;
let closeTimer = null;
let remaining = 0;
let startedAt = 0;
let hovering = false;

function faviconUrl(pageUrl) {
  const url = new URL(chrome.runtime.getURL('/_favicon/'));
  url.searchParams.set('pageUrl', pageUrl);
  url.searchParams.set('size', '32');
  return url.toString();
}

// 직접 넣은 서비스 아이콘 → 사이트 파비콘 → 확장 아이콘 순서
function setIcon(img, brand, pageUrl) {
  const list = brand && brand !== 'test'
    ? ['png', 'webp', 'jpg', 'jpeg'].map((ext) => chrome.runtime.getURL(`icons/${brand}.${ext}`))
    : [];
  if (pageUrl) list.push(faviconUrl(pageUrl));
  list.push(chrome.runtime.getURL('icons/icon48.png'));
  let i = 0;
  img.onerror = () => {
    i += 1;
    if (i < list.length) img.src = list[i];
  };
  img.src = list[0];
}

function armClose(ms) {
  clearTimeout(closeTimer);
  const timer = $('#timer');
  timer.classList.remove('run');
  if (seconds <= 0) { timer.hidden = true; return; }
  remaining = ms;
  startedAt = Date.now();
  timer.style.setProperty('--dur', `${ms}ms`);
  void timer.offsetWidth; // 애니메이션 다시 시작
  timer.classList.add('run');
  if (!hovering) closeTimer = setTimeout(() => window.close(), ms);
}

async function render() {
  const { bubble, pending = [] } = await chrome.storage.session.get(['bubble', 'pending']);
  if (!bubble) { window.close(); return; }
  $('#heading').textContent = bubble.heading || '✅ 답변 완료';
  $('#title').textContent = bubble.title || '';
  $('#preview').textContent = bubble.preview || '';
  let pageUrl = '';
  if (bubble.tabId != null) {
    try { pageUrl = (await chrome.tabs.get(bubble.tabId)).url || ''; } catch { /* 탭이 닫힘 */ }
  }
  setIcon($('#icon'), bubble.brand, pageUrl);
  $('#open').hidden = bubble.tabId == null;
  const others = pending.filter((p) => (p.id || `${p.tabId}|main`) !== bubble.entryId).length;
  $('#more').textContent = others ? `확인 안 한 알림 ${others}개 더 보기` : '';
  armClose(seconds * 1000);
}

$('#close').addEventListener('click', () => window.close());
$('#open').addEventListener('click', async () => {
  const { bubble, pending = [] } = await chrome.storage.session.get(['bubble', 'pending']);
  const entry = pending.find((p) => (p.id || `${p.tabId}|main`) === bubble.entryId);
  if (entry) {
    await chrome.runtime.sendMessage({ type: 'open-entry', entry });
  } else {
    try {
      const tab = await chrome.tabs.update(bubble.tabId, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } catch { /* 탭이 닫힘 */ }
  }
  window.close();
});
// 목록 보기: 이 말풍선 자리에서 평소 팝업(알림 목록)으로 바꾼다
$('#more').addEventListener('click', () => { location.href = 'popup.html'; });

document.documentElement.addEventListener('mouseenter', () => {
  hovering = true;
  clearTimeout(closeTimer);
  remaining = Math.max(500, remaining - (Date.now() - startedAt));
});
document.documentElement.addEventListener('mouseleave', () => {
  hovering = false;
  if (seconds > 0) {
    startedAt = Date.now();
    closeTimer = setTimeout(() => window.close(), remaining);
  }
});

// 말풍선이 떠 있는 동안 다른 답변이 또 끝나면 내용만 바꾼다
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'bubble' || msg.type !== 'bubble-update') return undefined;
  render().then(() => sendResponse(true));
  return true;
});

(async () => {
  const cfg = await chrome.storage.sync.get(DEFAULTS);
  seconds = Number(cfg.bubbleSeconds);
  if (!Number.isFinite(seconds)) seconds = 5;
  await render();
})();

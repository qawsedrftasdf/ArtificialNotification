/* 알림음 재생 전용 문서. 서비스 워커는 소리를 낼 수 없어서 여기서 재생한다. */
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen' || msg.type !== 'chime') return undefined;
  aidnPlaySound(msg.preset, msg.volume).then(
    (r) => sendResponse({ ok: true, ...r }),
    (e) => sendResponse({ ok: false, error: String(e) }),
  );
  return true;
});

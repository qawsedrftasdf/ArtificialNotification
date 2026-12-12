/* 실제로 알리기: 데스크톱 알림, 알림음, 탭 제목 ✅, 말풍선, 알림·목록 항목 열기 */
import { brandOf, siteOfPage, PAGE_MATCHES } from '../shared/sites.js';
import { headingFor, bodyFor, flashText } from './policy.js';
import { getSettings, logEvent, addHistory, editPending, entryId, loadPending } from './store.js';
import { customIconUrl, frameFor, previewIcon, PREVIEW_PAGES } from './icon.js';

/* ---------- 페이지·탭 상태 ---------- */

// frameId: 감지를 맡은 프레임(Claude Code 는 iframe). 탭 제목 표시는 항상 최상위(0)에 보낸다.
export function askPage(tabId, msg, timeoutMs = 1000, frameId = 0) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    chrome.tabs.sendMessage(tabId, msg, { frameId }).then(
      (r) => { clearTimeout(timer); resolve(r ?? null); },
      () => { clearTimeout(timer); resolve(null); },
    );
  });
}

// 브라우저가 본 탭 상태 + 페이지가 스스로 보고한 상태
export async function tabView(tabId, page) {
  const v = { exists: false, url: '', title: '', shown: false, looking: false };
  try {
    const tab = await chrome.tabs.get(tabId);
    const win = await chrome.windows.get(tab.windowId);
    v.exists = true;
    v.url = tab.url || '';
    v.title = (tab.title || '').replace(/^✅\s*/, '');
    v.shown = tab.active && win.state !== 'minimized' && (page ? page.visible !== false : true);
    v.looking = v.shown && win.focused && (page ? page.focused !== false : true);
  } catch { /* 탭이 닫힘 */ }
  return v;
}

// 지금 보고 있는 탭의 주소에 part 가 들어 있는가 (다른 탭에서 감지한 세션·작업을 이미 보고 있는지)
export async function lookingAtUrlPart(part) {
  if (!part) return false;
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab || !(tab.url || '').includes(part)) return false;
    return (await tabView(tab.id, await askPage(tab.id, { type: 'query' }, 800, 0))).looking;
  } catch {
    return false;
  }
}

const TITLE_SUFFIX = /\s+[-–|]\s+(Claude(?: Code| Duet)?|ChatGPT|Gemini|Google Gemini)$/;
export const cleanTitle = (t) => String(t || '').replace(/^✅\s*/, '').replace(TITLE_SUFFIX, '').trim()
  .replace(/^(ChatGPT|Gemini|Google Gemini|Claude|Claude Code|Claude Duet)$/, '');

export function makeEntry(tabId, site, view, info, ekey = 'main', frameId = 0) {
  return {
    id: `${tabId}|${ekey}`,
    tabId,
    site,
    brand: brandOf(site),
    url: view.url,
    title: String(info?.title || '').slice(0, 120),
    preview: String(info?.preview || '').slice(0, 160),
    key: ekey === 'main' ? '' : ekey,
    sessionKey: '',
    frameId: frameId ?? 0,
    matchKey: '',
    link: '',
    at: Date.now(),
  };
}

/* ---------- 알리기 ---------- */

let seq = 0;
const uid = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

export async function alertUser(tabId, site, cfg, d, source, entry = null) {
  const flags = { needsInput: d.needsInput, error: d.error, session: d.session, failed: d.failed };
  const heading = d.heading || headingFor(site, flags);
  const preview = cfg.preview ? String(d.preview || '').replace(/\s+/g, ' ').trim().slice(0, 140) : '';
  const convo = String(d.title || '').trim();
  const result = { site, source, kind: 'notified', heading };
  if (d.session) result.detail = d.session;

  if (cfg.desktop) {
    // 알림마다 새 id: 같은 id 로 바꿔치기하면 Windows 는 팝업 없이 알림 센터에만 넣는다
    const keyed = Boolean(d.session || entry?.key);
    const id = `ai-done:${tabId ?? 'test'}:${keyed ? 'k' : 'm'}${uid()}`;
    const opts = {
      type: 'basic',
      iconUrl: (await customIconUrl('app')) || chrome.runtime.getURL('icons/icon128.png'),
      title: heading,
      message: d.message || d.session || preview || bodyFor(site, flags),
      priority: 2,
      silent: Boolean(cfg.sound), // 자체 알림음을 쓰면 OS 기본음은 끔
    };
    const context = d.context || (d.session ? '작업이 끝났거나 입력을 기다려요' : convo);
    if (context) opts.contextMessage = context.slice(0, 120);
    try {
      if (!keyed && tabId != null) await clearTabNotifications(tabId, 'm'); // 같은 탭의 이전 완료 알림은 정리
      await chrome.notifications.create(id, opts);
      result.nid = id;
      await rememberTarget(id, entry || { tabId, frameId: d.frameId ?? 0 });
    } catch (e) {
      result.notifyError = String(e?.message || e);
    }
  }

  if (cfg.sound) {
    const chime = await playChime(cfg.volume, cfg.soundPreset);
    if (!chime?.ok) result.soundError = chime?.error || 'unknown';
    else {
      result.soundUsed = chime.used;
      if (chime.missingCustom) result.soundNote = `missing-custom:${chime.missingCustom}`;
      if (chime.badCustom) result.soundNote = `bad-custom:${chime.badCustom}`;
    }
  }

  if (entry) await addHistory(entry, heading);
  if (tabId != null) {
    askPage(tabId, { type: 'alerted', flash: Boolean(cfg.titleFlash), text: flashText(site, flags) });
    if (cfg.bubble) {
      result.bubble = await showBubble({
        site, brand: brandOf(site), heading, tabId, entryId: entry?.id || '',
        title: d.session || convo, preview: d.session ? '작업이 끝났거나 입력을 기다려요' : preview,
      });
    }
  }
  await logEvent(result);
  return result;
}

/* ---------- 툴바 아이콘 아래 말풍선 (chrome.action.openPopup, Chrome 127+) ---------- */
export async function showBubble(info) {
  await chrome.storage.session.set({ bubble: { ...info, at: Date.now() } });
  const updated = await chrome.runtime.sendMessage({ target: 'bubble', type: 'bubble-update' }).catch(() => null);
  if (updated) return 'updated';
  try {
    await chrome.action.setPopup({ popup: 'bubble.html' });
    await chrome.action.openPopup();
    return 'opened';
  } catch (e) {
    return `skipped: ${e?.message || e}`;
  } finally {
    await chrome.action.setPopup({ popup: 'popup.html' });
  }
}

async function rememberTarget(id, target) {
  const { targets = {} } = await chrome.storage.session.get('targets');
  targets[id] = target;
  const ids = Object.keys(targets);
  if (ids.length > 40) ids.slice(0, ids.length - 40).forEach((k) => delete targets[k]);
  await chrome.storage.session.set({ targets });
}

// kind: 'm'(탭의 완료 알림만) | undefined(그 탭의 모든 알림)
export async function clearTabNotifications(tabId, kind) {
  const all = await chrome.notifications.getAll();
  const prefix = `ai-done:${tabId}:${kind || ''}`;
  await Promise.all(Object.keys(all).filter((id) => id.startsWith(prefix)).map((id) => chrome.notifications.clear(id)));
}

export async function onNotificationClicked(id) {
  chrome.notifications.clear(id);
  const { targets = {} } = await chrome.storage.session.get('targets');
  const target = targets[id] || { tabId: Number(id.split(':')[1]) };
  if (!Number.isInteger(target.tabId) && !target.link) return;
  await openEntry(target);
}

// 알림 항목 열기: 그 세션·작업을 연 탭 → 감지한 탭(+사이드바에서 세션 열기) → 새 탭 순서
export async function openEntry(e) {
  const focus = async (tabId, props = {}) => {
    const t = await chrome.tabs.update(tabId, { active: true, ...props });
    await chrome.windows.update(t.windowId, { focused: true });
    return t;
  };
  let ok = false;
  if (e.matchKey) {
    try {
      const hit = (await chrome.tabs.query({ url: PAGE_MATCHES })).find((t) => (t.url || '').includes(e.matchKey));
      if (hit) { await focus(hit.id); ok = true; }
    } catch { /* 무시 */ }
  }
  if (!ok && Number.isInteger(e.tabId)) {
    try {
      const tab = await chrome.tabs.get(e.tabId);
      let path = '';
      try { path = new URL(tab.url || '').pathname; } catch { /* 무시 */ }
      if (e.site === 'codex' && e.link) {
        if (/^\/codex(\/|$)/.test(path)) await focus(tab.id, { url: e.link });
        else await chrome.tabs.create({ url: e.link, index: tab.index + 1, windowId: tab.windowId });
      } else {
        await focus(tab.id);
        if (e.sessionKey) askPage(tab.id, { type: 'open-session', key: e.sessionKey, title: e.title }, 1000, e.frameId ?? 0);
      }
      ok = true;
    } catch { /* 탭이 닫힘 */ }
  }
  if (!ok && e.link) {
    await chrome.tabs.create({ url: e.link });
    ok = true;
  }
  if (e.id) await editPending((p) => entryId(p) === e.id);
  return ok;
}

// 탭을 보면 그 탭의 답변은 확인한 것으로. 다른 세션·Codex 작업은 그 화면(또는 Codex 목록)을 봐야 확인한 것으로.
export function clearPending(tabId, url = '') {
  let codexHome = false;
  try {
    const u = new URL(url);
    codexHome = siteOfPage(url) === 'codex' && /^\/codex\/?$/.test(u.pathname);
  } catch { /* 주소 없음 */ }
  return editPending((p) => (p.tabId === tabId && !p.matchKey)
    || Boolean(p.matchKey && url && url.includes(p.matchKey))
    || (codexHome && p.site === 'codex'));
}

/* ---------- 알림음 (offscreen 문서에서 재생) ---------- */
let creatingOffscreen = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  creatingOffscreen ??= chrome.offscreen.createDocument({
    url: 'offscreen.html', reasons: ['AUDIO_PLAYBACK'], justification: '답변 완료 알림음 재생',
  }).catch((e) => {
    if (!/single offscreen|already/i.test(String(e))) throw e;
  }).finally(() => { creatingOffscreen = null; });
  await creatingOffscreen;
}

export async function playChime(volume, preset = 'bell') {
  try {
    await ensureOffscreen();
  } catch (e) {
    return { ok: false, error: String(e) };
  }
  for (let i = 0; i < 6; i++) {
    try {
      const r = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'chime', volume, preset });
      if (r) return r;
    } catch { /* 아직 로드 중 */ }
    await new Promise((r) => setTimeout(r, 120));
  }
  return { ok: false, error: 'offscreen 문서가 응답하지 않음' };
}

/* ---------- 테스트 버튼 ---------- */
export async function runTest() {
  const cfg = await getSettings();
  const permission = await chrome.notifications.getPermissionLevel();
  const r = await alertUser(null, 'test', cfg, { preview: '테스트 알림입니다. 이렇게 보이면 정상이에요.' }, 'test');
  const badge = cfg.badgeCount ? 1 : 'check';
  const icons = cfg.toolbarIcon
    ? await Promise.all(Object.entries(PREVIEW_PAGES).map(async ([b, u]) => ({ brand: b, source: (await frameFor(b, u, badge)).source })))
    : [];
  if (cfg.toolbarIcon) previewIcon(badge);
  return { permission, desktop: cfg.desktop, sound: cfg.sound, toolbarIcon: cfg.toolbarIcon, icons, ...r };
}

export { loadPending };

/* 알림음 목록과 재생 (알림음 전용 offscreen 문서와 팝업에서 함께 씀)
 *
 * 설정값
 *   기본 소리:      'bell' | 'marimba' | 'pop' | 'chime'
 *   직접 넣은 소리: 'file:<sounds 폴더의 파일 이름>'  예) 'file:띵동.mp3'
 *   예전 설정 'custom' 은 sounds/custom.* 파일로 해석한다.
 */
// eslint-disable-next-line no-var
var AIDN_SOUNDS = Object.freeze({
  bell: { name: '맑은 종', file: 'sounds/bell.wav' },
  marimba: { name: '마림바', file: 'sounds/marimba.wav' },
  pop: { name: '뽁뽁', file: 'sounds/pop.wav' },
  chime: { name: '띵동 (이전 소리)', file: 'sounds/chime.wav' },
});
// eslint-disable-next-line no-var
var AIDN_SOUND_EXTS = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus', 'webm'];
// eslint-disable-next-line no-var
var AIDN_BUILTIN_FILES = new Set(Object.values(AIDN_SOUNDS).map((s) => s.file.split('/').pop()));

const aidnStripExt = (file) => file.replace(/\.[^.]+$/, '');
const aidnSoundUrl = (file) => chrome.runtime.getURL(`sounds/${encodeURIComponent(file)}`);

function aidnCustomFile(preset) {
  return typeof preset === 'string' && preset.startsWith('file:') ? preset.slice(5) : null;
}

function aidnSoundName(preset) {
  const file = aidnCustomFile(preset);
  if (file) return aidnStripExt(file);
  if (preset === 'custom') return 'custom';
  return (AIDN_SOUNDS[preset] || AIDN_SOUNDS.bell).name;
}

async function aidnExists(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

// sounds 폴더에 사용자가 넣은 소리 파일 목록 (파일 이름 = 목록에 보이는 이름).
// 확장 폴더 목록은 화면이 있는 페이지(팝업)에서만 읽을 수 있다.
async function aidnListCustomSounds() {
  const root = await new Promise((resolve) => chrome.runtime.getPackageDirectoryEntry(resolve));
  const dir = await new Promise((resolve, reject) => root.getDirectory('sounds', {}, resolve, reject));
  const reader = dir.createReader();
  const entries = [];
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    entries.push(...batch);
  }
  return entries
    .filter((e) => e.isFile && !AIDN_BUILTIN_FILES.has(e.name)
      && AIDN_SOUND_EXTS.includes((e.name.split('.').pop() || '').toLowerCase()))
    .map((e) => ({ key: `file:${e.name}`, file: e.name, name: aidnStripExt(e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

async function aidnResolveSound(preset) {
  const bell = chrome.runtime.getURL(AIDN_SOUNDS.bell.file);
  const file = aidnCustomFile(preset);
  if (file) {
    const url = aidnSoundUrl(file);
    if (await aidnExists(url)) return { url, used: preset };
    return { url: bell, used: 'bell', missingCustom: file };
  }
  if (preset === 'custom') { // 예전 설정: sounds/custom.*
    for (const ext of AIDN_SOUND_EXTS) {
      const url = aidnSoundUrl(`custom.${ext}`);
      if (await aidnExists(url)) return { url, used: `file:custom.${ext}` };
    }
    return { url: bell, used: 'bell', missingCustom: 'custom.mp3' };
  }
  const key = AIDN_SOUNDS[preset] ? preset : 'bell';
  return { url: chrome.runtime.getURL(AIDN_SOUNDS[key].file), used: key };
}

// eslint-disable-next-line no-var
var aidnAudio = null;
async function aidnPlaySound(preset, volume = 70) {
  const play = async (url) => {
    aidnAudio?.pause();
    aidnAudio = new Audio(url);
    aidnAudio.volume = Math.max(0, Math.min(1, Number(volume) / 100));
    await aidnAudio.play();
  };
  const r = await aidnResolveSound(preset);
  try {
    await play(r.url);
  } catch (e) {
    const file = aidnCustomFile(r.used);
    if (!file) throw e;
    // 직접 넣은 파일을 재생할 수 없으면(형식 오류 등) 기본 소리로
    await play(chrome.runtime.getURL(AIDN_SOUNDS.bell.file));
    return { used: 'bell', badCustom: file };
  }
  return r;
}

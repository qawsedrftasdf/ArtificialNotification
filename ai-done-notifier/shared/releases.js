/* 릴리즈 노트: 출처 표와 순수 도우미 (크롬 API·DOM 없음, node 로 단위 테스트)
 *   원문 페이지 해석은 shared/releases-parse.js, 받기·번역·그리기는 releases.js(확장 페이지)
 */

export const RELEASE_SOURCES = Object.freeze({
  openai: { name: 'ChatGPT', brand: 'chatgpt', host: 'help.openai.com', url: 'https://help.openai.com/en/articles/6825453-chatgpt-release-notes' },
  claude: { name: 'Claude', brand: 'claude', host: 'claude.com', url: 'https://claude.com/changelog' },
  // hl=en: 없으면 나라·브라우저 언어에 따라 한국어판(/kr/)으로 보낸다
  google: { name: 'Gemini', brand: 'gemini', host: 'gemini.google', url: 'https://gemini.google/release-notes/?hl=en' },
});

export const MAX_ENTRIES = 20;        // 서비스마다 보여 줄 글 수
export const STALE_MS = 10 * 60_000;  // 저장본이 이보다 오래되면 다시 받음
export const TR_MAX = 600;            // 번역 캐시 최대 개수
export const CHUNK_MAX = 1800;        // 번역 한 요청의 최대 글자 수
export const FETCH_TIMEOUT_MS = 20_000;

/* ---------- 날짜 ---------- */
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : '');

// 'December 17, 2026' · 'Dec 17th, 2026' · '2026.12.15' · '2026년 12월 17일' → '2026-12-17', 못 읽으면 ''
export function parseDate(text) {
  const t = typeof text === 'string' ? text : '';
  let m = t.match(/\b(\d{4})[.\-/]\s?(\d{1,2})[.\-/]\s?(\d{1,2})\b/) || t.match(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (m) return iso(m[1], Number(m[2]), Number(m[3]));
  m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i);
  if (m) return iso(m[3], MONTHS[m[1].toLowerCase()], Number(m[2]));
  return '';
}

export function fmtDateKo(d) {
  const m = typeof d === 'string' && d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[1]}년 ${Number(m[2])}월 ${Number(m[3])}일` : '';
}

/* ---------- 번역 (구글 번역 무료 주소 gtx) ---------- */
// 줄들을 '\n' 으로 이어 max 글자 이하 조각으로 나눈다. 조각을 그대로 이어 붙이면 원문과 같다.
// 자르는 자리: 줄 끝 → 문장 끝 → (그래도 길면) 아무 데나
export function chunkLines(lines, max = CHUNK_MAX) {
  const text = lines.join('\n');
  const out = [];
  let rest = text;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    let cut = head.lastIndexOf('\n') + 1;
    if (cut <= 0) {
      const ends = [...head.matchAll(/[.!?]\s+/g)];
      const last = ends[ends.length - 1];
      cut = last ? last.index + last[0].length : max;
    }
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) out.push(rest);
  return out;
}

// 조각별 번역을 다시 잇는다: 원문 조각이 줄 끝에서 끊겼으면 줄바꿈, 문장 중간이면 띄어쓰기
export function joinTranslated(srcChunks, trTexts) {
  return srcChunks.map((src, i) => {
    const tail = src.match(/\s*$/)[0];
    return String(trTexts[i] ?? '').replace(/\s+$/, '') + (tail.includes('\n') ? '\n' : tail ? ' ' : '');
  }).join('');
}

export const gtxUrl = (text, tl = 'ko') =>
  `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`;

// 응답 [[['번역','원문',…],…], null, 'en', …] → { text, lang }
export function parseGtx(json) {
  const segs = Array.isArray(json) && Array.isArray(json[0]) ? json[0] : null;
  if (!segs || !segs.length) return null;
  const text = segs.map((s) => (Array.isArray(s) && typeof s[0] === 'string' ? s[0] : '')).join('');
  return { text, lang: typeof json[2] === 'string' ? json[2] : '' };
}

// 번역문을 줄로 나눈다. 원문 줄 수와 다르면 null (어긋나게 짝짓지 않음)
export function splitTranslated(text, n) {
  const parts = String(text ?? '').replace(/\s+$/, '').split('\n').map((s) => s.trim());
  return parts.length === n ? parts : null;
}

/* ---------- 캐시 ---------- */
// 글자 수 + FNV-1a 32비트
export function textKey(text) {
  const s = String(text);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${s.length}:${h.toString(16).padStart(8, '0')}`;
}

// 넣은 순서가 오래된 순서: 앞에서부터 버린다
export function trimCache(obj, max = TR_MAX) {
  const entries = Object.entries(obj || {});
  return entries.length > max ? Object.fromEntries(entries.slice(entries.length - max)) : { ...obj };
}

// 영어 글자가 있고 한글이 영어의 절반보다 적으면 번역 대상
export function needsTranslation(text) {
  const s = String(text ?? '');
  const en = (s.match(/[A-Za-z]/g) || []).length;
  const ko = (s.match(/[\uac00-\ud7a3]/g) || []).length;
  return en > 0 && ko * 2 < en;
}

/* ---------- 안전 ---------- */
// 그 업체의 https 주소일 때만 절대 주소로, 아니면 ''
export function safeHref(href, base, host) {
  if (!href) return '';
  try {
    const u = new URL(href, base);
    if (u.protocol === 'https:' && (u.hostname === host || u.hostname.endsWith(`.${host}`))) return u.href;
  } catch { /* 이상한 주소 */ }
  return '';
}

// Cloudflare 사람 확인 페이지 (일반 페이지에도 붙는 challenge-platform 스크립트는 제외)
export const isChallenge = (html) => /window\._cf_chl_opt|<title>\s*Just a moment\.\.\.\s*<\/title>/i.test(String(html ?? '').slice(0, 100_000));

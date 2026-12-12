/* 사이트 표: 주소 → 서비스, 답변 스트림 주소, 이름 (순수 함수, 백그라운드·팝업 공용) */

export const SITE_NAME = Object.freeze({
  chatgpt: 'ChatGPT', codex: 'Codex', dots: 'GPT Dots', gemini: 'Gemini',
  claude: 'Claude', claudecode: 'Claude Code', duet: 'Claude Duet', test: '테스트',
});

// 아이콘은 회사(서비스 묶음) 단위: Codex·Dots 는 ChatGPT, Claude Code·Duet 은 Claude
const BRAND = { codex: 'chatgpt', dots: 'chatgpt', claudecode: 'claude', duet: 'claude' };
export const brandOf = (site) => BRAND[site] || site;

export const HOME = Object.freeze({
  chatgpt: 'https://chatgpt.com/', gemini: 'https://gemini.google.com/app', claude: 'https://claude.ai/',
});

const OPENAI = new Set(['chatgpt.com', 'chat.openai.com']);
const parse = (url) => { try { return new URL(url); } catch { return null; } };

export function siteOfPage(url) {
  const u = parse(url);
  if (!u) return null;
  const h = u.hostname;
  const p = u.pathname;
  if (OPENAI.has(h)) {
    if (/^\/dots(\/|$)/.test(p)) return 'dots';
    if (/^\/codex(\/|$)/.test(p)) return 'codex';
    return 'chatgpt';
  }
  if (h === 'gemini.google.com') return 'gemini';
  if (h === 'a.claude.ai') return 'claudecode'; // Claude Code 새 UI 가 그려지는 iframe
  if (h === 'claude.ai') {
    if (/^\/(code|epitaxy)(\/|$)/.test(p)) return 'claudecode';
    if (/^\/duet(\/|$)/.test(p)) return 'duet';
    return 'claude';
  }
  return null;
}

// 답변을 스트리밍하는 POST 요청. 사이트가 바뀌면 여기 정규식만 고치면 된다.
const STREAMS = [
  ['chatgpt', (h) => OPENAI.has(h), /^\/backend-(?:api|anon)\/(?:f\/)?conversation(?:\/resume)?\/?$/],
  ['gemini', (h) => h === 'gemini.google.com', /BardFrontendService\/StreamGenerate$/],
  ['claude', (h) => h === 'claude.ai', /^\/api\/organizations\/[^/]+\/chat_conversations\/[^/]+\/(?:retry_)?completion$/],
];

export function siteOfStream(url) {
  const u = parse(url);
  if (!u) return null;
  for (const [site, host, path] of STREAMS) if (host(u.hostname) && path.test(u.pathname)) return site;
  return null;
}

// Gemini 는 답변 스트림이 덜 끝난 채 닫히면 대화 내용을 다시 읽어(hNvQHb) 마저 받는다 → "아직 진행 중" 신호
export function isGeminiPulse(url) {
  const u = parse(url);
  return Boolean(u && u.hostname === 'gemini.google.com' && /\/batchexecute$/.test(u.pathname)
    && (u.searchParams.get('rpcids') || '').split(',').includes('hNvQHb'));
}

export const NET_FILTER = Object.freeze({
  urls: [
    'https://chatgpt.com/backend-api/*conversation*',
    'https://chatgpt.com/backend-anon/*conversation*',
    'https://chat.openai.com/backend-api/*conversation*',
    'https://gemini.google.com/*StreamGenerate*',
    'https://claude.ai/api/organizations/*completion*',
  ],
  types: ['xmlhttprequest'],
});

export const PULSE_FILTER = Object.freeze({
  urls: ['https://gemini.google.com/*batchexecute*hNvQHb*'],
  types: ['xmlhttprequest'],
});

export const PAGE_MATCHES = Object.freeze([
  'https://chatgpt.com/*', 'https://chat.openai.com/*', 'https://gemini.google.com/*',
  'https://claude.ai/*', 'https://a.claude.ai/*',
]);

export const sessionIdOf = (url) => (String(url || '').match(/session_[A-Za-z0-9]+/) || [''])[0];

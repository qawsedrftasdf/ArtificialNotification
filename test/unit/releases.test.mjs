import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RELEASE_SOURCES, MAX_ENTRIES, STALE_MS, TR_MAX, CHUNK_MAX, FETCH_TIMEOUT_MS,
  parseDate, fmtDateKo, chunkLines, joinTranslated, gtxUrl, parseGtx, splitTranslated,
  textKey, trimCache, needsTranslation, safeHref, isChallenge,
} from '../../ai-done-notifier/shared/releases.js';

test('출처 표와 한도', () => {
  assert.deepEqual(Object.keys(RELEASE_SOURCES), ['openai', 'claude', 'google']);
  assert.equal(RELEASE_SOURCES.openai.url, 'https://help.openai.com/en/articles/6825453-chatgpt-release-notes');
  assert.equal(RELEASE_SOURCES.claude.url, 'https://claude.com/changelog');
  assert.equal(RELEASE_SOURCES.google.url, 'https://gemini.google/release-notes/?hl=en'); // hl 없으면 나라·언어에 따라 한국어판이 옴
  for (const S of Object.values(RELEASE_SOURCES)) assert.equal(new URL(S.url).host, S.host);
  assert.deepEqual([MAX_ENTRIES, STALE_MS, TR_MAX, CHUNK_MAX, FETCH_TIMEOUT_MS], [20, 600_000, 600, 1800, 20_000]);
});

test('parseDate: 세 사이트의 날짜 모양', () => {
  assert.equal(parseDate('December 17, 2026'), '2026-12-17');
  assert.equal(parseDate('Dec 17, 2026'), '2026-12-17');
  assert.equal(parseDate('Dec 17th, 2026'), '2026-12-17');
  assert.equal(parseDate('Sept 3, 2026'), '2026-09-03');
  assert.equal(parseDate('2026.12.15'), '2026-12-15');
  assert.equal(parseDate(' 2026.1.5 '), '2026-01-05');
  assert.equal(parseDate('2026년 12월 17일'), '2026-12-17'); // claude.com/ko/changelog (한국어 브라우저면 이쪽으로 보냄)
  assert.equal(parseDate('Release notes'), '');
  assert.equal(parseDate('2026.13.40'), '');
  assert.equal(parseDate(undefined), '');
});

test('fmtDateKo', () => {
  assert.equal(fmtDateKo('2026-12-17'), '2026년 12월 17일');
  assert.equal(fmtDateKo('2026-01-05'), '2026년 1월 5일');
  assert.equal(fmtDateKo(''), '');
});

test('chunkLines: 짧은 줄 여러 개는 한 조각, 이어 붙이면 원문', () => {
  const lines = ['Title', 'First paragraph.', 'Second one.'];
  const chunks = chunkLines(lines);
  assert.deepEqual(chunks, ['Title\nFirst paragraph.\nSecond one.']);
});

test('chunkLines: 1800자를 넘으면 줄·문장 경계에서 자르고, 조각을 이어 붙이면 원문과 같다', () => {
  const sentence = 'This sentence is about forty characters. ';
  const long = sentence.repeat(75).trim(); // 약 3000자 한 줄
  const lines = ['Short title', long, 'Tail line.'];
  const chunks = chunkLines(lines);
  assert.ok(chunks.length >= 2);
  for (const c of chunks) assert.ok(c.length <= CHUNK_MAX, `조각 길이 ${c.length}`);
  assert.equal(chunks.join(''), lines.join('\n'));
  for (const c of chunks.slice(0, -1)) assert.match(c, /[.\n ]$/, '문장 또는 줄 경계에서 자름');
});

test('chunkLines: 문장 경계가 없는 아주 긴 줄도 강제로 자른다', () => {
  const lines = ['x'.repeat(4000)];
  const chunks = chunkLines(lines);
  assert.equal(chunks.join(''), lines[0]);
  for (const c of chunks) assert.ok(c.length <= CHUNK_MAX);
});

test('joinTranslated: 줄 경계는 줄바꿈으로, 문장 중간 경계는 띄어쓰기로 잇는다', () => {
  assert.equal(joinTranslated(['A one.\n', 'B two. ', 'C three.'], ['가 하나.', '나 둘.', '다 셋.']), '가 하나.\n나 둘. 다 셋.');
  assert.equal(joinTranslated(['A\n'], ['가\n']), '가\n');
});

// translate.googleapis.com 실제 응답 (2026-12-18, 두 줄)
const GTX = [[
  ['프로젝트에 음성 모드가 제공됩니다.\n', 'Projects get voice mode\n', null, null, 3],
  ['이제 프로젝트 내에서 음성 모드를 사용할 수 있습니다. ', 'You can now use voice mode inside projects. ', null, null, 3],
  ['웹과 모바일에서 작동합니다.', 'It works on web and mobile.', null, null, 3],
], null, 'en', null, null, null, 1, [], [['en'], null, [1], ['en']]];

test('parseGtx: 조각을 이어 붙이고 원문 언어를 돌려준다', () => {
  assert.deepEqual(parseGtx(GTX), {
    text: '프로젝트에 음성 모드가 제공됩니다.\n이제 프로젝트 내에서 음성 모드를 사용할 수 있습니다. 웹과 모바일에서 작동합니다.',
    lang: 'en',
  });
  assert.equal(parseGtx({}), null);
  assert.equal(parseGtx(null), null);
  assert.equal(parseGtx([[]]), null);
});

test('gtxUrl', () => {
  const u = new URL(gtxUrl('Hello & bye\nNext'));
  assert.equal(u.origin + u.pathname, 'https://translate.googleapis.com/translate_a/single');
  assert.equal(u.searchParams.get('client'), 'gtx');
  assert.equal(u.searchParams.get('sl'), 'auto');
  assert.equal(u.searchParams.get('tl'), 'ko');
  assert.equal(u.searchParams.get('dt'), 't');
  assert.equal(u.searchParams.get('q'), 'Hello & bye\nNext');
});

test('splitTranslated: 줄 수가 맞으면 줄마다, 끝 줄바꿈은 무시', () => {
  assert.deepEqual(splitTranslated('a\nb\n', 2), ['a', 'b']);
  assert.deepEqual(splitTranslated(' a \n b', 2), ['a', 'b']);
});

test('splitTranslated mismatch: 줄 수가 다르면 null (글머리표를 어긋나게 짝짓지 않음)', () => {
  assert.equal(splitTranslated('a\nb', 3), null);
  assert.equal(splitTranslated('a\nb\nc', 2), null);
});

test('textKey: 같은 글은 같은 키, 다른 글은 다른 키', () => {
  assert.equal(textKey('New feature'), textKey('New feature'));
  assert.notEqual(textKey('New feature'), textKey('New features'));
  assert.notEqual(textKey('ab'), textKey('ba'));
  assert.match(textKey('hello'), /^5:[0-9a-f]{8}$/);
});

test('trimCache: 600개를 넘으면 오래된(앞쪽) 것부터 버린다', () => {
  const obj = {};
  for (let i = 0; i < 700; i++) obj[`k${i}`] = `v${i}`;
  const out = trimCache(obj);
  const keys = Object.keys(out);
  assert.equal(keys.length, TR_MAX);
  assert.equal(keys[0], 'k100');
  assert.equal(out.k699, 'v699');
  assert.equal(Object.keys(trimCache({ a: 1 })).length, 1);
});

test('needsTranslation: 한국어는 그대로, 영어는 번역', () => {
  assert.equal(needsTranslation('새 기능'), false);
  assert.equal(needsTranslation('Claude Code 에서 새 기능을 씁니다'), false);
  assert.equal(needsTranslation('New feature'), true);
  assert.equal(needsTranslation('2026'), false);
});

test('safeHref: 그 업체의 https 주소만', () => {
  const base = 'https://help.openai.com/en/articles/6825453-chatgpt-release-notes';
  assert.equal(safeHref('/en/articles/1#h_a', base, 'help.openai.com'), 'https://help.openai.com/en/articles/1#h_a');
  assert.equal(safeHref('#h_abc', base, 'help.openai.com'), `${base}#h_abc`);
  assert.equal(safeHref('https://evil.com/x', base, 'help.openai.com'), '');
  assert.equal(safeHref('javascript:alert(1)', base, 'help.openai.com'), '');
  assert.equal(safeHref('http://help.openai.com/x', base, 'help.openai.com'), '');
  assert.equal(safeHref('https://help.openai.com.evil.com/x', base, 'help.openai.com'), '');
  assert.equal(safeHref('', base, 'help.openai.com'), '');
});

test('isChallenge: Cloudflare 사람 확인 페이지', () => {
  assert.equal(isChallenge('<html><head><title>Just a moment...</title></head></html>'), true);
  assert.equal(isChallenge('<script>window._cf_chl_opt={cType: \'managed\'}</script>'), true);
  // 일반 페이지에도 붙는 Cloudflare 스크립트는 확인 페이지가 아님
  assert.equal(isChallenge('<h1>Release notes</h1><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>'), false);
  assert.equal(isChallenge(''), false);
});

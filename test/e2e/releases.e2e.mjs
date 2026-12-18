/* 릴리즈 노트 e2e: 해석기(실제 페이지 마크업 뼈대) · 릴리즈 노트 페이지(번역·저장본·오류) · 팝업 버튼 */
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch } from './harness.mjs';
import { SAMPLES } from './fixtures/releases.mjs';

const BASE = {
  openai: 'https://help.openai.com/en/articles/6825453-chatgpt-release-notes',
  claude: 'https://claude.com/changelog',
  google: 'https://gemini.google/release-notes/',
};

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });
afterEach(() => {
  for (const v of Object.keys(SAMPLES)) srv.releases[v] = SAMPLES[v]();
  srv.tr.fail = null;
});

async function withBrowser(opts, fn) {
  const h = await launch(srv, opts);
  try {
    await fn(h);
  } finally {
    await h.close();
  }
}

// 확장 페이지 안에서 해석기를 돌린다 (DOMParser 는 창에만 있음)
async function parseIn(h, vendor, html) {
  const page = await h.context.newPage();
  await page.goto(`chrome-extension://${h.extId}/popup.html`);
  const r = await page.evaluate(async ({ vendor: v, html: s, base }) => {
    const m = await import('/shared/releases-parse.js');
    const entries = m.parseReleases(v, new DOMParser().parseFromString(s, 'text/html'), base);
    return { entries, ran: typeof window.__shouldNotRun, xss: typeof window.__xss };
  }, { vendor, html, base: BASE[vendor] });
  await page.close();
  return r;
}

const uniqueIds = (list) => new Set(list.map((e) => e.id)).size === list.length;

test('parsers read real page structure: ChatGPT 도움말 (날짜 h1 · 제목 h2 · 문단 · 소제목 · 목록)', async () => {
  await withBrowser({}, async (h) => {
    const { entries: e } = await parseIn(h, 'openai', SAMPLES.openai());
    assert.equal(e.length, 20, '최대 20개');
    assert.equal(e[0].date, '2026-12-17');
    assert.equal(e[0].title, 'Watch app for your assistant');
    assert.deepEqual(e[0].blocks, [
      { t: 'p', text: 'You can now reply from your watch.' },
      { t: 'p', text: 'It works over Wi-Fi or cellular.' },
      { t: 'p', text: 'Learn more in the help article.' },
      { t: 'h', text: 'Availability' },
      { t: 'li', text: 'Plus and Pro. Rolling out today.' },
      { t: 'li', text: 'Business users next week.' },
      { t: 'li', text: 'Open Settings.' },
      { t: 'li', text: 'Choose Watch.' },
    ]);
    assert.equal(e[0].url, BASE.openai);
    assert.deepEqual(e[0].tags, []);
    assert.equal(e[1].title, 'Feature 2 for testing');
    assert.equal(e[1].date, '2026-12-17');
    assert.equal(e[3].date, '2026-12-15');
    assert.ok(!e.some((x) => /Related articles/.test(x.title)), '글 목록 밖의 제목은 빼야 함');
    assert.ok(uniqueIds(e));
  });
});

test('parsers read real page structure: Claude 변경 기록 (글마다 날짜 · 요약 · 꼬리표)', async () => {
  await withBrowser({}, async (h) => {
    const { entries: e } = await parseIn(h, 'claude', SAMPLES.claude());
    assert.equal(e.length, 20);
    assert.deepEqual(e[0], {
      id: e[0].id,
      date: '2026-12-17',
      title: 'Sheets is now generally available',
      blocks: [{ t: 'p', text: 'Ask for a tracker and Claude builds a working sheet.' }],
      url: 'https://claude.com/changelog/sheets-generally-available',
      tags: ['Generally available', 'Artifacts', 'Claude'],
    });
    assert.equal(e[2].date, '2026-12-16');
    assert.equal(e[2].url, 'https://claude.com/changelog/post-3');
    assert.ok(uniqueIds(e));
  });
});

test('parsers read real page structure: Gemini (새 카드 모양 + 2023년 모양)', async () => {
  await withBrowser({}, async (h) => {
    const { entries: e } = await parseIn(h, 'google', SAMPLES.google());
    assert.equal(e.length, 7);
    assert.equal(e[0].date, '2026-12-15');
    assert.equal(e[0].title, 'Gemini feature 1');
    assert.deepEqual(e[0].blocks, [
      { t: 'li', text: 'What: Feature 1 helps you plan.' },
      { t: 'p', text: 'Rolling out in English.' },
      { t: 'li', text: 'Why: People asked for feature 1.' },
    ]);
    assert.equal(e[0].url, BASE.google);
    assert.equal(e[2].date, '2026-12-14');
    assert.equal(e[5].title, 'Legacy update one');
    assert.equal(e[5].date, '2023-04-10');
    assert.deepEqual(e[5].blocks, [{ t: 'li', text: 'What: Old what.' }, { t: 'li', text: 'Why: Old why.' }]);
    assert.ok(!e.some((x) => /Welcome|Footer/.test(x.title + JSON.stringify(x.blocks))), '소개 문단·바닥글은 글이 아님');
    assert.ok(uniqueIds(e));
  });
});

test('markup in text stays text: 글 안의 <img onerror> 는 글자로만 남고 실행되지 않는다', async () => {
  await withBrowser({}, async (h) => {
    const tag = '<img src=x onerror="window.__xss=1">';
    for (const v of ['openai', 'claude', 'google']) {
      const r = await parseIn(h, v, SAMPLES[v]({ markup: true }));
      assert.ok(JSON.stringify(r.entries[0].blocks).includes(JSON.stringify(tag).slice(1, -1)), `${v}: 마크업이 글자로 남아야 함`);
      assert.equal(r.ran, 'undefined', `${v}: 원문 페이지의 스크립트는 돌지 않음`);
      assert.equal(r.xss, 'undefined', `${v}: onerror 가 돌지 않음`);
    }
  });
});

test('parse finds nothing on an unrelated page', async () => {
  await withBrowser({}, async (h) => {
    for (const v of ['openai', 'claude', 'google']) {
      const { entries } = await parseIn(h, v, '<html><body><h1>Maintenance</h1><p>Back soon.</p></body></html>');
      assert.deepEqual(entries, [], v);
    }
  });
});

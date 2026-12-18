/* 릴리즈 노트 e2e: 해석기(실제 페이지 마크업 뼈대) · 릴리즈 노트 페이지(번역·저장본·오류) · 팝업 버튼 */
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, waitFor, sleep, RELEASE_PATHS } from './harness.mjs';
import { SAMPLES, challengePage } from './fixtures/releases.mjs';

const BASE = {
  openai: 'https://help.openai.com/en/articles/6825453-chatgpt-release-notes',
  claude: 'https://claude.com/changelog',
  google: 'https://gemini.google/release-notes/?hl=en',
};

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });
afterEach(() => {
  for (const v of Object.keys(SAMPLES)) srv.releases[v] = SAMPLES[v]();
  srv.tr.fail = null;
  srv.requests.length = 0;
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

/* ---------- 릴리즈 노트 페이지 ---------- */
const relReqs = (vendor) => srv.requests.filter((r) => RELEASE_PATHS[r.host + r.path] === vendor);
const trQs = () => srv.requests.filter((r) => r.host === 'translate.googleapis.com').map((r) => new URLSearchParams(r.query).get('q') || '');
const ARTS = '#entries article.rel';

async function openReleases(h) {
  const page = await h.context.newPage();
  await page.goto(`chrome-extension://${h.extId}/releases.html`);
  return page;
}
// 첫 글 제목이 first 가 될 때까지. '[ko] ' 로 시작하면 모든 글의 번역이 끝날 때까지
async function waitList(page, first, min = 1) {
  await page.waitForFunction(({ f, m }) => {
    const t = [...document.querySelectorAll('#entries article.rel h3')].map((x) => x.textContent);
    return t.length >= m && t[0] === f && (!f.startsWith('[ko] ') || t.every((x) => x.startsWith('[ko] ')));
  }, { f: first, m: min }, { timeout: 15_000 });
}
const savedCount = (h, vendor) => h.eval((v) => chrome.storage.local.get('releases').then((r) => r.releases?.[v]?.entries?.length ?? -1), vendor);

test('popup button opens releases page: 팝업 [📋 릴리즈] 가 릴리즈 노트 탭을 열고, 이미 열려 있으면 새로 열지 않는다', async () => {
  await withBrowser({}, async (h) => {
    const isRel = (p) => p.url().startsWith(`chrome-extension://${h.extId}/releases.html`);
    for (let i = 0; i < 2; i++) {
      const pop = await h.context.newPage();
      await pop.goto(`chrome-extension://${h.extId}/popup.html`);
      await pop.click('#open-releases');
      await waitFor(() => h.context.pages().some(isRel), { message: '릴리즈 노트 탭' });
      await sleep(600);
    }
    assert.equal(h.context.pages().filter(isRel).length, 1, '두 번째는 열린 탭으로 감');
  });
});

test('shows translated entries: 한국어 브라우저여도 영어 원문을 받아 한국어로 보여 준다 (날짜 · 글 · 원문 링크 · 꼬리표)', async () => {
  await withBrowser({ locale: 'ko-KR' }, async (h) => {
    const page = await openReleases(h);
    await waitList(page, '[ko] Watch app for your assistant', 10);
    assert.equal(await page.locator(ARTS).count(), 20);
    assert.equal(await page.locator('#entries .day').first().textContent(), '2026년 12월 17일');
    const first = page.locator(ARTS).first();
    assert.deepEqual(await first.locator('.blk').allTextContents(), [
      'You can now reply from your watch.', 'It works over Wi-Fi or cellular.', 'Learn more in the help article.', 'Availability',
      'Plus and Pro. Rolling out today.', 'Business users next week.', 'Open Settings.', 'Choose Watch.',
    ].map((t) => `[ko] ${t}`));
    assert.equal(await first.locator('a.orig').getAttribute('href'), BASE.openai);
    assert.match(await page.textContent('#rel-status'), /help\.openai\.com/);

    await page.click('button.rtab[data-vendor="claude"]');
    await waitList(page, '[ko] Sheets is now generally available', 10);
    const c = page.locator(ARTS).first();
    assert.deepEqual(await c.locator('.tag').allTextContents(), ['정식 출시', 'Artifacts', 'Claude']);
    assert.equal(await c.locator('a.orig').getAttribute('href'), 'https://claude.com/changelog/sheets-generally-available');

    await page.click('button.rtab[data-vendor="google"]');
    await waitList(page, '[ko] Gemini feature 1', 7);
    assert.equal(relReqs('google')[0].query, '?hl=en', 'Gemini 는 영어판 주소');
    const rel = srv.requests.filter((r) => RELEASE_PATHS[r.host + r.path]);
    assert.equal(rel.length, 3);
    for (const r of rel) assert.match(r.lang, /^en\b/, `${r.host}: 영어 원문을 달라고 해야 함 (받은 값: ${r.lang})`);
  });
});

test('original toggle: [영어 원문] 을 켜면 번역 없이 영어로 보이고, 다시 열어도 켜져 있다', async () => {
  await withBrowser({}, async (h) => {
    let page = await openReleases(h);
    await waitList(page, '[ko] Watch app for your assistant', 10);
    await page.check('#original');
    await waitList(page, 'Watch app for your assistant');
    await page.close();
    const before = trQs().length;
    page = await openReleases(h);
    await waitList(page, 'Watch app for your assistant');
    assert.equal(await page.isChecked('#original'), true);
    await page.click('button.rtab[data-vendor="claude"]');
    await waitList(page, 'Sheets is now generally available');
    assert.deepEqual(await page.locator(ARTS).first().locator('.tag').allTextContents(), ['Generally available', 'Artifacts', 'Claude']);
    await sleep(800);
    assert.equal(trQs().length, before, '영어 원문으로 볼 때는 번역 요청을 보내지 않음');
    await page.uncheck('#original');
    await waitList(page, '[ko] Sheets is now generally available', 10);
  });
});

test('cache and refresh: 10분 안에는 저장본, [새로고침]·10분이 지나면 다시 받고 새 글만 번역한다', async () => {
  await withBrowser({}, async (h) => {
    let page = await openReleases(h);
    await waitList(page, '[ko] Watch app for your assistant', 10);
    assert.equal(relReqs('openai').length, 1);
    const tr1 = trQs().length;
    await page.close();

    page = await openReleases(h);
    await waitList(page, '[ko] Watch app for your assistant', 10);
    await sleep(800);
    assert.equal(relReqs('openai').length, 1, '저장본이 10분 안이면 원문을 다시 받지 않음');
    assert.equal(trQs().length, tr1, '번역도 저장본에서');

    srv.releases.openai = SAMPLES.openai({ fresh: 'Brand new feature' });
    await page.click('#refresh');
    await waitList(page, '[ko] Brand new feature', 10);
    assert.equal(await page.locator('#entries .day').first().textContent(), '2026년 12월 18일');
    assert.equal(relReqs('openai').length, 2, '[새로고침] 은 다시 받음');
    const fresh = trQs().slice(tr1);
    assert.equal(fresh.length, 1, `새 글만 번역 (${fresh.length}번 요청)`);
    assert.match(fresh[0], /^Brand new feature\n/);
    await page.close();

    await h.eval(async () => { // 11분이 지난 것처럼
      const { releases } = await chrome.storage.local.get('releases');
      releases.openai.fetchedAt -= 11 * 60_000;
      await chrome.storage.local.set({ releases });
    });
    page = await openReleases(h);
    await waitFor(() => relReqs('openai').length === 3, { message: '10분이 지나면 다시 받음' });
  });
});

test('fetch error keeps cache: 원문 받기 실패(503) → 알림 + [원문 열기], 저장본은 그대로', async () => {
  await withBrowser({}, async (h) => {
    const page = await openReleases(h);
    await waitList(page, '[ko] Watch app for your assistant', 10);
    srv.releases.openai = { __code: 503, html: 'Service Unavailable' };
    await page.click('#refresh');
    await page.waitForSelector('#rel-error:not([hidden])');
    assert.match(await page.textContent('#rel-error'), /받지 못했어요/);
    assert.equal(await page.locator('#rel-error a').getAttribute('href'), BASE.openai);
    assert.equal(await page.locator(ARTS).count(), 20);
    assert.equal(await page.locator(`${ARTS} h3`).first().textContent(), '[ko] Watch app for your assistant');
    assert.equal(await savedCount(h, 'openai'), 20);
  });
});

test('cloudflare challenge: 사람 확인 페이지면 그 사이트 쿠키를 실어 한 번 더, 그래도 막히면 안내 + [원문 열기]', async () => {
  await withBrowser({}, async (h) => {
    srv.releases.openai = (req) => (String(req.headers.cookie || '').includes('cf_clearance=ok')
      ? SAMPLES.openai() : { __code: 403, html: challengePage() });
    const page = await openReleases(h);
    await page.waitForSelector('#rel-error:not([hidden])');
    assert.match(await page.textContent('#rel-error'), /사람 확인/);
    assert.equal(await page.locator('#rel-error a').getAttribute('href'), BASE.openai);
    assert.equal(relReqs('openai').length, 2, '확인 페이지면 한 번 더 받음');

    // 사용자가 그 사이트에서 확인을 통과했다 → 쿠키가 생김
    await h.context.addCookies([{ name: 'cf_clearance', value: 'ok', domain: 'help.openai.com', path: '/', secure: true, httpOnly: true, sameSite: 'None' }]);
    await page.click('#refresh');
    await waitList(page, '[ko] Watch app for your assistant', 10);
    const r = relReqs('openai');
    assert.equal(r.length, 4);
    assert.equal(r[2].cookie, '', '처음에는 쿠키 없이');
    assert.match(r[3].cookie, /cf_clearance=ok/, '두 번째는 그 사이트 쿠키를 실음');
    assert.ok(await page.locator('#rel-error').isHidden(), '성공하면 알림을 지움');
    assert.ok(srv.requests.filter((x) => x.host === 'translate.googleapis.com').every((x) => !x.cookie), '번역 요청에는 쿠키 없음');
  });
});

test('parse finds nothing keeps cache: 사이트 모양이 바뀌어 글이 0개 → "글을 찾지 못했어요" + 저장본 유지', async () => {
  await withBrowser({}, async (h) => {
    const page = await openReleases(h);
    await waitList(page, '[ko] Watch app for your assistant', 10);
    srv.releases.openai = '<html><body><h1>New design</h1><p>Nothing here yet.</p></body></html>';
    await page.click('#refresh');
    await page.waitForSelector('#rel-error:not([hidden])');
    assert.match(await page.textContent('#rel-error'), /글을 찾지 못했어요/);
    assert.equal(await page.locator('#rel-error a').getAttribute('href'), BASE.openai);
    assert.equal(await page.locator(ARTS).count(), 20);
    assert.equal(await savedCount(h, 'openai'), 20);
  });
});

test('partial translation failure: 한 글의 번역만 실패 → 그 글만 영어 + 안내, 다시 열면 그 글만 다시 요청', async () => {
  await withBrowser({}, async (h) => {
    srv.tr.fail = (q) => (q.includes('Feature 2 for testing') ? 503 : 0);
    let page = await openReleases(h);
    const bad = page.locator(ARTS, { has: page.locator('h3', { hasText: /^Feature 2 for testing$/ }) });
    await bad.locator('.tr-fail').waitFor({ timeout: 15_000 });
    assert.match(await bad.locator('.tr-fail').textContent(), /번역이 안 돼서 영어 원문/);
    await page.waitForFunction(() => [...document.querySelectorAll('#entries article.rel h3')]
      .filter((x) => !x.textContent.startsWith('[ko] ')).length === 1);
    assert.equal(await page.locator(`${ARTS} h3`).first().textContent(), '[ko] Watch app for your assistant');
    await page.close();

    srv.tr.fail = null;
    const before = trQs().length;
    page = await openReleases(h);
    await waitList(page, '[ko] Watch app for your assistant', 20);
    const again = trQs().slice(before);
    assert.equal(again.length, 1, `실패한 글만 다시 (${again.length}번 요청)`);
    assert.match(again[0], /^Feature 2 for testing\n/);
    assert.equal(await page.locator('.tr-fail').count(), 0);
  });
});

test('markup in text stays text on the page: 글 속 <img onerror> 는 글자로 보이고 요소가 생기지 않는다', async () => {
  await withBrowser({}, async (h) => {
    for (const v of Object.keys(SAMPLES)) srv.releases[v] = SAMPLES[v]({ markup: true });
    const page = await openReleases(h);
    const firsts = { openai: '[ko] Watch app for your assistant', claude: '[ko] Sheets is now generally available', google: '[ko] Gemini feature 1' };
    for (const [v, first] of Object.entries(firsts)) {
      await page.click(`button.rtab[data-vendor="${v}"]`);
      await waitList(page, first);
      assert.match(await page.textContent('#entries'), /<img src=x onerror="window\.__xss=1">/, `${v}: 글자로 보임`);
      assert.equal(await page.locator('#entries img, #entries script').count(), 0, `${v}: 요소는 없음`);
    }
    assert.equal(await page.evaluate(() => typeof window.__xss), 'undefined');
  });
});

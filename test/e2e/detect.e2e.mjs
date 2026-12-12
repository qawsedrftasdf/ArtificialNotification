/* 답변 완료 감지 e2e: 가짜 사이트 + 실제 Chromium 에 실은 확장 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, waitFor, waitNotified, notified, ofKind, sleep } from './harness.mjs';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });

async function withBrowser(opts, fn) {
  const h = await launch(srv, opts);
  try {
    await fn(h);
  } finally {
    await h.close();
  }
}

// 탭의 에피소드 신호원 종류 (진행 중일 때)
const sourcesOf = (h, urlPattern) => h.eval(async (pattern) => {
  const [t] = await chrome.tabs.query({ url: pattern });
  if (!t) return [];
  const k = `tab:${t.id}`;
  const st = (await chrome.storage.session.get(k))[k];
  return Object.values(st?.eps?.main?.src || {}).map((s) => s.kind).sort();
}, urlPattern);

test('chatgpt: 답변 하나 → 알림 하나 (미리보기·목록·툴바 아이콘)', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://chatgpt.com/c/one');
    await page.evaluate(() => { window.__t.ask('첫 질문'); });
    const s = await srv.nextStream('chatgpt');
    await waitFor(async () => (await sourcesOf(h, 'https://chatgpt.com/*')).join() === 'dom,net', { message: '네트워크+화면 신호' });
    s.write('첫 답변입니다.');
    await sleep(300);
    s.end();
    const [n] = await waitNotified(h, 'chatgpt');
    assert.equal(n.heading, '✅ ChatGPT 답변 완료');
    assert.ok(n.nid.startsWith('ai-done:'));
    const pending = await h.pending();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].preview, '첫 답변입니다.');
    assert.deepEqual((await h.iconState()).frames, ['chatgpt:check']);
    await sleep(2000);
    assert.equal(notified(await h.events(), 'chatgpt').length, 1, '한 번만 알려야 함');
  });
});

test('목록에서 알림을 눌러 확인하면 툴바 아이콘이 평소 모양으로 돌아온다', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://chatgpt.com/c/clear');
    await page.evaluate(() => { window.__t.ask('질문'); });
    const s = await srv.nextStream('chatgpt');
    s.write('답변');
    await sleep(200);
    s.end();
    await waitNotified(h, 'chatgpt');
    await waitFor(async () => (await h.iconState())?.mode === 'busy', { message: '완료 아이콘' });
    const pop = await h.context.newPage();
    await pop.goto(`chrome-extension://${h.extId}/popup.html`);
    await pop.click('li.entry .view-btn'); // 항목의 "보기" 버튼
    await waitFor(async () => (await h.iconState())?.mode === 'idle', { message: '평소 아이콘으로' });
    assert.deepEqual(await h.pending(), []);
  });
});

test('알림음: 소리를 켜면 offscreen 문서에서 기본 알림음을 재생한다', async () => {
  await withBrowser({ settings: { sound: true } }, async (h) => {
    const page = await h.open('https://chatgpt.com/c/sound');
    await page.evaluate(() => { window.__t.ask('질문'); });
    const s = await srv.nextStream('chatgpt');
    s.write('답변');
    await sleep(200);
    s.end();
    const [n] = await waitNotified(h, 'chatgpt');
    assert.equal(n.soundError, undefined, '재생 오류가 없어야 함');
    assert.equal(n.soundUsed, 'bell');
    const docs = await h.eval(() => chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).then((c) => c.map((x) => x.documentUrl)));
    assert.deepEqual(docs, [`chrome-extension://${h.extId}/offscreen.html`]);
  });
});

test('chatgpt: 두 답변 → 알림 두 개, 알림 id 가 서로 다름 (같은 id 재사용 금지)', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://chatgpt.com/c/two');
    for (const q of ['질문 1', '질문 2']) {
      await page.evaluate((text) => { window.__t.ask(text); }, q);
      const s = await srv.nextStream('chatgpt');
      s.write(`${q}의 답`);
      s.end();
      await waitFor(() => page.evaluate(() => document.querySelector('[data-testid="send-button"]') !== null));
      if (q === '질문 1') await waitNotified(h, 'chatgpt', 1);
    }
    const n = await waitNotified(h, 'chatgpt', 2);
    assert.notEqual(n[0].nid, n[1].nid);
    const live = Object.keys(await h.notifications());
    assert.deepEqual(live, [n[0].nid], '같은 탭의 이전 완료 알림은 정리되고 최신 것만 남음');
  });
});

test('chatgpt: 화면 표시가 먼저 꺼져도 스트림이 끝날 때 한 번 알림', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://chatgpt.com/c/flicker');
    await page.evaluate(() => { window.__t.ask('긴 질문'); });
    const s = await srv.nextStream('chatgpt');
    s.write('생각 중…');
    await sleep(600);
    // 화면의 중지 버튼이 잠깐 사라졌다 돌아옴 (1초 안) → 끝으로 보지 않음
    await page.evaluate(() => window.__t.setStop(false));
    await sleep(500);
    await page.evaluate(() => window.__t.setStop(true));
    await sleep(800);
    // 화면이 먼저 끝남 (스트림은 계속)
    await page.evaluate(() => window.__t.setStop(false));
    await sleep(2500);
    assert.equal(notified(await h.events(), 'chatgpt').length, 0, '스트림이 열려 있는 동안은 알리지 않음');
    s.end('완성된 답');
    const n = await waitNotified(h, 'chatgpt');
    assert.equal(n.length, 1);
    await sleep(1500);
    assert.equal(notified(await h.events(), 'chatgpt').length, 1);
  });
});

test('chatgpt: 중지 버튼이 멈춘 채 남아도 진행이 없으면 끝으로 본다 (stale)', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://chatgpt.com/c/stuck');
    await page.evaluate(() => { window.__t.ask('질문'); });
    const s = await srv.nextStream('chatgpt');
    s.end('답');
    await sleep(100);
    await page.evaluate(() => window.__t.setStop(true)); // 화면이 "생성 중"에서 멈춤
    const n = await waitNotified(h, 'chatgpt', 1, 15_000);
    assert.equal(n.length, 1);
    assert.ok(ofKind(await h.events(), 'stale').length >= 1, '멈춘 화면 신호 정리 기록');
  });
});

test('chatgpt: 끝 신호를 놓친 오래된 스트림은 새 스트림이 끝나면 정리된다', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://chatgpt.com/c/super');
    await page.evaluate(() => window.__t.rawStream());
    await srv.nextStream('chatgpt'); // 끝나지 않는 스트림
    await sleep(3000); // supersede(2.5초)보다 오래
    await page.evaluate(() => window.__t.rawStream());
    const s2 = await srv.nextStream('chatgpt');
    s2.end('새 답');
    const t0 = Date.now();
    await waitNotified(h, 'chatgpt', 1, 8000);
    assert.ok(Date.now() - t0 < 6000, 'streamMax 를 기다리지 않음');
    assert.ok(ofKind(await h.events(), 'superseded').length >= 1);
  });
});

test('chatgpt: 사용자가 중지(쓰는 중 abort → ERR_FAILED)하면 오류가 아니라 보통의 끝', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://chatgpt.com/c/abort');
    await page.evaluate(() => { window.__t.ask('질문'); });
    const s = await srv.nextStream('chatgpt');
    s.write('쓰는 중');
    await sleep(500);
    await page.evaluate(() => window.__t.abort());
    const [n] = await waitNotified(h, 'chatgpt');
    assert.equal(n.heading, '✅ ChatGPT 답변 완료');
  });
});

test('chatgpt: 서버 오류(HTTP 500)는 "답변 오류"로 알린다', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://chatgpt.com/c/error');
    srv.failNext('chatgpt', 500);
    await page.evaluate(() => { window.__t.ask('질문'); });
    const [n] = await waitNotified(h, 'chatgpt');
    assert.equal(n.heading, '⚠️ ChatGPT 답변 오류');
    assert.equal((await h.pending())[0].note, 'error');
  });
});

test('chatgpt: 답변 도중 연결이 끊기면 "답변 오류"로 알린다', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://chatgpt.com/c/drop');
    await page.evaluate(() => { window.__t.ask('질문'); });
    const s = await srv.nextStream('chatgpt');
    s.write('쓰는 중');
    await sleep(500);
    s.destroy();
    const [n] = await waitNotified(h, 'chatgpt');
    assert.equal(n.heading, '⚠️ ChatGPT 답변 오류');
    assert.equal((await h.pending())[0].note, 'error');
  });
});

test('gemini: 한국어 화면·페이지 안 요청까지 감지하고, 재조회(hNvQHb)가 이어지는 동안은 기다린다', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://gemini.google.com/app/abc');
    // 진행 중인 답변이 없을 때의 재조회는 아무것도 시작하지 않음
    await page.evaluate(() => window.__t.pulse());
    await sleep(1500);
    assert.equal((await h.events()).length, 0);

    await page.evaluate(() => window.__t.ask('안녕 제미나이'));
    const s = await srv.nextStream('gemini');
    await waitFor(async () => (await sourcesOf(h, 'https://gemini.google.com/*')).join() === 'dom,hook,net', { message: '네트워크+페이지 요청+화면 신호' });
    s.write(')]}\'\n부분 답');
    s.end(); // 덜 끝난 채 닫힘 → 페이지가 재조회
    let lastPulse = 0;
    for (let i = 0; i < 4; i++) {
      await sleep(800);
      await page.evaluate(() => window.__t.pulse());
      lastPulse = Date.now();
    }
    const [n] = await waitNotified(h, 'gemini', 1, 10_000);
    assert.equal(n.heading, '✅ Gemini 답변 완료');
    assert.ok(n.t >= lastPulse + 1200, `마지막 재조회 뒤까지 기다려야 함 (차이 ${n.t - lastPulse}ms)`);
  });
});

test('claude 채팅: 기본 설정에서 켜져 있다', async () => {
  await withBrowser({}, async (h) => {
    const cfg = await h.eval(() => chrome.storage.sync.get('site_claude'));
    assert.equal(cfg.site_claude, undefined, '저장된 값 없이 기본값을 씀');
    const page = await h.open('https://claude.ai/chat/1234');
    await page.evaluate(() => { window.__t.ask('Claude 질문'); });
    const s = await srv.nextStream('claude');
    s.write('Claude 답변');
    s.end();
    const [n] = await waitNotified(h, 'claude');
    assert.equal(n.heading, '✅ Claude 답변 완료');
    assert.equal((await h.pending())[0].title, '테스트 대화');
  });
});

test('claude code: 질문 키를 몰라도 두 번 끝나면 두 번 알린다 (s:0 억제 없음)', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://claude.ai/code/session_01abc');
    for (let i = 1; i <= 2; i++) {
      await page.evaluate(() => window.__t.run(true));
      await sleep(1500);
      await page.evaluate((k) => { window.__t.reply(`작업 ${k} 끝`); window.__t.run(false); }, i);
      await waitNotified(h, 'claudecode', i, 12_000);
    }
    const evs = await h.events();
    assert.equal(ofKind(evs, 'repeat').length + ofKind(evs, 'followup').length, 0);
    assert.equal(notified(evs, 'claudecode')[0].heading, '✅ Claude Code 작업 완료');
  });
});

test('보고 있는 탭이면 알리지 않고, 다른 탭을 보고 있으면 알린다', async () => {
  await withBrowser({ settings: { onlyWhenAway: true } }, async (h) => {
    const page = await h.open('https://chatgpt.com/c/presence');
    await page.bringToFront();
    await page.evaluate(() => { window.__t.ask('보고 있는 질문'); });
    (await srv.nextStream('chatgpt')).end('답');
    await waitFor(async () => ofKind(await h.events(), 'present').length === 1, { message: 'present 기록' });
    assert.equal(notified(await h.events()).length, 0);

    const other = await h.context.newPage();
    await other.goto('https://claude.ai/new');
    await other.bringToFront();
    await page.evaluate(() => { window.__t.ask('안 보고 있는 질문'); });
    (await srv.nextStream('chatgpt')).end('답 2');
    await waitNotified(h, 'chatgpt');
  });
});

test('확장이 다시 주입돼도(업데이트) 한 번만 알린다', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open('https://chatgpt.com/c/reinject');
    for (let i = 0; i < 2; i++) {
      await h.eval(async () => {
        const [t] = await chrome.tabs.query({ url: 'https://chatgpt.com/*' });
        await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['content.js'] });
        await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['page-hook.js'], world: 'MAIN' });
      });
    }
    await sleep(500);
    await page.evaluate(() => { window.__t.ask('질문'); });
    const s = await srv.nextStream('chatgpt');
    s.write('답');
    await sleep(300);
    s.end();
    await waitNotified(h, 'chatgpt');
    await sleep(2500);
    assert.equal(notified(await h.events(), 'chatgpt').length, 1);
    assert.equal(srv.streams.filter((x) => x.kind === 'chatgpt' && x.req.headers.host.startsWith('chatgpt.com')).length >= 1, true);
  });
});

test('codex: 작업이 진행 중에서 완료로 바뀌면 알린다', async () => {
  srv.codexTasks.items = [{ id: 'task_e_1', title: '테스트 작업', task_status_display: { latest_turn_status_display: { turn_status: 'in_progress' } } }];
  await withBrowser({}, async (h) => {
    const page = await h.open('https://chatgpt.com/codex');
    await waitFor(() => page.evaluate(() => window.__t.polls >= 3), { message: '작업 목록 조회' });
    await sleep(1200);
    srv.codexTasks.items = [{ id: 'task_e_1', title: '테스트 작업', task_status_display: { latest_turn_status_display: { turn_status: 'completed' } } }];
    const [n] = await waitNotified(h, 'codex');
    assert.equal(n.heading, '✅ Codex 작업 완료');
    const [p] = await h.pending();
    assert.equal(p.link, 'https://chatgpt.com/codex/tasks/task_e_1');
  });
  srv.codexTasks.items = [];
});

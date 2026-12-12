/* GPT Dots·Claude Duet e2e: 메신저형 화면의 새 메시지, Duet 작업의 끝 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, waitFor, waitNotified, notified, ofKind, sleep, FAST } from './harness.mjs';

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

const DOTS = 'https://chatgpt.com/dots/c/test';
const DUET = 'https://claude.ai/duet/chan_test';

// 탭에서 진행 중인 에피소드 키들
const activeEps = (h, urlPattern) => h.eval(async (pattern) => {
  const [t] = await chrome.tabs.query({ url: pattern });
  if (!t) return [];
  const k = `tab:${t.id}`;
  const st = (await chrome.storage.session.get(k))[k];
  return Object.entries(st?.eps || {}).filter(([, ep]) => Object.keys(ep.src || {}).length).map(([key]) => key).sort();
}, urlPattern);

/* ---------- GPT Dots ---------- */

// Dots 화면을 열고, 처음 그려지는 동안(1.5초)이 지나 "새 메시지"를 셀 준비가 될 때까지 기다린다
async function openDots(h) {
  const page = await h.open(DOTS);
  await waitFor(() => h.eval(async () => {
    const [t] = await chrome.tabs.query({ url: 'https://chatgpt.com/dots/*' });
    if (!t) return false;
    const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => window.__aiDoneNotifier?.diag?.().messenger?.ready });
    return r?.result === true;
  }), { message: 'Dots 기준선 준비' });
  return page;
}

test('dots: 닷이 먼저 보낸 메시지 → "GPT Dots 새 메시지" 알림 (미리보기 포함)', async () => {
  await withBrowser({}, async (h) => {
    const page = await openDots(h);
    await page.evaluate(() => window.__t.add({ text: '오늘 일정 정리해 뒀어요!' }));
    const [n] = await waitNotified(h, 'dots');
    assert.equal(n.heading, '💬 GPT Dots 새 메시지');
    const [p] = await h.pending();
    assert.equal(p.site, 'dots');
    assert.equal(p.preview, '오늘 일정 정리해 뒀어요!');
    await sleep(1500);
    assert.equal(notified(await h.events(), 'dots').length, 1, '한 번만 알려야 함');
  });
});

test('dots: 내 메시지·위로 불러온 예전 메시지·한꺼번에 불러온 묶음은 알리지 않는다', async () => {
  await withBrowser({}, async (h) => {
    const page = await openDots(h);
    await page.evaluate(() => window.__t.add({ self: true, text: '내가 보낸 말' }));
    await sleep(300);
    await page.evaluate(() => window.__t.prepend(5));
    await sleep(300);
    await page.evaluate(() => window.__t.bulk(6));
    await sleep(3000);
    assert.equal(notified(await h.events(), 'dots').length, 0);
    assert.equal((await h.pending()).length, 0);
  });
});

test('dots: 입력 표시만 켰다 꺼지면 알리지 않고, 입력 중 → 메시지 → 입력 끝이면 한 번 알린다', async () => {
  await withBrowser({}, async (h) => {
    const page = await openDots(h);
    await page.evaluate(() => window.__t.typing(true));
    await sleep(600);
    await page.evaluate(() => window.__t.typing(false));
    await waitFor(async () => ofKind(await h.events(), 'no-message').length === 1, { message: 'no-message 기록' });
    assert.equal(notified(await h.events(), 'dots').length, 0);

    await page.evaluate(() => window.__t.typing(true));
    await sleep(400);
    await page.evaluate(() => window.__t.add({ text: '첫 줄' }));
    await sleep(300);
    await page.evaluate(() => { window.__t.add({ text: '둘째 줄' }); window.__t.typing(false); });
    const [n] = await waitNotified(h, 'dots');
    assert.equal(n.heading, '💬 GPT Dots 새 메시지');
    assert.equal((await h.pending())[0].preview, '둘째 줄');
    await sleep(2000);
    assert.equal(notified(await h.events(), 'dots').length, 1, '메시지 두 줄이어도 한 번');
  });
});

test('dots: 시간 차를 두고 온 메시지는 매번 알린다 (한두 번 뒤에 멈추지 않음)', async () => {
  await withBrowser({}, async (h) => {
    const page = await openDots(h);
    for (let i = 1; i <= 3; i++) {
      await page.evaluate((k) => window.__t.add({ text: `소식 ${k}` }), i);
      await waitNotified(h, 'dots', i);
    }
    const ns = notified(await h.events(), 'dots');
    assert.equal(new Set(ns.map((n) => n.nid)).size, 3, '알림 id 는 매번 달라야 함');
  });
});

// 메시지 소켓으로 닷의 "응답 중" 신호를 보낸다 (실제 형식: calpico-chatgpt-messaging 주제의 calpico-is-responding-heartbeat)
const heartbeat = (typing = true) => srv.wsSend([{
  type: 'message',
  topic_id: 'calpico-chatgpt-messaging',
  payload: {
    type: 'calpico-is-responding-heartbeat',
    payload: { room_id: 'room_test', typing, timestamp: Date.now() / 1000, source: { role: 'user', account_user_id: 'user-dot' } },
  },
}]);
const dotsDiag = (h) => h.eval(async () => {
  const [t] = await chrome.tabs.query({ url: 'https://chatgpt.com/dots/*' });
  const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => window.__aiDoneNotifier?.diag?.().messenger });
  return r?.result;
});
// 닷이 몇 초 넘게 "일하는 중"인 테스트용: content.js 는 일하는 중일 때 30초마다 "아직 진행 중"을 보내므로,
// 실제 설정(멈춘 표시 정리 10분)처럼 정리 시간이 그 간격보다 길어야 한다 (FAST 의 4초면 테스트 안에서만 버려짐)
const BUSY_TIMINGS = { ...FAST, domStale: { ...FAST.domStale, default: 60_000 } };
async function openDotsWithSocket(h) {
  const page = await openDots(h);
  await waitFor(() => page.evaluate(() => window.__wsOpen === true), { message: '메시지 소켓 연결' });
  return page;
}

test('dots: "생각 중" 표시와 응답 중에 온 중간 메시지는 알리지 않고, 일을 마친 마지막 답만 한 번 알린다', async () => {
  await withBrowser({ timings: BUSY_TIMINGS }, async (h) => {
    const page = await openDotsWithSocket(h);
    heartbeat();
    await page.evaluate(() => window.__t.thinking(true));
    await sleep(1200);
    heartbeat();
    await page.evaluate(() => { window.__t.thinking(false); window.__t.add({ text: '결제 폼이 멈추는 원인을 찾았어요.' }); });
    for (let i = 0; i < 4; i++) { await sleep(1000); heartbeat(); }
    assert.equal(notified(await h.events(), 'dots').length, 0, '응답 중에 온 메시지·생각 중 표시는 알리지 않음');
    assert.ok((await dotsDiag(h)).socketBeats >= 5, '응답 중 신호를 받아야 함');

    await page.evaluate(() => window.__t.add({ text: '고쳤고 모바일·데스크톱에서 테스트도 마쳤어요. 검토해 주세요.' }));
    heartbeat(false);
    await waitNotified(h, 'dots');
    assert.equal((await h.pending())[0].preview, '고쳤고 모바일·데스크톱에서 테스트도 마쳤어요. 검토해 주세요.');
    await sleep(2000);
    assert.equal(notified(await h.events(), 'dots').length, 1, '마지막 답 한 번만');
  });
});

test('dots: 응답 중 신호가 끝 신호 없이 끊기면 10초 뒤 끝난 것으로 보고 알린다', async () => {
  await withBrowser({ timings: BUSY_TIMINGS }, async (h) => {
    const page = await openDotsWithSocket(h);
    heartbeat();
    await sleep(500);
    await page.evaluate(() => window.__t.add({ text: '세 곳을 비교했어요. A 장소가 가장 저렴해요.' }));
    await sleep(5000);
    assert.equal(notified(await h.events(), 'dots').length, 0, '마지막 신호 뒤 10초 동안은 아직 응답 중');
    await waitNotified(h, 'dots', 1, 15_000);
    assert.equal((await h.pending())[0].preview, '세 곳을 비교했어요. A 장소가 가장 저렴해요.');
  });
});

test('dots: "~해 볼게요" 같은 진행 안내만 남기고 멈추면 알리지 않고, 나중에 결과가 오면 알린다', async () => {
  await withBrowser({}, async (h) => {
    const page = await openDots(h);
    await page.evaluate(() => window.__t.add({ text: '확인해 보고 알려드릴게요.' }));
    await waitFor(async () => ofKind(await h.events(), 'interim').length === 1, { message: 'interim 기록' });
    assert.equal(notified(await h.events(), 'dots').length, 0);
    assert.equal((await h.pending()).length, 0);

    await page.evaluate(() => window.__t.add({ text: '확인했어요. 결제 폼 버그를 고쳤어요.' }));
    await waitNotified(h, 'dots');
    assert.equal((await h.pending())[0].preview, '확인했어요. 결제 폼 버그를 고쳤어요.');
  });
});

test('dots: data-visible 없이 붙었다 떨어지는 입력 중 표시도 기다린다', async () => {
  await withBrowser({ timings: BUSY_TIMINGS }, async (h) => {
    const page = await openDots(h);
    await page.evaluate(() => window.__t.indicator(true));
    await sleep(400);
    await page.evaluate(() => window.__t.add({ text: '첫 번째 자료를 찾았어요.' }));
    await sleep(2500);
    assert.equal(notified(await h.events(), 'dots').length, 0, '입력 중 표시가 있는 동안은 기다림');
    await page.evaluate(() => { window.__t.add({ text: '모두 정리했어요. 표로 보내 드렸어요.' }); window.__t.indicator(false); });
    await waitNotified(h, 'dots');
    assert.equal((await h.pending())[0].preview, '모두 정리했어요. 표로 보내 드렸어요.');
    await sleep(1500);
    assert.equal(notified(await h.events(), 'dots').length, 1);
  });
});

test('dots: "생각 중" 자리 행이 그 자리에서 실제 답으로 바뀌면 그 답을 한 번 알린다', async () => {
  await withBrowser({ timings: BUSY_TIMINGS }, async (h) => {
    const page = await openDots(h);
    await page.evaluate(() => window.__t.thinking(true));
    await sleep(2500);
    assert.equal(notified(await h.events(), 'dots').length, 0, '"생각 중" 자리 행은 메시지가 아님');
    await page.evaluate(() => window.__t.fillThinking('일정 세 개를 캘린더에 넣어 뒀어요.'));
    await waitNotified(h, 'dots');
    assert.equal((await h.pending())[0].preview, '일정 세 개를 캘린더에 넣어 뒀어요.');
    await sleep(1500);
    assert.equal(notified(await h.events(), 'dots').length, 1);
  });
});

test('dots: 맨 아래 "생각 중" 행 위로 끼워진 메시지도 세고, 생각이 끝나면 알린다', async () => {
  await withBrowser({ timings: BUSY_TIMINGS }, async (h) => {
    const page = await openDots(h);
    await page.evaluate(() => window.__t.thinking(true));
    await sleep(800);
    await page.evaluate(() => window.__t.addAboveThinking('표 정리를 끝냈어요. 확인해 주세요.'));
    await sleep(2000);
    assert.equal(notified(await h.events(), 'dots').length, 0, '"생각 중" 행이 남아 있는 동안은 기다림');
    await page.evaluate(() => window.__t.thinking(false));
    await waitNotified(h, 'dots');
    assert.equal((await h.pending())[0].preview, '표 정리를 끝냈어요. 확인해 주세요.');
  });
});

test('dots: 위쪽의 빈 예전 행이 나중에 채워지는 것은 새 메시지가 아니다', async () => {
  await withBrowser({}, async (h) => {
    const page = await openDots(h);
    await page.evaluate(() => window.__t.prependEmpty('old-empty'));
    await sleep(800);
    await page.evaluate(() => window.__t.fillRow('old-empty', '지난주에 보낸 예전 메시지'));
    await sleep(3000);
    assert.equal(notified(await h.events(), 'dots').length, 0);
    assert.equal((await h.pending()).length, 0);
  });
});

test('dots: 접힌 "생각한 과정" 표시가 붙은 짧은 답도 메시지로 알린다', async () => {
  await withBrowser({}, async (h) => {
    const page = await openDots(h);
    await page.evaluate(() => window.__t.addHtml('<details class="thinking-block"><summary>생각한 과정</summary>일정을 살펴봄</details><p>네, 알겠어요!</p>'));
    await waitNotified(h, 'dots');
    assert.match((await h.pending())[0].preview, /네, 알겠어요!/);
  });
});

test('dots: 화면에 남아 버린 짐작 표시(data-visible 없는 입력 중 표시)는 3분이 지나면 더 기다리지 않고 알린다', async () => {
  await withBrowser({ timings: BUSY_TIMINGS }, async (h) => {
    const page = await openDots(h);
    await page.evaluate(() => window.__t.indicator(true));
    await sleep(400);
    await page.evaluate(() => window.__t.add({ text: '첫 번째 자료를 찾았어요.' }));
    await sleep(1500);
    assert.equal(notified(await h.events(), 'dots').length, 0);
    assert.equal((await dotsDiag(h)).typing, true, '짐작 표시가 있는 동안은 일하는 중');
    // content.js 의 시계만 3분 넘게 앞당긴다 (확장의 격리 공간에서 실행 = content.js 와 같은 Date)
    await h.eval(async () => {
      const [t] = await chrome.tabs.query({ url: 'https://chatgpt.com/dots/*' });
      await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => { const real = Date.now.bind(Date); Date.now = () => real() + 181_000; } });
    });
    await waitNotified(h, 'dots');
    assert.equal((await h.pending())[0].preview, '첫 번째 자료를 찾았어요.');
  });
});

/* ---------- Claude Duet ---------- */

test('duet: 작업 중 → 끝 = "Claude Duet 작업 완료" 한 번 (큰 메시지 본문 이벤트는 건너뜀)', async () => {
  await withBrowser({}, async (h) => {
    await h.open(DUET);
    const d = await srv.nextDuet();
    d.activity(true);
    await waitFor(async () => (await activeEps(h, 'https://claude.ai/*')).join() === 'duet:chan_test:main', { message: 'Duet 에피소드 시작' });
    d.message('x'.repeat(100_000));
    await sleep(500);
    d.activity(false);
    const [n] = await waitNotified(h, 'duet');
    assert.equal(n.heading, '✅ Claude Duet 작업 완료');
    await sleep(1500);
    assert.equal(notified(await h.events(), 'duet').length, 1, '한 번만 알려야 함');
  });
});

test('duet: 두 작업(스레드)은 따로 끝나면 따로 알린다', async () => {
  await withBrowser({}, async (h) => {
    await h.open(DUET);
    const d = await srv.nextDuet();
    d.activity(true, 'thr_a');
    d.activity(true, 'thr_b');
    await waitFor(async () => (await activeEps(h, 'https://claude.ai/*')).length === 2, { message: '두 에피소드' });
    d.activity(false, 'thr_a');
    await waitNotified(h, 'duet', 1);
    assert.deepEqual(await activeEps(h, 'https://claude.ai/*'), ['duet:chan_test:thr_b']);
    d.activity(false, 'thr_b');
    const ns = await waitNotified(h, 'duet', 2);
    assert.notEqual(ns[0].nid, ns[1].nid);
  });
});

test('duet: 감시 스크립트가 뜨기 전에 온 "작업 중" 상태도 이어받는다', async () => {
  srv.duetSnapshot.chan_test = [[true, '']];
  try {
    await withBrowser({}, async (h) => {
      await h.open(DUET);
      const d = await srv.nextDuet();
      await waitFor(async () => (await activeEps(h, 'https://claude.ai/*')).length === 1, { message: 'Duet 에피소드 시작' });
      d.activity(false);
      const [n] = await waitNotified(h, 'duet');
      assert.equal(n.heading, '✅ Claude Duet 작업 완료');
    });
  } finally {
    delete srv.duetSnapshot.chan_test;
  }
});

test('duet: 작업 중에 스트림이 끊겼다가 다시 연결돼 "끝" 상태가 오면 알린다', async () => {
  try {
    await withBrowser({}, async (h) => {
      await h.open(DUET);
      const d1 = await srv.nextDuet();
      d1.activity(true);
      await waitFor(async () => (await activeEps(h, 'https://claude.ai/*')).length === 1, { message: 'Duet 에피소드 시작' });
      srv.duetSnapshot.chan_test = [[false, '']]; // 다시 연결하면 처음에 받는 상태
      d1.end();
      await srv.nextDuet(); // 페이지가 0.5초 뒤 다시 연결
      const [n] = await waitNotified(h, 'duet');
      assert.equal(n.heading, '✅ Claude Duet 작업 완료');
      assert.equal(ofKind(await h.events(), 'lost').length, 0);
    });
  } finally {
    delete srv.duetSnapshot.chan_test;
  }
});

test('duet: 작업 중에 화면을 떠나 다시 연결되지 않으면 알리지 않고 버린다', async () => {
  await withBrowser({}, async (h) => {
    const page = await h.open(DUET);
    const d = await srv.nextDuet();
    d.activity(true);
    await waitFor(async () => (await activeEps(h, 'https://claude.ai/*')).length === 1, { message: 'Duet 에피소드 시작' });
    await page.evaluate(() => { window.__reconnect = false; });
    d.end();
    await waitFor(async () => ofKind(await h.events(), 'lost').length === 1, { message: 'lost 기록', timeout: 10_000 });
    assert.equal(notified(await h.events(), 'duet').length, 0);
    assert.deepEqual(await activeEps(h, 'https://claude.ai/*'), []);
  });
});

test('duet: "작업 중" 신호만 남은 채 오래 소식이 없으면 "작업 완료"로 잘못 알리지 않는다', async () => {
  await withBrowser({}, async (h) => {
    await h.open(DUET);
    const d = await srv.nextDuet();
    d.activity(true);
    await waitFor(async () => (await activeEps(h, 'https://claude.ai/*')).length === 1, { message: 'Duet 에피소드 시작' });
    await waitFor(async () => ofKind(await h.events(), 'lost').length === 1, { message: 'lost 기록', timeout: 15_000 });
    assert.equal(ofKind(await h.events(), 'stale').length, 1);
    await sleep(1500);
    assert.equal(notified(await h.events(), 'duet').length, 0, '거짓 "작업 완료" 없음');
  });
});

test('keepAlive: Dots·Duet 탭은 메모리 절약 모드가 끄지 못하게 한다', async () => {
  await withBrowser({}, async (h) => {
    await h.open(DOTS);
    await h.open(DUET);
    await waitFor(async () => {
      const tabs = await h.eval(() => chrome.tabs.query({}).then((ts) => ts.map((t) => ({ url: t.url, keep: t.autoDiscardable === false }))));
      const ours = tabs.filter((t) => /\/(dots|duet)\//.test(t.url));
      return ours.length === 2 && ours.every((t) => t.keep);
    }, { message: 'Dots·Duet 탭 autoDiscardable=false' });
  });
});

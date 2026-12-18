/* 서비스 장애 e2e: 상태 페이지(가짜 서버) → 데스크톱 알림 · 툴바 경고 아이콘 · 팝업의 빨간 카드 */
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, waitFor, ofKind, fixture, sleep } from './harness.mjs';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });
afterEach(() => {
  srv.status.openai = fixture('openai-ok.json');
  srv.status.claude = fixture('claude-ok.json');
  srv.status.google = [];
});

async function withBrowser(opts, fn) {
  const h = await launch(srv, opts);
  try {
    await fn(h);
  } finally {
    await h.close();
  }
}

const WATCH = { statusWatch: true, statusNotify: true, statusRecovery: true };
const OPENAI_NOW = '01KY86GP2Z5YHMHCZEKT3D3V2G'; // 실제 2026-07-23 기록: ChatGPT 지연·오류 (원인 파악 단계)

const incidentsOf = async (h, vendor) => (await h.statusState())?.vendors?.[vendor]?.incidents || [];
const tabUrls = (h) => h.eval(() => chrome.tabs.query({}).then((ts) => ts.map((t) => t.pendingUrl || t.url)));

async function openPopup(h) {
  const pop = await h.context.newPage();
  await pop.goto(`chrome-extension://${h.extId}/popup.html`);
  await pop.waitForLoadState('load');
  return pop;
}

// 팝업의 "지금 확인" 버튼으로 바로 다시 확인
async function checkNow(h) {
  const pop = await openPopup(h);
  await pop.click('#open-settings');
  await pop.click('#status-check');
  await pop.waitForFunction(() => {
    const b = document.querySelector('#status-check');
    return b && !b.disabled && b.textContent === '지금 확인';
  });
  await pop.close();
}

const geminiIncident = (over = {}) => {
  const t = (minAgo) => new Date(Date.now() - minAgo * 60_000).toISOString();
  return {
    id: 'gm1', number: '4321', begin: t(30), created: t(28), end: null, modified: t(5),
    external_desc: '**Gemini 앱 응답 오류**\nSome Gemini users see errors.',
    updates: [{ created: t(5), when: t(5), text: 'We are investigating errors in the Gemini app.', status: 'SERVICE_DISRUPTION' }],
    most_recent_update: { created: t(5), when: t(5), text: 'We are investigating errors in the Gemini app.', status: 'SERVICE_DISRUPTION' },
    status_impact: 'SERVICE_DISRUPTION', severity: 'medium',
    affected_products: [{ title: 'Gemini', id: 'npdyhgECDJ6tB66MxXyo' }],
    uri: 'incidents/gm1',
    ...over,
  };
};

test('ChatGPT 장애 → 데스크톱 알림 하나 · 툴바 경고 아이콘, 다시 확인해도 같은 장애로 또 알리지 않음', async () => {
  srv.status.openai = fixture('openai-incident.json');
  await withBrowser({ settings: WATCH }, async (h) => {
    await waitFor(async () => (await incidentsOf(h, 'openai')).length === 3, { message: '장애 3건 저장' });
    const [ev] = await waitFor(async () => {
      const e = ofKind(await h.events(), 'outage');
      return e.length ? e : null;
    }, { message: '장애 알림' });
    assert.equal(ev.heading, '⚠️ ChatGPT 일부 장애');
    assert.equal(ev.site, 'openai');
    assert.ok(ev.nid.startsWith('status:openai:'));
    assert.ok(ev.nid in await h.notifications(), '데스크톱 알림이 떠 있어야 함');
    await waitFor(async () => (await h.iconState())?.frames?.includes('chatgpt:warn'), { message: '툴바 경고 아이콘' });
    assert.deepEqual(await incidentsOf(h, 'claude'), [], 'Claude 는 정상');

    await checkNow(h);
    await sleep(500);
    const outages = ofKind(await h.events(), 'outage');
    assert.equal(outages.length, 1, '복구 확인 중(monitoring)으로 처음 본 사건과 이미 알린 사건은 다시 알리지 않음');
  });
});

test('팝업: 빨간 장애 카드 · 마우스를 올리면 자세한 내용 · 업체 아이콘은 상태 페이지, 카드는 사건 페이지', async () => {
  srv.status.openai = fixture('openai-incident.json');
  await withBrowser({ settings: WATCH }, async (h) => {
    await waitFor(async () => (await incidentsOf(h, 'openai')).length === 3, { message: '장애 3건 저장' });

    let pop = await openPopup(h);
    await pop.waitForSelector('#outages:not([hidden]) .outage');
    assert.equal(await pop.locator('.outage').count(), 3);
    assert.equal(await pop.locator('.outage.lv-minor[data-vendor="openai"]').count(), 3);
    assert.equal(await pop.locator('.brand.warn[data-vendor="openai"]').count(), 1, '머리글 ChatGPT 아이콘에 경고 표시');
    assert.equal(await pop.locator('.brand.warn').count(), 1);

    const card = pop.locator(`.outage[data-id="${OPENAI_NOW}"]`);
    const tip = card.locator('.o-tip');
    assert.equal(await tip.isVisible(), false, '평소엔 자세한 내용이 숨어 있음');
    await card.hover();
    await tip.waitFor({ state: 'visible', timeout: 3000 });
    const text = await tip.innerText();
    assert.match(text, /원인 파악/);
    assert.match(text, /Sites/);
    assert.match(text, /상태 페이지/);

    await card.locator('.o-icon').click(); // 업체 아이콘 → 그 업체 상태 페이지
    await waitFor(async () => (await tabUrls(h)).includes('https://status.openai.com/'), { message: '상태 페이지 탭' });

    pop = await openPopup(h);
    await pop.waitForSelector('.outage');
    await pop.locator(`.outage[data-id="${OPENAI_NOW}"] .o-title`).click(); // 카드 → 그 사건 페이지
    await waitFor(async () => (await tabUrls(h)).includes(`https://status.openai.com/incidents/${OPENAI_NOW}`), { message: '사건 페이지 탭' });
  });
});

test('장애가 풀리면 "복구됨" 알림, 경고 아이콘과 카드가 사라진다', async () => {
  srv.status.openai = fixture('openai-incident.json');
  await withBrowser({ settings: WATCH }, async (h) => {
    await waitFor(async () => ofKind(await h.events(), 'outage').length === 1, { message: '장애 알림' });
    srv.status.openai = fixture('openai-ok.json');
    await checkNow(h);
    const [rec] = await waitFor(async () => {
      const e = ofKind(await h.events(), 'recovered');
      return e.length ? e : null;
    }, { message: '복구 알림' });
    assert.equal(rec.heading, '✅ ChatGPT 복구됨');
    assert.ok(rec.nid.startsWith('status:openai:'));
    assert.deepEqual(await incidentsOf(h, 'openai'), []);
    await waitFor(async () => !(await h.iconState())?.frames?.some((f) => f.endsWith(':warn')), { message: '경고 아이콘 사라짐' });
    const pop = await openPopup(h);
    await sleep(300);
    assert.equal(await pop.locator('#outages').isHidden(), true);
    assert.equal(await pop.locator('.brand.warn').count(), 0);
  });
});

test('상태 페이지를 못 읽으면(503) 마지막 상태를 그대로 두고, 복구 알림을 보내지 않는다', async () => {
  srv.status.openai = fixture('openai-incident.json');
  await withBrowser({ settings: WATCH }, async (h) => {
    await waitFor(async () => ofKind(await h.events(), 'outage').length === 1, { message: '장애 알림' });
    srv.status.openai = { __code: 503 };
    await checkNow(h);
    const v = await waitFor(async () => {
      const s = (await h.statusState())?.vendors?.openai;
      return s?.error ? s : null;
    }, { message: '오류 기록' });
    assert.match(v.error, /503/);
    assert.equal(v.incidents.length, 3, '못 읽었다고 장애가 없어진 것으로 보지 않음');
    const evs = await h.events();
    assert.equal(ofKind(evs, 'recovered').length, 0);
    assert.equal(ofKind(evs, 'status-error').length, 1);
    assert.ok((await h.iconState())?.frames?.includes('chatgpt:warn'), '경고 아이콘 유지');
  });
});

test('Gemini 장애(Google 상태 대시보드) → 알림 · Gemini 경고 아이콘, 다른 Google 제품 사건은 무시', async () => {
  srv.status.google = [
    geminiIncident(),
    geminiIncident({ id: 'gx9', affected_products: [{ title: 'Gmail', id: 'prPt2Yra2CbGsbEm9cpC' }], uri: 'incidents/gx9' }),
  ];
  await withBrowser({ settings: WATCH }, async (h) => {
    const [ev] = await waitFor(async () => {
      const e = ofKind(await h.events(), 'outage').filter((x) => x.site === 'google');
      return e.length ? e : null;
    }, { message: 'Gemini 장애 알림' });
    assert.equal(ev.heading, '⚠️ Gemini 일부 장애');
    const list = await incidentsOf(h, 'google');
    assert.deepEqual(list.map((i) => i.id), ['gm1']);
    assert.equal(list[0].title, 'Gemini 앱 응답 오류');
    assert.equal(list[0].url, 'https://www.google.com/appsstatus/dashboard/incidents/gm1');
    await waitFor(async () => (await h.iconState())?.frames?.includes('gemini:warn'), { message: 'Gemini 경고 아이콘' });
  });
});

test('데스크톱 알림을 꺼 두면 알림 없이 카드와 아이콘으로만 보여 준다', async () => {
  srv.status.openai = fixture('openai-incident.json');
  await withBrowser({ settings: { ...WATCH, statusNotify: false } }, async (h) => {
    await waitFor(async () => (await incidentsOf(h, 'openai')).length === 3, { message: '장애 3건 저장' });
    await waitFor(async () => (await h.iconState())?.frames?.includes('chatgpt:warn'), { message: '툴바 경고 아이콘' });
    await sleep(500);
    assert.equal(ofKind(await h.events(), 'outage').length, 0);
    assert.equal(Object.keys(await h.notifications()).filter((k) => k.startsWith('status:')).length, 0);
    const pop = await openPopup(h);
    await pop.waitForSelector('.outage');
    assert.equal(await pop.locator('.outage').count(), 3);
  });
});

test('업체 감시를 끄면 그 업체 카드와 경고 아이콘이 사라진다', async () => {
  srv.status.openai = fixture('openai-incident.json');
  await withBrowser({ settings: WATCH }, async (h) => {
    await waitFor(async () => (await h.iconState())?.frames?.includes('chatgpt:warn'), { message: '툴바 경고 아이콘' });
    await h.set({ status_openai: false });
    await waitFor(async () => !(await h.iconState())?.frames?.includes('chatgpt:warn'), { message: '경고 아이콘 사라짐' });
    const pop = await openPopup(h);
    await sleep(300);
    assert.equal(await pop.locator('.outage').count(), 0);
  });
});

/* ---------- 3.1: 확인 간격 슬라이더 ---------- */
const periodOf = (h, vendor) => h.eval((n) => chrome.alarms.get(n).then((a) => a?.periodInMinutes ?? null), `status:${vendor}`);

test('간격 슬라이더: 기본 1분, 30초로 바꾸면 세 서비스 모두 30초마다 확인', async () => {
  await withBrowser({ settings: WATCH }, async (h) => {
    await waitFor(async () => (await periodOf(h, 'openai')) === 1, { message: '기본 1분 알람' });
    const pop = await openPopup(h);
    await pop.click('#open-settings');
    assert.equal(await pop.textContent('#every-out'), '1분');
    await pop.locator('[data-key="statusEverySec"]').fill('0'); // 맨 왼쪽 칸 = 30초
    await waitFor(async () => (await pop.textContent('#every-out')) === '30초', { message: '표시 30초' });
    await waitFor(async () => (await h.eval(() => chrome.storage.sync.get('statusEverySec'))).statusEverySec === 30, { message: '30초 저장' });
    await waitFor(async () => (await periodOf(h, 'openai')) === 0.5 && (await periodOf(h, 'claude')) === 0.5, { message: '30초 알람' });
    // Gemini 장애 파일은 압축하면 약 36KB 라 30초도 허용 (2026-12-18 확인)
    await waitFor(async () => (await periodOf(h, 'google')) === 0.5, { message: 'Gemini 30초 알람' });
    await pop.locator('[data-key="statusEverySec"]').fill('5'); // 맨 오른쪽 칸 = 10분
    await waitFor(async () => (await periodOf(h, 'google')) === 10, { message: '10분 알람' });
    assert.equal(await pop.textContent('#every-out'), '10분');
    await pop.close();
  });
});

test('30초 간격이면 15초 지나 다시 확인한다 (예전의 1분 고정 중복 방지에 막히지 않음)', async () => {
  await withBrowser({ settings: { ...WATCH, statusEverySec: 30 } }, async (h) => {
    const reads = () => srv.requests.filter((r) => r.host === 'status.openai.com').length;
    await waitFor(async () => (await h.statusState())?.vendors?.openai?.checkedAt, { message: '첫 확인' });
    const before = reads();
    const { checkedAt } = (await h.statusState()).vendors.openai;
    await sleep(Math.max(0, checkedAt + 16_000 - Date.now()));
    await h.eval(() => globalThis.aidn.status.checkAll());
    assert.ok(reads() > before, '16초 뒤 다시 읽어야 함');
  });
});

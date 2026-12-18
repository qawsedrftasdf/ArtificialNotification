import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VENDORS, parseStatuspage, parseGoogle, parseVendor, diffIncidents, LEVEL_KO,
} from '../../ai-done-notifier/bg/status-parse.js';

// 실제 status.openai.com/api/v2/summary.json 모양 (incident.io, 사건에 구성요소 목록이 없음)
const OA = {
  conversations: { id: '01JMXBNJXGV1T5GT2M9XA83XNG', name: 'Conversations' },
  chatLogin: { id: '01JMXBNJXG1S2D9V65P1ZZTD94', name: 'Login' },
  apiLogin: { id: '01JSM5RTJWHRWDTS6Q604VEW3B', name: 'Login' },
  responses: { id: '01JP8CD9JR3HR6Y7G4Q75N4DVW', name: 'Responses' },
  codexWeb: { id: '01JVCV8YSWZFRSM1G5CVP253SK', name: 'Codex Web' },
};
const comp = (c, status = 'operational') => ({ ...c, status, created_at: '2025-02-25T01:31:15Z', updated_at: '2026-07-23T19:16:25Z', position: 0 });
const update = (body, status, at) => ({ id: `u${at}`, body, status, created_at: at, display_at: at, updated_at: at });
const incident = (id, name, { status = 'investigating', impact = 'minor', updates = [], components } = {}) => ({
  id, name, status, impact, created_at: '2026-07-23T17:50:00Z', updated_at: '2026-07-23T19:16:25Z',
  page_id: 'p', incident_updates: updates, ...(components ? { components } : {}),
});
const openaiSummary = ({ incidents = [], components = [] } = {}) => ({
  page: { id: 'p', name: 'OpenAI', url: 'https://evil.example/', updated_at: '2026-07-23T19:16:25Z' },
  status: { description: 'x', indicator: incidents.length ? 'minor' : 'none' },
  components, incidents, scheduled_maintenances: [],
});

test('openai: ChatGPT 사건은 제목·구성요소 상태로 골라낸다', () => {
  const data = openaiSummary({
    components: [comp(OA.conversations, 'degraded_performance'), comp(OA.chatLogin, 'degraded_performance'), comp(OA.responses)],
    incidents: [
      incident('01KY86GP2Z5YHMHCZEKT3D3V2G', 'Some users are experiencing increased latency and error rates in ChatGPT', {
        status: 'identified',
        updates: [update('We have identified that users are experiencing elevated errors.\n\nWe are working on a mitigation.', 'identified', '2026-07-23T19:16:25Z')],
      }),
      incident('01KY7SX5MYJ2BP51X5MXAPYX71', 'Elevated Error Rates', {
        status: 'monitoring',
        updates: [
          update('We have applied the mitigation and are monitoring the recovery.', 'monitoring', '2026-07-23T18:50:34Z'),
          update('We are continuing to work on implementing a mitigation.', 'identified', '2026-07-23T17:58:26Z'),
        ],
      }),
    ],
  });
  const list = parseStatuspage('openai', data);
  assert.equal(list.length, 2);
  const [a, b] = list;
  assert.equal(a.vendor, 'openai');
  assert.equal(a.id, '01KY86GP2Z5YHMHCZEKT3D3V2G');
  assert.equal(a.level, 'minor');
  assert.equal(a.state, 'identified');
  assert.equal(a.stage, '원인 파악');
  assert.equal(a.url, 'https://status.openai.com/incidents/01KY86GP2Z5YHMHCZEKT3D3V2G'); // 피드의 page.url 은 믿지 않음
  assert.equal(a.update, 'We have identified that users are experiencing elevated errors. We are working on a mitigation.');
  assert.deepEqual(a.components, ['Conversations', 'Login']);
  assert.equal(b.title, 'Elevated Error Rates');
  assert.equal(b.stage, '복구 확인 중');
  assert.equal(b.update, 'We have applied the mitigation and are monitoring the recovery.'); // 가장 최근 업데이트
  assert.equal(a.startedAt, Date.parse('2026-07-23T17:50:00Z'));
});

test('openai: API 전용 사건이나 ChatGPT 가 멀쩡할 때의 일반 사건은 제외', () => {
  const data = openaiSummary({
    components: [comp(OA.conversations), comp(OA.apiLogin, 'partial_outage'), comp(OA.responses, 'partial_outage')],
    incidents: [
      incident('i1', 'Increased latency for the Responses API'),
      incident('i2', 'Elevated Error Rates'),
    ],
  });
  assert.deepEqual(parseStatuspage('openai', data), []);
});

test('openai: 사건이 없어도 ChatGPT·Codex 구성요소가 장애면 항목을 만든다', () => {
  const major = parseStatuspage('openai', openaiSummary({
    components: [comp(OA.conversations, 'major_outage'), comp(OA.codexWeb, 'partial_outage'), comp(OA.responses, 'major_outage')],
  }));
  assert.equal(major.length, 1);
  assert.equal(major[0].id, 'components');
  assert.equal(major[0].level, 'major');
  assert.deepEqual(major[0].components, ['Conversations', 'Codex Web']);
  assert.match(major[0].title, /Conversations, Codex Web/);
  assert.equal(major[0].url, 'https://status.openai.com/');

  const slow = parseStatuspage('openai', openaiSummary({ components: [comp(OA.conversations, 'degraded_performance')] }));
  assert.equal(slow.length, 1);
  assert.equal(slow[0].level, 'info'); // 성능 저하는 카드만 (알림 없음)
});

// status.claude.com (Atlassian Statuspage, 사건에 구성요소 목록이 있음)
const CL = {
  web: { id: 'rwppv331jlwc', name: 'claude.ai' },
  code: { id: 'yyzkbfz2thpt', name: 'Claude Code' },
  api: { id: 'k8w3r06qmzrp', name: 'Claude API (api.anthropic.com)' },
  cloud: { id: '60k546tlxqz7', name: 'Claude on Cloud Platforms', group: true, components: ['w14q5j51spbm'] },
};
const claudeSummary = ({ incidents = [], components = [], scheduled_maintenances = [] } = {}) => ({
  page: { id: 'tymt9n04zgry', name: 'Claude', url: 'https://status.claude.com' },
  status: { indicator: 'none', description: 'x' }, components, incidents, scheduled_maintenances,
});

test('claude: 사건의 구성요소로 관련 여부를 판단하고, 구성요소 상태로 심각도를 올린다', () => {
  const list = parseStatuspage('claude', claudeSummary({
    components: [comp(CL.web, 'major_outage'), comp(CL.code), comp(CL.api, 'major_outage'), comp(CL.cloud)],
    incidents: [
      incident('web1', 'Elevated error rates', { impact: 'minor', components: [comp(CL.web, 'major_outage'), comp(CL.api, 'major_outage')] }),
      incident('api1', 'Elevated errors on the API', { impact: 'major', components: [comp(CL.api, 'major_outage')] }),
      incident('code1', 'Claude Code sessions failing to start', { impact: 'minor' }),
      incident('gen1', 'Degraded performance', { impact: 'none' }),
    ],
  }));
  assert.deepEqual(list.map((i) => i.id), ['web1', 'code1', 'gen1']); // gen1: 구성요소 없음 + claude.ai 가 장애 중
  assert.equal(list[0].level, 'major'); // impact minor 지만 claude.ai 가 major_outage
  assert.deepEqual(list[0].components, ['claude.ai']);
  assert.equal(list[0].url, 'https://status.claude.com/incidents/web1');
  assert.equal(list[1].level, 'minor');
  assert.equal(list[2].level, 'major');
});

test('claude: 진행 중 점검만 넣는다', () => {
  const list = parseStatuspage('claude', claudeSummary({
    components: [comp(CL.web, 'under_maintenance')],
    scheduled_maintenances: [
      { ...incident('m1', 'Scheduled maintenance for claude.ai', { status: 'in_progress', impact: 'maintenance' }), components: [comp(CL.web, 'under_maintenance')] },
      { ...incident('m2', 'Future maintenance', { status: 'scheduled', impact: 'maintenance' }), components: [comp(CL.web)] },
    ],
  }));
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'm1');
  assert.equal(list[0].level, 'maintenance');
  assert.equal(list[0].stage, '점검 중');
});

// www.google.com/appsstatus/dashboard/incidents.json (배열, end 가 비면 진행 중)
const gIncident = (over = {}) => ({
  id: 'gx1', number: '123', begin: '2026-12-11T10:00:00+00:00', created: '2026-12-11T10:05:00+00:00',
  end: null, modified: '2026-12-11T11:00:00+00:00',
  external_desc: '**Title**\nGemini users are experiencing errors.\n**Description**\nWe are investigating.',
  updates: [{ created: '2026-12-11T11:00:00+00:00', when: '2026-12-11T11:00:00+00:00', text: '# Update\nWe are **investigating** reports.', status: 'SERVICE_DISRUPTION' }],
  most_recent_update: { created: '2026-12-11T11:00:00+00:00', when: '2026-12-11T11:00:00+00:00', text: '# Update\nWe are **investigating** reports.', status: 'SERVICE_DISRUPTION' },
  status_impact: 'SERVICE_DISRUPTION', severity: 'medium',
  affected_products: [{ title: 'Gemini', id: 'npdyhgECDJ6tB66MxXyo' }],
  uri: 'incidents/gx1',
  ...over,
});

test('google: 진행 중인 Gemini 사건만, 제목은 external_desc 에서', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');
  const list = parseGoogle([
    gIncident(),
    gIncident({ id: 'gx2', end: '2026-12-11T11:30:00+00:00' }),
    gIncident({ id: 'gx3', affected_products: [{ title: 'Gmail', id: 'prPt2Yra2CbGsbEm9cpC' }] }),
    gIncident({ id: 'gx4', status_impact: 'SERVICE_OUTAGE', uri: 'javascript:alert(1)' }),
    gIncident({ id: 'gx5', begin: '2026-12-12T10:00:00+00:00' }),
    gIncident({ id: 'gx6', affected_products: [{ title: 'Gemini', id: 'other' }], status_impact: 'SERVICE_INFORMATION' }),
    null, 'x',
  ], now);
  assert.deepEqual(list.map((i) => i.id), ['gx1', 'gx4', 'gx6']);
  assert.equal(list[0].title, 'Gemini users are experiencing errors.');
  assert.equal(list[0].level, 'minor');
  assert.equal(list[0].stage, '일부 장애');
  assert.equal(list[0].update, 'Update We are investigating reports.');
  assert.equal(list[0].url, 'https://www.google.com/appsstatus/dashboard/incidents/gx1');
  assert.equal(list[1].level, 'major');
  assert.equal(list[1].url, 'https://www.google.com/appsstatus/dashboard/incidents/gx4'); // 이상한 주소는 쓰지 않음
  assert.equal(list[2].level, 'info');
  assert.equal(parseGoogle({ not: 'a list' }, now).length, 0);
});

test('parseVendor 는 업체에 맞는 해석기를 쓴다', () => {
  assert.equal(parseVendor('google', [gIncident()], Date.parse('2026-12-11T12:00:00Z')).length, 1);
  assert.equal(parseVendor('claude', claudeSummary()).length, 0);
  assert.deepEqual(parseVendor('nope', {}), []);
  assert.deepEqual(Object.keys(VENDORS), ['openai', 'claude', 'google']);
  assert.equal(LEVEL_KO.major, '장애');
});

test('diffIncidents: 새 장애·심해짐·복구, 이미 복구 중인 사건은 새로 알리지 않음', () => {
  const inc = (id, level, state = 'investigating', title = id) => ({ vendor: 'openai', id, title, level, state, url: `u/${id}` });
  let d = diffIncidents({}, [inc('a', 'minor'), inc('b', 'info'), inc('c', 'major', 'monitoring')]);
  assert.deepEqual(d.alerts.map((x) => [x.incident.id, x.kind]), [['a', 'new']]);
  assert.deepEqual(Object.keys(d.alerted), ['a']);

  d = diffIncidents(d.alerted, [inc('a', 'minor'), inc('b', 'info')]);
  assert.equal(d.alerts.length, 0);
  assert.equal(d.recovered.length, 0);

  d = diffIncidents(d.alerted, [inc('a', 'major', 'identified', 'A bigger')]);
  assert.deepEqual(d.alerts.map((x) => [x.incident.id, x.kind]), [['a', 'worse']]);
  assert.equal(d.alerted.a.rank, 2);

  d = diffIncidents(d.alerted, [inc('a', 'minor')]); // 덜 심해짐: 알리지 않음, 기록은 그대로
  assert.equal(d.alerts.length, 0);
  assert.equal(d.alerted.a.rank, 2);

  d = diffIncidents(d.alerted, []);
  assert.deepEqual(d.recovered.map((r) => [r.id, r.title, r.url]), [['a', 'a', 'u/a']]);
  assert.deepEqual(d.alerted, {});
});

test('diffIncidents: 구성요소 항목이 사건으로 바뀌면 복구 알림을 보내지 않는다', () => {
  const comps = { vendor: 'openai', id: 'components', title: 'Conversations 전체 장애', level: 'major', state: '', url: 'x' };
  let d = diffIncidents({}, [comps]);
  assert.equal(d.alerts.length, 1);
  d = diffIncidents(d.alerted, [{ vendor: 'openai', id: 'real', title: 'ChatGPT down', level: 'major', state: 'investigating', url: 'y' }]);
  assert.deepEqual(d.alerts.map((x) => x.incident.id), ['real']);
  assert.equal(d.recovered.length, 0);
  assert.deepEqual(Object.keys(d.alerted), ['real']);
});

/* ---------- 3.1: 확인 간격 ---------- */
import { STATUS_STEPS, snapEvery, periodSec, recentCheckMs, fmtEvery } from '../../ai-done-notifier/bg/status-parse.js';

test('간격: 허용 값은 30초~10분 여섯 칸', () => {
  assert.deepEqual(STATUS_STEPS, [30, 60, 120, 180, 300, 600]);
});

test('snapEvery: 이상한 값은 가장 가까운 허용 값으로 (같은 거리면 짧은 쪽)', () => {
  assert.equal(snapEvery(undefined), 60);
  assert.equal(snapEvery('abc'), 60);
  assert.equal(snapEvery(null), 60);
  assert.equal(snapEvery(45), 30);
  assert.equal(snapEvery(99999), 600);
  assert.equal(snapEvery(120), 120);
  assert.equal(snapEvery('300'), 300);
  assert.equal(snapEvery(0), 30);
});

test('periodSec: 슬라이더 값, 단 업체별 최소값 아래로는 안 내려감', () => {
  assert.equal(periodSec({ statusEverySec: 30 }, 'openai'), 30);
  assert.equal(periodSec({ statusEverySec: 30 }, 'claude'), 30);
  assert.equal(periodSec({ statusEverySec: 30 }, 'google'), VENDORS.google.minSec);
  assert.equal(periodSec({ statusEverySec: 600 }, 'google'), 600);
  assert.equal(periodSec({}, 'openai'), 60);
  for (const V of Object.values(VENDORS)) assert.ok([30, 60].includes(V.minSec));
});

test('recentCheckMs: 중복 확인 방지는 주기의 절반, 최대 1분', () => {
  assert.equal(recentCheckMs(30), 15_000);
  assert.equal(recentCheckMs(60), 30_000);
  assert.equal(recentCheckMs(120), 60_000);
  assert.equal(recentCheckMs(600), 60_000);
});

test('fmtEvery: 30초 · 1분 · 10분', () => {
  assert.equal(fmtEvery(30), '30초');
  assert.equal(fmtEvery(60), '1분');
  assert.equal(fmtEvery(120), '2분');
  assert.equal(fmtEvery(600), '10분');
});

/* 서비스 상태 페이지 해석 (순수 함수, 크롬 API 없음)
 *
 * 장애 항목: { vendor, id, title, level, state, stage, startedAt, updatedAt, url, components, update }
 *   level : 'major'(장애) | 'minor'(일부 장애) | 'maintenance'(점검 중) | 'info'(성능 저하·안내, 알림 없이 카드만)
 *   state : 원래 단계 값 (investigating·identified·monitoring·in_progress … / Google 은 SERVICE_…)
 *   stage : 단계의 한국어 이름
 *   title·update 는 상태 페이지의 원문(대개 영어) 그대로.
 * 주소는 피드에 적힌 것을 믿지 않고 업체 상태 페이지 주소로 직접 만든다.
 */

export const VENDORS = Object.freeze({
  openai: {
    name: 'ChatGPT', brand: 'chatgpt', covers: 'ChatGPT · Codex · GPT Dots', minSec: 30, kind: 'statuspage',
    page: 'https://status.openai.com/', api: 'https://status.openai.com/api/v2/summary.json',
  },
  claude: {
    name: 'Claude', brand: 'claude', covers: 'Claude · Claude Code · Claude Duet', minSec: 30, kind: 'statuspage',
    page: 'https://status.claude.com/', api: 'https://status.claude.com/api/v2/summary.json',
  },
  google: {
    name: 'Gemini', brand: 'gemini', covers: 'Gemini', minSec: 30, kind: 'google', // 압축 약 36KB, Last-Modified 로 304 (2026-12-18 확인)
    page: 'https://www.google.com/appsstatus/dashboard/', api: 'https://www.google.com/appsstatus/dashboard/incidents.json',
  },
});

/* ---------- 확인 간격 (설정 statusEverySec, 초) ---------- */
export const STATUS_STEPS = Object.freeze([30, 60, 120, 180, 300, 600]);
// 이상한 값은 가장 가까운 허용 값으로 (같은 거리면 짧은 쪽), 숫자가 아니면 1분
export function snapEvery(v) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() ? Number(v) : NaN);
  if (!Number.isFinite(n)) return 60;
  return STATUS_STEPS.reduce((best, s) => (Math.abs(s - n) < Math.abs(best - n) ? s : best));
}
export const periodSec = (cfg, vendor) => Math.max(snapEvery(cfg?.statusEverySec), VENDORS[vendor]?.minSec || 30);
// 알람이 몰려 깨어난 경우 등: 이 시간 안에 확인했으면 다시 읽지 않음 (주기의 절반, 최대 1분)
export const recentCheckMs = (sec) => Math.min(60_000, sec * 500);
export const fmtEvery = (sec) => (sec < 60 ? `${sec}초` : `${Math.round(sec / 60)}분`);

export const LEVEL_KO = Object.freeze({ major: '장애', minor: '일부 장애', maintenance: '점검 중', info: '성능 저하·안내' });
const STAGE_KO = {
  investigating: '조사 중', identified: '원인 파악', monitoring: '복구 확인 중', resolved: '해결됨', postmortem: '사후 분석',
  scheduled: '점검 예정', in_progress: '점검 중', verifying: '점검 확인 중', completed: '점검 끝',
  SERVICE_OUTAGE: '장애', SERVICE_DISRUPTION: '일부 장애', SERVICE_INFORMATION: '안내', AVAILABLE: '복구됨',
};
const SEV = { info: 0, maintenance: 1, minor: 2, major: 3 };
const RANK = { minor: 1, major: 2 }; // 데스크톱 알림을 보내는 단계
const IMPACT_LEVEL = { critical: 'major', major: 'major', minor: 'minor', maintenance: 'maintenance', none: 'info' };
const COMP_LEVEL = { major_outage: 'major', partial_outage: 'minor', degraded_performance: 'info', under_maintenance: 'maintenance' };
const COMP_KO = { major_outage: '전체 장애', partial_outage: '일부 장애', degraded_performance: '성능 저하', under_maintenance: '점검 중' };
const GOOGLE_LEVEL = { SERVICE_OUTAGE: 'major', SERVICE_DISRUPTION: 'minor' };
const GEMINI_PRODUCT = 'npdyhgECDJ6tB66MxXyo';

// 이 확장이 감시하는 서비스와 관련된 구성요소·글
const RELEVANT = {
  openai: {
    // status.openai.com 의 ChatGPT 묶음 전체 + Codex Web
    ids: new Set([
      '01JMXBNJXGV1T5GT2M9XA83XNG', '01JMXBNJXG1S2D9V65P1ZZTD94', '01KX45G1SH21AX5DT93D4HMF0P', '01KMKFAMWKQ81YWSE1Z18R6VHR',
      '01JNKS9D9S72PMP1938PVFFQN4', '01JMXBNJXGKKP51D4DEJ2HZJ8Q', '01JMXBNJXG1YMQPPCPCQX3MPA2', '01JMXBNJXGGT5SR5DB9J7GYY48',
      '01JSFK5QX36ZRW0TW0ZV0ZYFXQ', '01JQ7EKW990MSPSWVXC7VPV2ZJ', '01JSYVYQSWMJ9QG35XHP08BHA7', '01JSG1XMJ9RVJJQ0E85NVSJ2AZ',
      '01K8C008QVXHA6JX98PAS42VPD', '01KX45G1SHQQ9DTAX9S4W7FV8G', '01K6TVGGGDCP0PPGCHXAG3AQX8', '01JVCV8YSWZFRSM1G5CVP253SK',
    ]),
    names: /^(?:conversations|chatgpt\b.*|codex web|deep research|gpts|voice mode|file uploads|image generation|dots|gpt dots)$/i,
    text: /chatgpt|codex|\bdots\b|\bgpts?\b|deep research|voice mode|conversations/i,
    apiText: /\bapis?\b|responses|chat completions|\bbatch\b|fine-?tun|embeddings|realtime|assistants|moderations|playground|platform\.openai|\bsora\b|fedramp|\bads\b/i,
  },
  claude: {
    ids: new Set(['rwppv331jlwc', 'yyzkbfz2thpt']), // claude.ai, Claude Code
    names: /^(?:claude\.ai|claude code|claude duet|duet)$/i,
    text: /claude\.ai|claude code|\bduet\b|claude (?:app|apps|chat|web)\b/i,
    apiText: /\bapis?\b|console|platform\.claude|bedrock|vertex|foundry|cloud platforms?|government|\baws\b|google cloud|microsoft/i,
  },
};

/* ---------- 도우미 ---------- */
const ts = (v) => (typeof v === 'string' ? Date.parse(v) || 0 : 0);
const str = (v) => (typeof v === 'string' ? v : '');
const worse = (a, b) => (b && SEV[b] > SEV[a] ? b : a);
export function clean(text, max = 300) {
  let t = str(text)
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')       // 제목 표시
    .replace(/(\*\*|__|`)/g, '')               // 굵게·코드
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')   // 링크는 글자만
    .replace(/\s+/g, ' ').trim();
  if (t.length > max) t = `${t.slice(0, max - 1)}…`;
  return t;
}
const latestUpdate = (ups) => (Array.isArray(ups) ? ups : [])
  .filter((u) => u && typeof u === 'object')
  .reduce((best, u) => (!best || ts(u.display_at || u.created_at || u.when) > ts(best.display_at || best.created_at || best.when) ? u : best), null);
const incidentUrl = (vendor, id) => `${VENDORS[vendor].page}incidents/${encodeURIComponent(id)}`;

/* ---------- Statuspage 형식 (status.openai.com, status.claude.com) ---------- */
export function parseStatuspage(vendor, data) {
  const R = RELEVANT[vendor];
  if (!R || !data || typeof data !== 'object') return [];
  const isRel = (c) => Boolean(c && (R.ids.has(c.id) || R.names.test(str(c.name))));
  const parts = (list) => (Array.isArray(list) ? list : []).filter((c) => c && typeof c === 'object' && !c.group);
  const badRel = parts(data.components).filter((c) => isRel(c) && COMP_LEVEL[c.status]);
  const out = [];

  const add = (inc, maint) => {
    const latest = latestUpdate(inc.incident_updates);
    const text = `${str(inc.name)} ${str(latest?.body)}`;
    const own = parts(inc.components);
    let rel;
    let byComponents = false;
    if (own.length) {
      rel = own.some(isRel);
      byComponents = true;
    } else if (R.text.test(text)) {
      rel = true;
    } else if (R.apiText.test(text)) {
      rel = false;
    } else { // 무엇을 말하는지 알 수 없는 글: 관련 구성요소가 이상할 때만
      rel = badRel.length > 0;
      byComponents = true;
    }
    if (!rel) return;
    const comps = own.length ? own.filter(isRel) : badRel;
    let level = maint ? 'maintenance' : (IMPACT_LEVEL[inc.impact] || 'info');
    if (byComponents) for (const c of comps) level = worse(level, COMP_LEVEL[c.status]);
    out.push({
      vendor,
      id: str(inc.id).slice(0, 80),
      title: clean(inc.name, 140) || '이름 없는 사건',
      level,
      state: str(inc.status),
      stage: STAGE_KO[inc.status] || '',
      startedAt: ts(inc.started_at) || ts(inc.created_at),
      updatedAt: ts(inc.updated_at) || ts(inc.created_at),
      url: incidentUrl(vendor, str(inc.id)),
      components: comps.map((c) => clean(c.name, 40)).slice(0, 6),
      update: clean(latest?.body),
    });
  };
  for (const inc of Array.isArray(data.incidents) ? data.incidents : []) {
    if (inc && typeof inc === 'object' && str(inc.id) && inc.status !== 'resolved' && inc.status !== 'postmortem') add(inc, false);
  }
  for (const m of Array.isArray(data.scheduled_maintenances) ? data.scheduled_maintenances : []) {
    if (m && typeof m === 'object' && str(m.id) && (m.status === 'in_progress' || m.status === 'verifying')) add(m, true);
  }

  // 사건 글은 없는데 관련 구성요소가 이상함 → 구성요소 항목 하나
  const live = badRel.filter((c) => c.status !== 'under_maintenance');
  if (live.length && !out.some((i) => i.level !== 'maintenance')) {
    let level = 'info';
    let worst = 'degraded_performance';
    for (const c of live) {
      if (SEV[COMP_LEVEL[c.status]] > SEV[level]) { level = COMP_LEVEL[c.status]; worst = c.status; }
    }
    const names = live.map((c) => clean(c.name, 40));
    out.push({
      vendor,
      id: 'components',
      title: `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` 외 ${names.length - 3}개` : ''} ${COMP_KO[worst]}`,
      level,
      state: worst,
      stage: '',
      startedAt: Math.min(...live.map((c) => ts(c.updated_at) || Infinity)) || 0,
      updatedAt: Math.max(0, ...live.map((c) => ts(c.updated_at))),
      url: VENDORS[vendor].page,
      components: names.slice(0, 6),
      update: '',
    });
    const last = out[out.length - 1];
    if (!Number.isFinite(last.startedAt)) last.startedAt = 0;
  }
  return out;
}

/* ---------- Google Workspace 상태 (incidents.json) ---------- */
function googleTitle(desc) {
  const d = str(desc);
  const m = d.match(/\*\*Title\*\*\s*\n+\s*([^\n]+)/i);
  if (m) return clean(m[1], 140);
  const first = d.split('\n').map((l) => clean(l, 140)).find((l) => l && !/^(title|description)$/i.test(l));
  return first || '이름 없는 사건';
}
function googleUrl(inc) {
  const base = VENDORS.google.page;
  try {
    const u = new URL(str(inc.uri), base);
    if (u.protocol === 'https:' && u.hostname === 'www.google.com' && u.pathname.startsWith('/appsstatus/dashboard/')) return u.href;
  } catch { /* 이상한 주소 */ }
  return `${base}incidents/${encodeURIComponent(str(inc.id))}`;
}

export function parseGoogle(list, now = Date.now()) {
  const out = [];
  for (const inc of Array.isArray(list) ? list : []) {
    if (!inc || typeof inc !== 'object' || inc.end || !str(inc.id)) continue;
    const prods = Array.isArray(inc.affected_products) ? inc.affected_products : [];
    if (!prods.some((p) => p && (p.id === GEMINI_PRODUCT || p.title === 'Gemini'))) continue;
    const begin = ts(inc.begin);
    if (begin > now + 60_000) continue; // 아직 시작 전
    const mru = (inc.most_recent_update && typeof inc.most_recent_update === 'object') ? inc.most_recent_update : latestUpdate(inc.updates);
    out.push({
      vendor: 'google',
      id: str(inc.id).slice(0, 80),
      title: googleTitle(inc.external_desc),
      level: GOOGLE_LEVEL[inc.status_impact] || 'info',
      state: str(mru?.status),
      stage: STAGE_KO[mru?.status] || '',
      startedAt: begin,
      updatedAt: ts(inc.modified) || ts(mru?.when) || begin,
      url: googleUrl(inc),
      components: prods.map((p) => clean(p?.title, 40)).filter(Boolean).slice(0, 6),
      update: clean(mru?.text),
    });
  }
  return out;
}

export function parseVendor(vendor, data, now = Date.now()) {
  const V = VENDORS[vendor];
  if (!V) return [];
  return V.kind === 'google' ? parseGoogle(data, now) : parseStatuspage(vendor, data);
}

/**
 * 지난 확인과 비교: 새로 알릴 것(alerts)·복구된 것(recovered)·알린 기록(alerted).
 * alerted: id → { rank, title, url } (데스크톱 알림을 보낸 사건만)
 */
export function diffIncidents(prevAlerted, incidents) {
  const prev = prevAlerted && typeof prevAlerted === 'object' ? prevAlerted : {};
  const list = Array.isArray(incidents) ? incidents : [];
  const alerts = [];
  const alerted = {};
  for (const inc of list) {
    const rank = RANK[inc.level] || 0;
    const had = prev[inc.id];
    if (had) alerted[inc.id] = { ...had, title: inc.title, url: inc.url };
    if (!rank) continue;
    if (!had) {
      if (inc.state === 'monitoring') continue; // 처음 봤을 때 이미 복구 확인 중: 카드로만
      alerts.push({ incident: inc, kind: 'new' });
      alerted[inc.id] = { rank, title: inc.title, url: inc.url };
    } else if (rank > had.rank) {
      alerts.push({ incident: inc, kind: 'worse' });
      alerted[inc.id].rank = rank;
    }
  }
  const ids = new Set(list.map((i) => i.id));
  const stillBad = list.some((i) => RANK[i.level]);
  const recovered = [];
  for (const [id, a] of Object.entries(prev)) {
    if (ids.has(id)) continue;
    if (id === 'components' && stillBad) continue; // 사건 글로 바뀐 것: 아직 장애 중
    recovered.push({ id, title: a.title, url: a.url });
  }
  return { alerts, recovered, alerted };
}

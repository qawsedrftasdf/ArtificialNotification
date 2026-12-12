/* 에피소드: 답변 하나(또는 메시지 묶음 하나)가 시작해서 끝날 때까지 (순수 함수, 크롬 API 없음)
 *
 * 신호원(source)이 하나라도 켜져 있으면 진행 중. 모두 꺼지면 settle 동안 기다렸다가 끝으로 본다.
 * 그 사이 다시 켜지면 진행 중으로 돌아갈 뿐, 받은 신호를 버리지 않는다.
 *   net  : 답변 스트림 요청 (webRequest)
 *   hook : 페이지 안에서 본 스트림 요청 (page-hook.js, Gemini)
 *   dom  : 화면의 중지 버튼·생성 중 표시·입력 중 표시 (content.js)
 *   duet : Claude Duet 세션 활동 (page-hook.js)
 * 펄스(pulse)는 "아직 진행 중"이라는 활동: Gemini 재조회는 진행 중인 에피소드만 늘리고,
 * 새 메시지(Dots)는 에피소드를 새로 시작한다.
 */

export const TIMINGS = Object.freeze({
  settle: Object.freeze({ chatgpt: 2500, gemini: 5000, claude: 2000, claudecode: 2000, dots: 8000, duet: 4000 }), // dots: 중간 안내 뒤 곧 이어지는 결과를 한 번에 묶음
  settleDefault: 2500,
  settleAgent: 8000,          // ChatGPT Work 처럼 단계를 나눠 일하는 에이전트
  pulseWindow: 12_000,        // 펄스 하나가 끝을 미루는 시간 (Gemini 재조회 간격 ~10초)
  pulseCap: 10 * 60_000,      // 마지막 신호원이 꺼진 뒤 펄스로 미룰 수 있는 최대 시간
  streamMax: 20 * 60_000,     // 이보다 오래 열린 스트림 기록은 멈춘 것으로 보고 버림
  supersede: 90_000,          // 새 스트림이 끝났을 때, 그보다 먼저 시작해 이만큼 넘게 열린 스트림은 버림
  domStale: Object.freeze({ default: 10 * 60_000, claudecode: 30 * 60_000, agent: 30 * 60_000 }),
  duetStale: 6 * 60 * 60_000, // Duet "작업 중"만 남고 소식이 없을 때 버리기까지 (연결이 살아 있으면 끝은 서버가 알려 줌)
  duetReconnect: 15_000,      // Duet 활동 스트림이 닫힌 뒤 다시 연결되길 기다리는 시간 (못 오면 그 에피소드는 버림)
});

const OBJ = new Set(['settle', 'domStale']);
export function withTimings(over) {
  if (!over || typeof over !== 'object') return TIMINGS;
  const out = { ...TIMINGS };
  for (const [k, v] of Object.entries(over)) {
    if (OBJ.has(k)) out[k] = { ...TIMINGS[k], ...(v || {}) };
    else if (k in TIMINGS && typeof v === 'number') out[k] = v;
  }
  return out;
}

const STREAM = new Set(['net', 'hook']);
const count = (ep) => Object.keys(ep.src).length;

function settleFor(ep, t) {
  const base = t.settle[ep.site] ?? t.settleDefault;
  return ep.agent ? Math.max(base, t.settleAgent) : base;
}

function domStaleFor(ep, s, t) {
  if (s.agent || ep.agent) return t.domStale.agent;
  return t.domStale[ep.site] ?? t.domStale.default;
}

function open(site, now) {
  return { site, startedAt: now, src: {}, settleAt: 0, lastOffAt: 0, info: null, agent: false, error: '', newMsgs: 0, last: '' };
}

function startSettle(ep, now, t) {
  ep.lastOffAt = now;
  // holdUntil: 페이지를 새로 불러오는 중처럼 잠깐 더 기다려야 할 때 (detect.onNavigate)
  ep.settleAt = Math.max(now + settleFor(ep, t), ep.holdUntil || 0);
}

/** 끝을 최소 until 까지 미룬다 (진행 중이면 다음 settle 에 반영) */
export function hold(ep, until, now, t = TIMINGS) {
  if (!ep) return ep;
  ep.holdUntil = Math.max(ep.holdUntil || 0, until);
  if (!count(ep)) startSettle(ep, now, t);
  return ep;
}

/**
 * 신호 하나를 반영한다. 반환값: 에피소드 (없으면 null). ep 는 그대로 고쳐서 돌려준다.
 * lastDoneAt: 이 에피소드 자리에서 마지막으로 finalize 한 시각 (늦게 온 끝 신호의 중복 방지)
 */
export function apply(ep, ev, now, t = TIMINGS, lastDoneAt = 0) {
  if (!ev) return ep;
  if (ev.type === 'on') {
    const e = ep || open(ev.site, now);
    const prev = e.src[ev.id];
    e.src[ev.id] = prev ? { ...prev, beat: now } : { kind: ev.kind, since: now, beat: now };
    e.settleAt = 0;
    delete e.expireAt;
    return e;
  }
  if (ev.type === 'off') {
    let e = ep;
    const had = e ? e.src[ev.id] : undefined;
    if (!had) {
      // 시작을 못 본 끝 신호: 스트림·Duet 은 무시, 화면 신호는 마지막 finalize 뒤에 시작된 것만 받아 준다
      if (STREAM.has(ev.kind) || ev.kind === 'duet') return e || null;
      if (!e) {
        if (!(Number(ev.since) > lastDoneAt)) return null;
        e = open(ev.site, now);
      }
    } else {
      delete e.src[ev.id];
      if (STREAM.has(had.kind)) {
        e.error = ev.error || '';
        // 이 스트림보다 먼저 시작해 오래 열린 채인 스트림은 끝 신호를 놓친 것 → 정리
        for (const [id, s] of Object.entries(e.src)) {
          if (STREAM.has(s.kind) && s.since < had.since && now - s.since > t.supersede) {
            delete e.src[id];
            (e.dropped ||= []).push(id);
          }
        }
      }
    }
    if (ev.info) e.info = { ...(e.info || {}), ...ev.info };
    if (ev.agent) e.agent = true;
    e.last = ev.kind || e.last;
    delete e.expireAt;
    if (!count(e)) startSettle(e, now, t);
    return e;
  }
  if (ev.type === 'beat') {
    const s = ep?.src[ev.id];
    if (s) {
      s.beat = Math.max(s.beat, Number(ev.at) || 0);
      if (ev.agent) s.agent = true;
    }
    return ep || null;
  }
  if (ev.type === 'pulse') {
    if (!ep) {
      if (!ev.newMsg) return null;
      const e = open(ev.site, now);
      e.newMsgs = 1;
      e.info = ev.info || null;
      e.last = 'msg';
      startSettle(e, now, t);
      return e;
    }
    if (ev.newMsg) {
      ep.newMsgs += 1;
      ep.last = 'msg';
    }
    if (ev.info) ep.info = { ...(ep.info || {}), ...ev.info };
    if (!count(ep) && ep.settleAt) {
      const win = ev.newMsg ? settleFor(ep, t) : t.pulseWindow;
      const cap = (ep.lastOffAt || now) + t.pulseCap;
      ep.settleAt = Math.max(ep.settleAt, Math.min(now + win, cap));
    }
    return ep;
  }
  return ep;
}

/** 멈춘 신호원 정리. dropped: 버린 신호원 id 목록 */
export function sweep(ep, now, t = TIMINGS) {
  const dropped = [];
  if (!ep) return { ep, dropped };
  const streamOpen = Object.values(ep.src).some((s) => STREAM.has(s.kind) && now - s.since <= t.streamMax);
  let onlyDuet = true;
  for (const [id, s] of Object.entries(ep.src)) {
    let stale = false;
    if (STREAM.has(s.kind)) stale = now - s.since > t.streamMax;
    else if (s.kind === 'dom') stale = !streamOpen && now - s.beat > domStaleFor(ep, s, t);
    else if (s.kind === 'duet') stale = now - s.beat > t.duetStale;
    if (stale) {
      delete ep.src[id];
      dropped.push(id);
      if (s.kind !== 'duet') onlyDuet = false;
    }
  }
  if (dropped.length && !count(ep) && !ep.settleAt) {
    // Duet 은 "작업 중"만 남긴 채 소식이 끊긴 것: 끝났는지 알 수 없으니 완료로 알리지 않고 버린다
    if (onlyDuet) expireAt(ep, now);
    else startSettle(ep, now, t);
  }
  return { ep, dropped };
}

export const isDue = (ep, now) => Boolean(ep && !count(ep) && ep.settleAt && now >= ep.settleAt);

/** 신호가 끊겨 끝을 알 수 없게 된 에피소드: at 까지 새 신호가 없으면 알리지 않고 버린다 */
export function expireAt(ep, at) {
  if (ep) ep.expireAt = at;
  return ep;
}
export const isExpired = (ep, now) => Boolean(ep && ep.expireAt && now >= ep.expireAt);

function baseNext(ep, t) {
  if (!count(ep)) return ep.settleAt || 0;
  let next = Infinity;
  for (const s of Object.values(ep.src)) {
    if (STREAM.has(s.kind)) next = Math.min(next, s.since + t.streamMax + 1);
    else if (s.kind === 'dom') next = Math.min(next, s.beat + domStaleFor(ep, s, t) + 1);
    else if (s.kind === 'duet') next = Math.min(next, s.beat + t.duetStale + 1);
  }
  return Number.isFinite(next) ? next : 0;
}

/** 다음에 다시 볼 시각 (0 = 볼 필요 없음) */
export function nextCheck(ep, t = TIMINGS) {
  if (!ep) return 0;
  const base = baseNext(ep, t);
  if (!ep.expireAt) return base;
  return base ? Math.min(base, ep.expireAt) : ep.expireAt;
}

export const isActive = (ep) => Boolean(ep && count(ep) > 0);

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIMINGS, withTimings, apply, sweep, isDue, nextCheck, hold, expireAt, isExpired } from '../../ai-done-notifier/bg/episode.js';

const t = TIMINGS;
const on = (id, kind = 'net', site = 'chatgpt') => ({ type: 'on', id, kind, site });
const off = (id, kind = 'net', site = 'chatgpt', extra = {}) => ({ type: 'off', id, kind, site, ...extra });

test('on → off: due only after settle', () => {
  let ep = apply(null, on('net:1'), 1000, t);
  ep = apply(ep, off('net:1'), 5000, t);
  assert.equal(isDue(ep, 5000 + t.settle.chatgpt - 1), false);
  assert.equal(isDue(ep, 5000 + t.settle.chatgpt), true);
  assert.equal(ep.startedAt, 1000);
});

test('agent episodes wait longer', () => {
  let ep = apply(null, on('dom:0', 'dom'), 0, t);
  ep = apply(ep, off('dom:0', 'dom', 'chatgpt', { agent: true }), 100, t);
  assert.equal(isDue(ep, 100 + t.settle.chatgpt), false);
  assert.equal(isDue(ep, 100 + t.settleAgent), true);
});

test('reopen during settle then finish', () => {
  let ep = apply(null, on('net:1'), 0, t);
  ep = apply(ep, off('net:1'), 1000, t);
  ep = apply(ep, on('net:2'), 2000, t);
  assert.equal(isDue(ep, 1000 + t.settle.chatgpt + 10), false, 'reopened episode must not fire');
  ep = apply(ep, off('net:2'), 9000, t);
  assert.equal(isDue(ep, 9000 + t.settle.chatgpt), true);
});

test('short dom flicker before the stream ends is not lost', () => {
  let ep = apply(null, on('net:1'), 0, t);
  ep = apply(ep, on('dom:0', 'dom'), 100, t);
  ep = apply(ep, off('dom:0', 'dom'), 300, t);
  ep = apply(ep, off('net:1'), 4000, t);
  assert.equal(isDue(ep, 4000 + t.settle.chatgpt), true);
});

test('site specific settle', () => {
  let ep = apply(null, on('net:1', 'net', 'gemini'), 0, t);
  ep = apply(ep, off('net:1', 'net', 'gemini'), 10, t);
  assert.equal(ep.settleAt, 10 + t.settle.gemini);
});

test('error flag follows the last stream outcome', () => {
  let ep = apply(null, on('net:1'), 0, t);
  ep = apply(ep, off('net:1', 'net', 'chatgpt', { error: 'net::ERR_CONNECTION_RESET' }), 10, t);
  assert.equal(ep.error, 'net::ERR_CONNECTION_RESET');
  ep = apply(ep, on('net:2'), 20, t);
  ep = apply(ep, off('net:2'), 30, t);
  assert.equal(ep.error, '');
});

test('gemini pulse does not start an episode', () => {
  assert.equal(apply(null, { type: 'pulse', site: 'gemini' }, 0, t), null);
});

test('pulse extends settling up to the cap', () => {
  let ep = apply(null, on('net:1', 'net', 'gemini'), 0, t);
  ep = apply(ep, off('net:1', 'net', 'gemini'), 1000, t);
  ep = apply(ep, { type: 'pulse', site: 'gemini' }, 3000, t);
  assert.equal(ep.settleAt, 3000 + t.pulseWindow);
  ep = apply(ep, { type: 'pulse', site: 'gemini' }, 1000 + t.pulseCap - 10, t);
  assert.equal(ep.settleAt, 1000 + t.pulseCap, 'never beyond lastOffAt + pulseCap');
});

test('new message pulse starts an episode and counts', () => {
  let ep = apply(null, { type: 'pulse', site: 'dots', newMsg: true, info: { preview: 'hi' } }, 0, t);
  assert.equal(ep.newMsgs, 1);
  assert.equal(ep.settleAt, t.settle.dots);
  ep = apply(ep, { type: 'pulse', site: 'dots', newMsg: true }, 3000, t);
  assert.equal(ep.newMsgs, 2);
  assert.equal(ep.settleAt, 3000 + t.settle.dots);
  assert.equal(ep.info.preview, 'hi');
});

test('typing then message then typing off', () => {
  let ep = apply(null, on('dom:0', 'dom', 'dots'), 0, t);
  ep = apply(ep, { type: 'pulse', site: 'dots', newMsg: true }, 500, t);
  assert.equal(isDue(ep, 100000), false, 'still typing');
  ep = apply(ep, off('dom:0', 'dom', 'dots'), 1000, t);
  assert.equal(ep.newMsgs, 1);
  assert.equal(isDue(ep, 1000 + t.settle.dots), true);
});

test('sweep drops streams older than streamMax', () => {
  const ep = apply(null, on('net:1'), 0, t);
  const r = sweep(ep, t.streamMax + 1, t);
  assert.deepEqual(r.dropped, ['net:1']);
  assert.equal(isDue(r.ep, t.streamMax + 1 + t.settle.chatgpt), true);
});

test('sweep drops a dom source without progress only when no stream is open', () => {
  let ep = apply(null, on('dom:0', 'dom'), 0, t);
  ep = apply(ep, on('net:1'), 0, t);
  assert.deepEqual(sweep(ep, t.domStale.default + 5, t).dropped, [], 'stream open: keep dom');
  ep = apply(ep, off('net:1'), t.domStale.default + 6, t);
  const r = sweep(ep, t.domStale.default + 7, t);
  assert.deepEqual(r.dropped, ['dom:0']);
});

test('dom heartbeat with progress keeps the source', () => {
  let ep = apply(null, on('dom:0', 'dom'), 0, t);
  ep = apply(ep, { type: 'beat', id: 'dom:0', at: t.domStale.default - 10 }, t.domStale.default - 5, t);
  assert.deepEqual(sweep(ep, t.domStale.default + 10, t).dropped, []);
});

test('claude code dom sources get a longer stale time', () => {
  const ep = apply(null, on('dom:0', 'dom', 'claudecode'), 0, t);
  assert.deepEqual(sweep(ep, t.domStale.default + 10, t).dropped, []);
  assert.deepEqual(sweep(ep, t.domStale.claudecode + 10, t).dropped, ['dom:0']);
});

test('a newer finished stream supersedes an old stuck one', () => {
  let ep = apply(null, on('net:old'), 0, t);
  ep = apply(ep, on('net:new'), t.supersede + 1000, t);
  ep = apply(ep, off('net:new'), t.supersede + 2000, t);
  assert.deepEqual(ep.dropped, ['net:old']);
  assert.equal(isDue(ep, t.supersede + 2000 + t.settle.chatgpt), true);
});

test('a young parallel stream is not superseded', () => {
  let ep = apply(null, on('net:a'), 0, t);
  ep = apply(ep, on('net:b'), 1000, t);
  ep = apply(ep, off('net:b'), 5000, t);
  assert.equal(ep.src['net:a'] !== undefined, true);
  assert.equal(isDue(ep, 999999), false);
});

test('orphan dom end is accepted only if it started after the last finalize', () => {
  assert.equal(apply(null, off('dom:0', 'dom', 'chatgpt', { since: 50 }), 100, t, 60), null);
  const ep = apply(null, off('dom:0', 'dom', 'chatgpt', { since: 70 }), 100, t, 60);
  assert.equal(isDue(ep, 100 + t.settle.chatgpt), true);
  assert.equal(apply(null, off('duet', 'duet', 'duet'), 100, t, 0), null, 'duet snapshot off without on');
  assert.equal(apply(null, off('net:9'), 100, t, 0), null, 'unknown stream end');
});

test('nextCheck points at settle or the earliest stale time', () => {
  let ep = apply(null, on('net:1'), 0, t);
  assert.equal(nextCheck(ep, t), t.streamMax + 1);
  ep = apply(ep, off('net:1'), 10, t);
  assert.equal(nextCheck(ep, t), 10 + t.settle.chatgpt);
  assert.equal(nextCheck(null, t), 0);
});

test('withTimings merges overrides', () => {
  const x = withTimings({ settle: { chatgpt: 100 }, domStale: { default: 50 }, supersede: 5 });
  assert.equal(x.settle.chatgpt, 100);
  assert.equal(x.settle.gemini, TIMINGS.settle.gemini);
  assert.equal(x.domStale.default, 50);
  assert.equal(x.domStale.claudecode, TIMINGS.domStale.claudecode);
  assert.equal(x.supersede, 5);
  assert.equal(withTimings(null), TIMINGS);
});

test('hold keeps a reloading page open even if the stream ends right after', () => {
  let ep = apply(null, on('net:1'), 0, t);
  ep = apply(ep, on('dom:0', 'dom'), 0, t);
  delete ep.src['dom:0'];
  ep = hold(ep, 100 + 8000, 100, t);
  assert.equal(ep.settleAt, 0, 'stream still open');
  ep = apply(ep, off('net:1', 'net', 'chatgpt', { error: '' }), 200, t);
  assert.equal(ep.settleAt, 8100);
  ep = apply(ep, on('dom:0', 'dom'), 3000, t);
  assert.equal(isDue(ep, 9000), false, 'new page reported generating again');
});

test('an episode whose signal channel closed expires unless the channel comes back', () => {
  let ep = apply(null, on('duet', 'duet', 'duet'), 0, t);
  ep = expireAt(ep, 15000);
  assert.equal(nextCheck(ep, t), 15000);
  assert.equal(isExpired(ep, 15000), true);
  ep = apply(ep, on('duet', 'duet', 'duet'), 2000, t);
  assert.equal(isExpired(ep, 15000), false, 'fresh snapshot keeps it');
  assert.equal(ep.src.duet.since, 0, 'repeated on keeps the original start');
  ep = expireAt(ep, 20000);
  ep = apply(ep, off('duet', 'duet', 'duet'), 3000, t);
  assert.equal(isExpired(ep, 20000), false);
  assert.equal(isDue(ep, 3000 + t.settle.duet), true);
});

test('duet: "작업 중" 신호만 남은 채 소식이 끊기면 완료로 알리지 않고 버린다 (거짓 "작업 완료" 방지)', () => {
  const tt = withTimings({ duetStale: 1000 });
  const ep = apply(null, on('duet', 'duet', 'duet'), 0, tt);
  assert.equal(nextCheck(ep, tt), 1001);
  const { dropped } = sweep(ep, 1001, tt);
  assert.deepEqual(dropped, ['duet']);
  assert.equal(ep.settleAt, 0, '완료 대기로 넘어가지 않음');
  assert.equal(isExpired(ep, 1001), true, '끝을 알 수 없음 → 버림');
  assert.equal(isDue(ep, 100_000), false);
});

test('duet: 긴 작업(몇 시간)을 멈춘 것으로 보지 않는다', () => {
  assert.ok(TIMINGS.duetStale >= 6 * 60 * 60_000);
});

test('화면 신호가 멈춰 정리되면 지금처럼 완료 대기로 넘어간다 (duet 만 예외)', () => {
  const tt = withTimings({ domStale: { default: 1000 } });
  const ep = apply(null, on('dom:0', 'dom'), 0, tt);
  sweep(ep, 1001, tt);
  assert.ok(ep.settleAt > 0);
  assert.equal(isExpired(ep, 1001), false);
});

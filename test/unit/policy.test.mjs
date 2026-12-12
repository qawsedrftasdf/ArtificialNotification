import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  turnReliable, shouldFollowupQuiet, isCcRepeat, headingFor, bodyFor, flashText, CC_REPEAT_MS, netError,
} from '../../ai-done-notifier/bg/policy.js';

test('turnReliable rejects missing and send-time fallback keys', () => {
  assert.equal(turnReliable(''), false);
  assert.equal(turnReliable(undefined), false);
  assert.equal(turnReliable('s:0'), false);
  assert.equal(turnReliable('s:1765400000000'), false);
  assert.equal(turnReliable('h:123|0'), true);
  assert.equal(turnReliable('t3:991'), true);
  assert.equal(turnReliable('5d2c-uuid'), true);
});

test('followup is quiet only for the same reliable turn not yet seen', () => {
  const st = { notifiedTurn: 't1:5', notifiedAt: 100, seenAt: 50 };
  assert.equal(shouldFollowupQuiet(st, 't1:5', false), true);
  assert.equal(shouldFollowupQuiet(st, 't2:9', false), false);
  assert.equal(shouldFollowupQuiet(st, 't1:5', true), false, 'needs input always alerts');
  assert.equal(shouldFollowupQuiet({ ...st, seenAt: 200 }, 't1:5', false), false, 'seen since');
  assert.equal(shouldFollowupQuiet({ notifiedTurn: 's:0', notifiedAt: 100 }, 's:0', false), false);
});

test('claude code repeat needs a reliable same turn (or a keyed sidebar session)', () => {
  const now = 1_000_000;
  const rec = { at: now - 60_000, turn: 'h:1|0' };
  assert.equal(isCcRepeat(rec, now, 'h:1|0', false), true);
  assert.equal(isCcRepeat(rec, now, 'h:2|0', false), false);
  assert.equal(isCcRepeat({ at: now - 60_000, turn: 's:0' }, now, 's:0', false), false, 'unknown turn never suppresses');
  assert.equal(isCcRepeat(rec, now, '', true), true, 'sidebar duplicate');
  assert.equal(isCcRepeat({ at: now - CC_REPEAT_MS, turn: 'h:1|0' }, now, 'h:1|0', false), false, 'expired');
  assert.equal(isCcRepeat(null, now, 'h:1|0', true), false);
});

test('headings', () => {
  assert.equal(headingFor('chatgpt'), '✅ ChatGPT 답변 완료');
  assert.equal(headingFor('gemini', { needsInput: true }), '✋ Gemini 확인 필요');
  assert.equal(headingFor('claude', { error: 'net::ERR_FAILED' }), '⚠️ Claude 답변 오류');
  assert.equal(headingFor('dots'), '💬 GPT Dots 새 메시지');
  assert.equal(headingFor('duet'), '✅ Claude Duet 작업 완료');
  assert.equal(headingFor('claudecode'), '✅ Claude Code 작업 완료');
  assert.equal(headingFor('claudecode', { session: 'x' }), '✅ Claude Code 세션 완료');
  assert.equal(headingFor('codex', { failed: true }), '⚠️ Codex 작업 실패');
  assert.equal(headingFor('test'), '✅ 알림 테스트');
});

test('bodies and title flash text', () => {
  assert.match(bodyFor('chatgpt'), /답변이 준비됐어요/);
  assert.match(bodyFor('chatgpt', { error: 'x' }), /오류/);
  assert.match(bodyFor('dots'), /새 메시지/);
  assert.match(bodyFor('duet'), /Claude가 일을 마쳤어요/);
  assert.equal(flashText('chatgpt'), 'ChatGPT 답변 완료');
  assert.equal(flashText('claudecode'), 'Claude Code 작업 완료');
  assert.equal(flashText('dots'), 'GPT Dots 새 메시지');
  assert.equal(flashText('gemini', { needsInput: true }), 'Gemini 확인 필요');
});

test('netError: 중지·페이지가 닫은 스트림은 오류가 아니고, HTTP 오류·연결 끊김은 오류', () => {
  // 응답 본문이 흐르는 중에 fetch 를 abort 하면 Chrome 은 ERR_FAILED 를, 응답 전이면 ERR_ABORTED 를 준다.
  assert.equal(netError({ error: 'net::ERR_ABORTED' }), '');
  assert.equal(netError({ error: 'net::ERR_FAILED' }), '');
  assert.equal(netError({ statusCode: 200 }), '');
  assert.equal(netError({ statusCode: 429 }), 'HTTP 429');
  assert.equal(netError({ statusCode: 503 }), 'HTTP 503');
  assert.equal(netError({ error: 'net::ERR_CONNECTION_RESET' }), 'net::ERR_CONNECTION_RESET');
  assert.equal(netError({ error: 'net::ERR_INTERNET_DISCONNECTED' }), 'net::ERR_INTERNET_DISCONNECTED');
  assert.equal(netError({ error: 'net::ERR_HTTP2_PROTOCOL_ERROR' }), 'net::ERR_HTTP2_PROTOCOL_ERROR');
});

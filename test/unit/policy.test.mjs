import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  turnReliable, shouldFollowupQuiet, isCcRepeat, headingFor, bodyFor, flashText, CC_REPEAT_MS, netError, isDotsInterim,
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

// 닷의 마지막 메시지가 "중간 안내"인지 (preview: 앞부분, dotTail: 끝부분, dotLen: 전체 길이)
const dotMsg = (text) => ({ preview: text.slice(0, 140), dotTail: text.slice(-160), dotLen: text.length });

test('isDotsInterim: 생각 중 표시·진행 안내·짧은 약속은 중간 메시지', () => {
  for (const t of [
    '', '…', '생각 중…', '생각하고 있어요', 'Thinking...', 'Working on it',
    '가격, 이동 거리, 수용 인원을 비교해 볼게요.',
    '확인해 보고 알려드릴게요.',
    '지금 바로 찾아볼게요!',
    '자료를 모아서 정리할게요 🙂',
    '결제 폼이 멈추는 원인을 찾는 중이에요.',
    '관련 보고는 아직 확인 중입니다.',
    '잠시만 기다려 주세요.',
    "I'll compare capacity, travel, and price.",
    'Let me check that for you.',
    "I'm looking into it now.",
    'Got it. I will pull the numbers together.',
    '일정을 확인할게요.',
    '자료 조사해 보겠습니다.',
    '금방 찾아올게요.',
    '결과는 정리해서 보내 드릴게요.',
    'Let me take a look.',
    "I'll get back to you shortly.",
    'On it!',
    'Give me a moment.',
    '말씀하신 파일 잘 받았어요. 바로 확인해 볼게요.', // "잘 받았다"는 끝낸 일이 아님
    '작업 완료 후 알려드릴게요.', // "완료 후"는 앞으로의 일
  ]) assert.equal(isDotsInterim(dotMsg(t)), true, t);
});

test('isDotsInterim: 결과·질문·확인 답은 최종 메시지', () => {
  for (const t of [
    '세 곳을 비교했어요. A 장소가 가장 저렴하고 이동도 편해요.',
    '오늘 일정 정리해 뒀어요!',
    '알겠습니다.',
    '어느 장소로 할까요?',
    '수정본을 PR 로 올렸어요. 검토해 주세요.',
    'Fixed and tested on mobile and desktop. Ready for review.',
    "Here's the comparison you asked for.",
    'I booked the flights and the hotel.',
    '생각해 봤는데, A 안이 더 나아요.',
    // 받아들이는 답·마무리 인사는 "~할게요"·"Let me"로 끝나도 최종
    '네, 앞으로 그렇게 할게요.',
    '좋아요, 그렇게 하겠습니다.',
    '알겠어요. 다음부터는 짧게 답할게요.',
    '기억해 둘게요.',
    '언제든 도와드릴게요.',
    'Let me know if you need anything else.',
    'Done! Let me know if you want changes.',
    "I'll keep that in mind.",
    "Sure, I'll do that from now on.",
    // 끝낸 일을 먼저 말하고 다음 약속을 덧붙인 답은 최종
    '예약 완료했어요. 내일 다시 알려드릴게요.',
    "I booked it. I'll send the confirmation shortly.",
    '예약 완료했어요 내일 다시 알려드릴게요', // 마침표가 없어도
    '확인해 봤어요. 결과는 내일 정리해 드릴게요.',
    'A는 완료, B는 진행 중이에요.', // 상황 보고
    '네, 알겠습니다. 다음부터 반영할게요.',
    'Here are three options. Let me know which one you like.',
    'Sounds good! I\'ll remember that.',
  ]) assert.equal(isDotsInterim(dotMsg(t)), false, t);
  // 긴 답은 끝이 "~드릴게요"여도 결과가 담긴 것으로 본다
  const long = `${'세 곳의 가격과 이동 시간을 표로 정리했어요. '.repeat(6)}필요하면 예약까지 도와드릴게요.`;
  assert.ok(long.length > 120);
  assert.equal(isDotsInterim(dotMsg(long)), false);
  // 정보가 없으면(예전 버전 페이지 등) 막지 않는다
  assert.equal(isDotsInterim({ preview: '결과가 나왔어요' }), false);
  assert.equal(isDotsInterim({}), false);
});


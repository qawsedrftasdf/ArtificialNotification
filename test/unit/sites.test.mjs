import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteOfPage, siteOfStream, isGeminiPulse, brandOf, sessionIdOf } from '../../ai-done-notifier/shared/sites.js';

test('pages', () => {
  assert.equal(siteOfPage('https://chatgpt.com/c/123'), 'chatgpt');
  assert.equal(siteOfPage('https://chatgpt.com/dots/home'), 'dots');
  assert.equal(siteOfPage('https://chatgpt.com/dots'), 'dots');
  assert.equal(siteOfPage('https://chatgpt.com/dotsy'), 'chatgpt');
  assert.equal(siteOfPage('https://chatgpt.com/codex/tasks/task_e_1'), 'codex');
  assert.equal(siteOfPage('https://gemini.google.com/app/abc'), 'gemini');
  assert.equal(siteOfPage('https://claude.ai/chat/1'), 'claude');
  assert.equal(siteOfPage('https://claude.ai/duet/messages'), 'duet');
  assert.equal(siteOfPage('https://claude.ai/duet/chan_01'), 'duet');
  assert.equal(siteOfPage('https://claude.ai/code/session_01'), 'claudecode');
  assert.equal(siteOfPage('https://a.claude.ai/x'), 'claudecode');
  assert.equal(siteOfPage('https://example.com/'), null);
  assert.equal(siteOfPage('not a url'), null);
});

test('streams', () => {
  assert.equal(siteOfStream('https://chatgpt.com/backend-api/f/conversation'), 'chatgpt');
  assert.equal(siteOfStream('https://chatgpt.com/backend-api/conversation'), 'chatgpt');
  assert.equal(siteOfStream('https://chatgpt.com/backend-api/f/conversation/resume'), 'chatgpt');
  assert.equal(siteOfStream('https://chatgpt.com/backend-anon/f/conversation'), 'chatgpt');
  assert.equal(siteOfStream('https://chatgpt.com/backend-api/conversation/gen_title/1'), null);
  assert.equal(siteOfStream('https://gemini.google.com/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate?bl=x'), 'gemini');
  assert.equal(siteOfStream('https://claude.ai/api/organizations/o/chat_conversations/c/completion'), 'claude');
  assert.equal(siteOfStream('https://claude.ai/api/organizations/o/chat_conversations/c/retry_completion'), 'claude');
  assert.equal(siteOfStream('https://claude.ai/api/organizations/o/chat_conversations/c'), null);
});

test('gemini pulses', () => {
  assert.equal(isGeminiPulse('https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=hNvQHb&bl=x'), true);
  assert.equal(isGeminiPulse('https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=MaZiqc,hNvQHb'), true);
  assert.equal(isGeminiPulse('https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=MaZiqc'), false);
});

test('brands and session ids', () => {
  assert.equal(brandOf('dots'), 'chatgpt');
  assert.equal(brandOf('codex'), 'chatgpt');
  assert.equal(brandOf('duet'), 'claude');
  assert.equal(brandOf('claudecode'), 'claude');
  assert.equal(brandOf('gemini'), 'gemini');
  assert.equal(sessionIdOf('https://claude.ai/code/session_01AbC?x'), 'session_01AbC');
  assert.equal(sessionIdOf(''), '');
});

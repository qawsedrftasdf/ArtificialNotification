/* 업데이트 e2e: v2 → v3 설정 옮기기 (폴더를 덮어쓰고 크롬을 다시 켜는 경우 포함) */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, launch, waitFor, sleep } from './harness.mjs';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });

const claudeSetting = (h) => h.eval(() => chrome.storage.sync.get('site_claude').then((r) => r.site_claude));

test('v2 에서 꺼 둔 Claude 채팅은 크롬을 다시 켜면 한 번 켜지고, 그 뒤 사용자가 끄면 그대로 둔다', async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aidn-profile-'));
  try {
    let h = await launch(srv, { profile });
    // v2 사용자 흉내: Claude 채팅이 꺼진 채(v2 기본값) 저장돼 있고, 설정을 옮긴 기록은 없다
    await h.eval(async () => {
      await chrome.storage.sync.set({ site_claude: false, volume: 0.4 });
      await chrome.storage.local.remove('migratedTo');
    });
    await h.close();

    h = await launch(srv, { profile }); // 이벤트 없이 서비스 워커만 켜져도 옮겨야 함
    await waitFor(async () => (await claudeSetting(h)) === true, { message: 'Claude 채팅 켜짐' });
    assert.equal((await h.eval(() => chrome.storage.local.get('migratedTo'))).migratedTo, '3.0.0');
    assert.equal((await h.eval(() => chrome.storage.sync.get('volume'))).volume, 0.4, '다른 설정은 그대로');
    await h.eval(() => chrome.storage.sync.set({ site_claude: false })); // 사용자가 다시 끔
    await h.close();

    h = await launch(srv, { profile });
    await sleep(1500);
    assert.equal(await claudeSetting(h), false, '설정 옮기기는 한 번만');
    await h.close();
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

test('새로 설치하면 설정을 저장하지 않고 기본값(Claude 채팅 켬)을 쓴다', async () => {
  const h = await launch(srv);
  try {
    await waitFor(async () => (await h.eval(() => chrome.storage.local.get('migratedTo'))).migratedTo === '3.0.0', { message: '기록 남김' });
    assert.equal(await claudeSetting(h), undefined);
  } finally {
    await h.close();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { settingsWithDefaults, PRESETS, videoPlatform, cropGeometry, makeFilename, formatBytes } from '../english-clips/core.js';

function captureHarness({ url = 'https://www.bilibili.com/video/test', closed = false } = {}) {
  let listener;
  let lastResult;
  let saved = 0;
  let scripts = 0;
  const reads = [];
  const tab = { id: 7, windowId: 3, url };
  const chrome = {
    commands: { onCommand: { addListener(callback) { listener = callback; } } },
    runtime: { onMessage: { addListener() {} } },
    storage: { local: {
      async get() { return { settings: { destination: 'native' } }; },
      async set(value) { lastResult = value.lastResult; },
    } },
    scripting: { async executeScript() { scripts++; } },
    tabs: {
      async get(id) { reads.push(id); if (closed) throw new Error('标签页已关闭'); return tab; },
      async query() { return [tab]; },
      async captureVisibleTab(windowId) { assert.equal(windowId, 3); return 'data:image/png;base64,test'; },
      async sendMessage(_id, message) {
        if (message.type === 'prepare') return { ok: true, data: {
          rect: { x: 0, y: 0, width: 1280, height: 720 }, viewport: { width: 1280, height: 720 },
          title: '测试视频', time: 12, token: 'capture-token',
        } };
        return { ok: true };
      },
    },
    action: { setBadgeBackgroundColor: async () => {}, setBadgeText: async () => {} },
  };
  const code = readFileSync(new URL('../english-clips/background.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace('export async function capture', 'async function capture');
  vm.runInNewContext(code, {
    chrome, settingsWithDefaults, PRESETS, videoPlatform, cropGeometry, formatBytes,
    makeFilename: (title, time) => makeFilename(title, time, new Date('2026-10-20T12:00:00Z'), 'abcd1234'),
    nativeStatus: async () => ({ configured: true }),
    saveNativeImage: async blob => { saved++; return { bytes: blob.size, directory: '/tmp/截图' }; },
    fetch: async () => ({ blob: async () => new Blob(['png']) }),
    createImageBitmap: async () => ({ width: 1280, height: 720, close() {} }),
    OffscreenCanvas: class {
      getContext() { return { drawImage() {} }; }
      async convertToBlob() { return new Blob(['jpeg'], { type: 'image/jpeg' }); }
    },
  });
  return {
    reads,
    get saved() { return saved; },
    get scripts() { return scripts; },
    get lastResult() { return lastResult; },
    async command(eventTab) { listener('capture', eventTab); await new Promise(resolve => setImmediate(resolve)); },
  };
}

test('the shortcut saves from all five platforms even when the command omits the URL', async () => {
  for (const url of ['https://www.bilibili.com/video/test', 'https://www.iqiyi.com/v_test.html',
    'https://v.youku.com/v_show/id_test.html', 'https://v.qq.com/x/page/test.html',
    'https://www.youtube.com/watch?v=test']) {
    const harness = captureHarness({ url });
    await harness.command({ id: 7, windowId: 3 });
    assert.equal(harness.saved, 1);
    assert.equal(harness.lastResult.ok, true);
    assert.deepEqual(harness.reads, [7]);
  }
});

test('shortcut captures still work with an ordinary or omitted event tab', async () => {
  for (const tab of [{ id: 7, windowId: 3, url: 'https://www.bilibili.com/video/test' }, undefined]) {
    const harness = captureHarness();
    await harness.command(tab);
    assert.equal(harness.saved, 1);
    assert.equal(harness.lastResult.ok, true);
  }
});

test('shortcut checks the fresh URL and does not follow a closed tab to another page', async () => {
  const elsewhere = captureHarness({ url: 'https://example.com' });
  await elsewhere.command({ id: 7, windowId: 3, url: 'https://www.bilibili.com/video/test' });
  assert.equal(elsewhere.saved, 0);
  assert.equal(elsewhere.scripts, 0);
  assert.match(elsewhere.lastResult.message, /支持的视频平台/);

  const closed = captureHarness({ closed: true });
  await closed.command({ id: 7, windowId: 3 });
  assert.equal(closed.saved, 0);
  assert.match(closed.lastResult.message, /标签页已关闭/);
});

test('shortcut commands can toggle, enable, and disable subtitle masking', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../english-clips/manifest.json', import.meta.url), 'utf8'));
  for (const command of ['toggle-mask', 'mask-on', 'mask-off']) assert.ok(manifest.commands[command]);

  let listener;
  let messageListener;
  let optionsOpened = 0;
  let active = false;
  const messages = [];
  let pageUrl = 'https://www.bilibili.com/video/test';
  const chrome = {
    commands: { onCommand: { addListener(callback) { listener = callback; } } },
    runtime: {
      id: 'test-extension',
      onMessage: { addListener(callback) { messageListener = callback; } },
      async openOptionsPage() { optionsOpened += 1; },
    },
    scripting: { executeScript: async () => {} },
    tabs: {
      get: async id => ({ id, url: pageUrl }),
      sendMessage: async (_id, message) => {
        messages.push(message);
        if (message.type === 'toggle-mask') active = !active;
        if (message.type === 'set-mask') active = message.active;
        return { ok: true, active };
      },
    },
    action: {
      setBadgeBackgroundColor: async () => {},
      setBadgeText: async () => {},
    },
  };
  const code = readFileSync(new URL('../english-clips/background.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '').replace('export async function capture', 'async function capture');
  vm.runInNewContext(code, { chrome, videoPlatform });
  const tab = { id: 7 };
  const command = async name => { listener(name, tab); await new Promise(resolve => setImmediate(resolve)); };

  await command('mask-on');
  assert.equal(active, true);
  assert.equal(messages.findLast(message => message.type === 'set-mask').active, true);
  await command('mask-off');
  assert.equal(active, false);
  assert.equal(messages.findLast(message => message.type === 'set-mask').active, false);
  await command('toggle-mask');
  assert.equal(active, true);
  await command('toggle-mask');
  assert.equal(active, false);

  for (pageUrl of ['https://www.iqiyi.com/v_a.html', 'https://v.youku.com/v_show/id_a.html',
    'https://v.qq.com/x/page/a.html', 'https://www.youtube.com/watch?v=a']) {
    await command('mask-on');
    assert.equal(active, true, pageUrl);
    await command('mask-off');
    assert.equal(active, false, pageUrl);
  }
  pageUrl = 'https://youtube.com.example.test/watch?v=a';
  await command('mask-on');
  assert.equal(active, false);

  const optionsResult = await new Promise(resolve => {
    assert.equal(messageListener({ type: 'open-options' }, { id: 'test-extension', tab }, resolve), true);
  });
  assert.equal(optionsResult.ok, true);
  assert.equal(optionsOpened, 1);
  assert.equal(messageListener({ type: 'open-options' }, { id: 'other-extension', tab }, () => {}), undefined);
  assert.equal(optionsOpened, 1);
});

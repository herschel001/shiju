import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('organizer previews complete short expressions and excerpts from long subtitles', () => {
  const source = '第一集_00-12-35_20260929-120000_abcd1234.jpg';
  const script = readFileSync(new URL('../english-clips/organize.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').split('async function loadThumbnail')[0];
  const context = { document: { getElementById() {} } };
  vm.runInNewContext(script, context);
  const preview = (phrase, subtitle) => vm.runInNewContext(
    `suggestedName(${JSON.stringify(source)}, ${JSON.stringify(phrase)}, ${JSON.stringify(subtitle)})`, context);

  assert.equal(preview('lift you up', 'I can lift you up today.'), 'lift you up_00-12-35.jpg');
  assert.equal(preview('a while ago', 'A while ago.'), 'a while ago_00-12-35.jpg');
  assert.equal(preview('I can lift you up today', 'I can lift you up today.'), 'I can lift you up today_00-12-35.jpg');
  assert.match(preview('one two three four five six seven', 'One two three four five six seven.'), /1 至 6 个英文词/);
  assert.match(preview('鼓励 lift you up', 'I can lift you up today.'), /英文词/);
  assert.match(preview('different words', 'I can lift you up today.'), /须使用字幕中的连续英文词/);
});

test('organizer presents the selected folder path', () => {
  const html = readFileSync(new URL('../english-clips/organize.html', import.meta.url), 'utf8');
  assert.match(html, /id="folder-path"/);
  assert.match(html, /id="reset-folder"/);
  assert.doesNotMatch(html, /id="group"/);
});

test('organizer chooses a folder without changing the capture folder', async () => {
  const handlers = new Map();
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      textContent: '', disabled: false, hidden: false,
      classList: { toggle() {} },
      addEventListener(type, handler) { handlers.set(`${id}:${type}`, handler); },
    });
    return elements.get(id);
  };
  const actions = [];
  const nativeRequest = async action => {
    actions.push(action);
    if (action === 'organize-folder') return { directory: '/tmp/当前截图', count: 38, custom: false };
    if (action === 'organize-choose-folder') return { directory: '/tmp/另一部剧', count: 5, custom: true };
    if (action === 'organize-use-save-folder') return { directory: '/tmp/当前截图', count: 38, custom: false };
    throw new Error('没有先前任务');
  };
  const code = readFileSync(new URL('../english-clips/organize.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '');
  vm.runInNewContext(code, {
    document: { getElementById: element }, nativeRequest,
    window: { addEventListener() {} }, setTimeout,
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(element('folder-path').textContent, '/tmp/当前截图');
  assert.equal(element('start').disabled, false);
  await handlers.get('folder:click')();
  assert.equal(element('folder-path').textContent, '/tmp/另一部剧');
  assert.equal(element('reset-folder').hidden, false);
  await handlers.get('reset-folder:click')();
  assert.equal(element('folder-path').textContent, '/tmp/当前截图');
  assert.equal(element('reset-folder').hidden, true);
  assert.deepEqual(actions, ['organize-folder', 'organize-status', 'organize-choose-folder', 'organize-use-save-folder']);
});

test('review previews and trashes individual screenshots while keeping other edits', async () => {
  const elements = new Map();
  const createElement = tag => ({
    tag,
    children: [], handlers: {}, dataset: {}, disabled: false,
    append(...children) {
      this.children.push(...children);
      for (const child of children) if (typeof child === 'object') child.parent = this;
    },
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); },
    replaceChildren() { this.children = []; },
    addEventListener(type, handler) { this.handlers[type] = handler; },
    setAttribute() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
  });
  const element = id => {
    if (!elements.has(id)) elements.set(id, createElement());
    return elements.get(id);
  };
  const code = readFileSync(new URL('../english-clips/organize.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').split('async function poll')[0];
  const job = { id: 'job', status: 'review', directory: '/tmp/screenshots', suggestions: [
    { source: '剧集_00-12-35_20260929-120000_abcd1234.jpg', subtitle: 'I can lift you up today.',
      phrase: 'lift you up', confidence: 'high' },
    { source: '剧集_00-12-36_20260929-120000_abcd1235.jpg', confidence: 'low' },
  ] };
  let confirmed = false;
  let fail = true;
  const trashed = [];
  const context = {
    job,
    document: { getElementById: element, createElement, createTextNode: text => text },
    window: { confirm: message => {
      assert.ok(message.includes(job.directory));
      return confirmed;
    } },
    nativeRequest: async (action, details) => {
      if (action === 'organize-thumbnail') return { data: 'abc123' };
      if (action === 'organize-trash') {
        assert.equal(details.id, job.id);
        trashed.push(details.name);
        if (fail) throw new Error('无法移动');
        return { job: { ...job, suggestions: job.suggestions.filter(item => item.source !== details.name) } };
      }
      assert.equal(action, 'organize-folder');
      return { directory: job.directory, count: 1 };
    },
  };
  vm.runInNewContext(code, context);
  vm.runInNewContext('currentJob = job; renderSuggestions(job)', context);
  await new Promise(resolve => setImmediate(resolve));

  const thumbnail = element('suggestions').children[0].children[0];
  assert.equal(thumbnail.disabled, false);
  thumbnail.handlers.click();
  assert.equal(element('image-preview').open, true);
  assert.equal(element('preview-image').src, 'data:image/jpeg;base64,abc123');
  assert.match(element('preview-subtitle').textContent, /I can lift you up today/);
  assert.match(element('preview-suggested').textContent, /lift you up_00-12-35\.jpg/);
  element('close-preview').handlers.click();
  assert.equal(element('image-preview').open, false);

  const [keep, discard] = element('suggestions').children;
  const edited = keep.children[1].children.find(child => child.type === 'text');
  edited.value = 'I can lift you up';
  const controls = discard.children[1].children.find(child => child.className === 'suggestion-actions');
  const remove = controls.children.find(child => child.tag === 'button');
  await remove.handlers.click();
  assert.deepEqual(trashed, []);
  confirmed = true;
  await remove.handlers.click();
  assert.equal(discard.children[1].children.at(-1).textContent, '无法移动');
  assert.equal(element('suggestions').children.length, 2);
  fail = false;
  await remove.handlers.click();
  assert.deepEqual(trashed, [job.suggestions[1].source, job.suggestions[1].source]);
  assert.deepEqual(element('suggestions').children, [keep]);
  assert.equal(edited.value, 'I can lift you up');
  assert.match(element('review-count').textContent, /^1 张/);
});

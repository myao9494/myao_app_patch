// Gantt Sync プラグインのテスト（node --test obsidian/gantt-sync/）。obsidian モジュールは小さな偽物に差し替える。
const assert = require('node:assert/strict');
const Module = require('node:module');
const { test, mock } = require('node:test');

const requests = [];
class FileSystemAdapter {
  getFullPath(path) {
    return `/vault/${path}`;
  }
}
const fakeObsidian = {
  FileSystemAdapter,
  Plugin: class {
    constructor(app) {
      this.app = app;
    }
    registerEvent() {}
    addSettingTab() {}
    async loadData() {
      return null;
    }
  },
  PluginSettingTab: class {},
  Setting: class {},
  requestUrl: async (params) => {
    requests.push(params);
    if (params.url.includes('down')) throw new Error('connection refused');
    return { status: 200 };
  },
};
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  return id === 'obsidian' ? fakeObsidian : originalRequire.apply(this, arguments);
};
const GanttSyncPlugin = require('./main.js');

async function setup(contents, settings = null) {
  const handlers = {};
  const app = {
    vault: {
      adapter: new FileSystemAdapter(),
      on: (name, handler) => {
        handlers[name] = handler;
      },
      read: async (file) => contents[file.path],
    },
  };
  const plugin = new GanttSyncPlugin(app);
  plugin.loadData = async () => settings;
  await plugin.onload();
  return { plugin, modify: (path) => handlers.modify({ path, extension: path.split('.').pop() }) };
}

test('同期の範囲のあるノートが変わったら、少し待ってからまとめて1回知らせる', async () => {
  requests.length = 0;
  mock.timers.enable({ apis: ['setTimeout'] });
  const { modify } = await setup({ '工程行【1】.md': 'メモ\n<!-- gantt-steps: … -->\n- [x] 設計 🆔 g2\n<!-- /gantt-steps -->\n' });

  modify('工程行【1】.md');
  mock.timers.tick(500);
  modify('工程行【1】.md');
  mock.timers.tick(800);
  mock.timers.reset();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'http://localhost:8000/api/obsidian/steps/notify');
  assert.equal(requests[0].method, 'POST');
  assert.deepEqual(JSON.parse(requests[0].body), { path: '/vault/工程行【1】.md' });
});

test('範囲のないノートや .md 以外の変更は知らせない', async () => {
  requests.length = 0;
  const { plugin, modify } = await setup({ 'メモ.md': '普通のメモ\n' });

  modify('画像.png');
  assert.equal(plugin.timers.size, 0);
  await plugin.notify({ path: 'メモ.md' });
  assert.equal(requests.length, 0);
});

test('アドレスは設定に従い、アプリが起動していなくてもエラーにしない', async () => {
  requests.length = 0;
  const { plugin } = await setup({ 'a.md': '<!-- gantt-steps -->\n<!-- /gantt-steps -->\n' }, { ganttUrl: 'http://down:8000/' });
  const debug = mock.method(console, 'debug', () => {});

  await plugin.notify({ path: 'a.md' });

  assert.equal(requests[0].url, 'http://down:8000/api/obsidian/steps/notify');
  assert.equal(debug.mock.callCount(), 1);
  debug.mock.restore();
});

test('閉じたときに、待っている知らせを捨てる', async () => {
  requests.length = 0;
  mock.timers.enable({ apis: ['setTimeout'] });
  const { plugin, modify } = await setup({ 'a.md': '<!-- gantt-steps -->\n' });

  modify('a.md');
  plugin.onunload();
  mock.timers.tick(1000);
  mock.timers.reset();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(requests.length, 0);
});

test('redmine のプロパティを入れた・変えたノートは、範囲が無くても知らせる（同じ値なら知らせない）', async () => {
  requests.length = 0;
  const contents = { 'メモ【3】.md': '---\ncreated: 2026-12-01\nredmine: http://r.example/issues/5\n---\n本文\n' };
  const { plugin } = await setup(contents);

  await plugin.notify({ path: 'メモ【3】.md' });
  assert.equal(requests.length, 1);
  assert.deepEqual(JSON.parse(requests[0].body), { path: '/vault/メモ【3】.md' });

  // 本文だけを変えても知らせない
  contents['メモ【3】.md'] = contents['メモ【3】.md'].replace('本文', '本文を書き足した');
  await plugin.notify({ path: 'メモ【3】.md' });
  assert.equal(requests.length, 1);

  // プロパティを変えたら知らせる。消してからまた入れたときも知らせる
  contents['メモ【3】.md'] = '---\nredmine: "#6"\n---\n';
  await plugin.notify({ path: 'メモ【3】.md' });
  contents['メモ【3】.md'] = '---\n---\n';
  await plugin.notify({ path: 'メモ【3】.md' });
  contents['メモ【3】.md'] = '---\nredmine: "#6"\n---\n';
  await plugin.notify({ path: 'メモ【3】.md' });
  assert.equal(requests.length, 3);
});

test('redmine のプロパティの読み方', () => {
  const { redmineProperty } = GanttSyncPlugin;
  assert.equal(redmineProperty('---\nredmine: http://r/issues/1\n---\n'), 'http://r/issues/1');
  assert.equal(redmineProperty("---\nredmine: '#2'\n---"), '#2');
  assert.equal(redmineProperty('---\nredmine:\n  - http://r/issues/3\ntags: a\n---\n'), 'http://r/issues/3');
  assert.equal(redmineProperty('---\nredmine:\n---\n'), null);
  assert.equal(redmineProperty('redmine: http://r/issues/1\n'), null); // プロパティの外は見ない
  assert.equal(redmineProperty('---\r\nredmine: 4\r\n---\r\n'), '4');
});

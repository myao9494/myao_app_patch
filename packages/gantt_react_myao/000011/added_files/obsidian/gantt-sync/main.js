/*
 * Gantt Sync（Obsidian のプラグイン）
 *
 * 次のときに、アプリの API（POST /api/obsidian/steps/notify）にそのノートの場所を知らせる。
 * - ガントチャートのアプリが工程行のノートに書く同期の範囲（<!-- gantt-steps … --> から <!-- /gantt-steps -->）の
 *   あるノートが変わった。アプリがノートを読み直して、チェックの状態を工程の完了・未完了に取り込む。
 * - ノートのプロパティの redmine（Redmine のチケットの URL か番号）を入れた・変えた。アプリがそのチケットと
 *   タスクをつなぐ。プロパティが前と同じなら知らせない（本文を打つたびに知らせない）。
 *
 * - 知らせるのは、上のノートが変わったときだけ（定期的には何もしない）。
 * - 打っている間に何度も知らせないよう、同じノートの変更は少し待ってまとめる。
 * - アプリが起動していなくてもエラーにしない（アプリは画面を開いたときに全部のノートを読み直す）。
 * ビルドは要らない（このファイルをそのまま Vault の .obsidian/plugins/gantt-sync/ に置く）。
 */
const { FileSystemAdapter, Plugin, PluginSettingTab, Setting, requestUrl } = require('obsidian');

const DEFAULT_SETTINGS = { ganttUrl: 'http://localhost:8000' };
const SECTION_MARK = '<!-- gantt-steps';
// ノートの先頭のプロパティ（--- で囲んだ所）と、その中の redmine の値（リストの形なら最初の項目）
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const REDMINE_RE = /^redmine[ \t]*:[ \t]*(.*)$/m;

/** ノートのプロパティの redmine の値。無い・空なら null */
function redmineProperty(content) {
  const frontmatter = FRONTMATTER_RE.exec(content);
  if (!frontmatter) return null;
  const lines = frontmatter[1].split(/\r?\n/);
  const index = lines.findIndex((line) => REDMINE_RE.test(line));
  if (index < 0) return null;
  const unquote = (value) => value.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  let value = unquote(REDMINE_RE.exec(lines[index])[1]);
  if (!value) {
    const item = lines.slice(index + 1).find((line) => /^\s+-/.test(line));
    value = item ? unquote(item.trim().slice(1)) : '';
  }
  return value || null;
}
const NOTIFY_DELAY_MS = 800;

class GanttSyncPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.timers = new Map();
    // ノートごとに、前に知らせた redmine のプロパティ（同じなら知らせない）
    this.redmineValues = new Map();
    this.registerEvent(this.app.vault.on('modify', (file) => this.onModify(file)));
    this.addSettingTab(new GanttSyncSettingTab(this.app, this));
  }

  onunload() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  onModify(file) {
    if (file.extension !== 'md') return;
    clearTimeout(this.timers.get(file.path));
    this.timers.set(
      file.path,
      setTimeout(() => {
        this.timers.delete(file.path);
        void this.notify(file);
      }, NOTIFY_DELAY_MS),
    );
  }

  async notify(file) {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) return;
    const content = await this.app.vault.read(file);
    const redmine = redmineProperty(content);
    const redmineChanged = redmine !== null && this.redmineValues.get(file.path) !== redmine;
    if (redmine === null) this.redmineValues.delete(file.path);
    else this.redmineValues.set(file.path, redmine);
    if (!content.includes(SECTION_MARK) && !redmineChanged) return;
    try {
      await requestUrl({
        url: `${this.settings.ganttUrl.replace(/\/+$/, '')}/api/obsidian/steps/notify`,
        method: 'POST',
        contentType: 'application/json',
        body: JSON.stringify({ path: adapter.getFullPath(file.path) }),
        throw: false,
      });
    } catch (error) {
      // アプリが起動していない。次にアプリの画面を開いたときに取り込まれる
      console.debug('Gantt Sync: ガントのアプリに知らせられませんでした', error);
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}

class GanttSyncSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName('ガントチャートのアドレス')
      .setDesc('ガントチャートのアプリの URL（普段使いは http://localhost:8000）')
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.ganttUrl)
          .setValue(this.plugin.settings.ganttUrl)
          .onChange(async (value) => {
            this.plugin.settings.ganttUrl = value.trim() || DEFAULT_SETTINGS.ganttUrl;
            await this.plugin.saveSettings();
          }),
      );
  }
}

module.exports = GanttSyncPlugin;
module.exports.redmineProperty = redmineProperty;

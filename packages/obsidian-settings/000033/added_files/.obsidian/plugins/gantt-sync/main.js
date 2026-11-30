/*
 * Gantt Sync（Obsidian のプラグイン）
 *
 * ガントチャートのアプリが工程行のノートに書く同期の範囲（<!-- gantt-steps … --> から <!-- /gantt-steps -->）の
 * チェックを変えたら、アプリの API（POST /api/obsidian/steps/notify）にそのノートの場所を知らせる。
 * アプリがノートを読み直して、チェックの状態を工程の完了・未完了に取り込む。
 *
 * - 知らせるのは、同期の範囲のあるノートが変わったときだけ（定期的には何もしない）。
 * - 打っている間に何度も知らせないよう、同じノートの変更は少し待ってまとめる。
 * - アプリが起動していなくてもエラーにしない（アプリは画面を開いたときに全部のノートを読み直す）。
 * ビルドは要らない（このファイルをそのまま Vault の .obsidian/plugins/gantt-sync/ に置く）。
 */
const { FileSystemAdapter, Plugin, PluginSettingTab, Setting, requestUrl } = require('obsidian');

const DEFAULT_SETTINGS = { ganttUrl: 'http://localhost:8000' };
const SECTION_MARK = '<!-- gantt-steps';
const NOTIFY_DELAY_MS = 800;

class GanttSyncPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.timers = new Map();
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
    if (!content.includes(SECTION_MARK)) return;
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

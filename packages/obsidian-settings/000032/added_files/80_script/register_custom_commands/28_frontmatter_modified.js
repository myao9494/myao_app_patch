// =============================================================================
// フロントマターの modified（ノートの最終編集日時）を、開いたときに補完し、編集したときに更新する
// =============================================================================

/**
 * 仕様（詳細は docs/frontmatter_modified_spec.md）
 *
 * 1. 日時は日本時間（JST）の `YYYY-MM-DD HH:mm:ss` で書く（端末のタイムゾーンに左右されない。formatJstDateTime）。
 * 2. 書き込むのは `modified:` の行だけ（他の行の書式は変えない。findFrontmatterModifiedEdit）。
 *    フロントマターが無ければ作る。`created:` があればその次の行、無ければ閉じる `---` の前に足す。改行コードと BOM を保つ。
 * 3. 対象は 01_data フォルダの下（深い階層も含む）の Markdown のノートだけ。他のフォルダ（テンプレート、docs など）は対象外。
 *    01_data の下でも Excalidraw の図、MarkMind のノートは対象外（isModifiedTrackedNote）。
 * 4. ノートを開いたとき（file-open）、modified が無ければファイルの最終更新日時（mtime）で足す（ensureModifiedOnOpen）。
 *    - mtime を取得できなければ書かずに通知する（推測しない。同じノートの通知は起動中に1回）。
 *    - 作られたばかりの空のノートは、Templater がテンプレートを当てる前のため書き換えない（テンプレートに modified がある）。
 *    - エディタの内容がまだファイルと同じでない（読み込み中・未保存）ときは開いたときの補完をせず、編集時の更新に任せる。
 * 5. ノートを編集したとき（editor-change）、最後の入力から MODIFIED_EDIT_DELAY_MS 待って modified を今の日時に書き換える（handleModifiedEditorChange）。
 *    - 入力し始めたときのファイルの内容と比べ、modified の行のほかに変わっていなければ書き換えない（読み込みで起きた editor-change を数えない）。
 *    - 自分の書き換えで起きた editor-change は数えない（無限に書き換え続けない）。
 * 6. 編集モードで開いているノートはエディタを Undo の履歴に入れずに書き換え、それ以外（閲覧モード・閉じたノート）はファイルを書き換える。
 **/

const MODIFIED_FRONTMATTER_KEY = "modified";
// 最後の入力から modified を書き換えるまでの時間（ms）。Obsidian の自動保存（約2秒）より前に書く。
const MODIFIED_EDIT_DELAY_MS = 1000;
// ファイルを直接書き換えた後、Obsidian がエディタへ読み直して起きる editor-change を数えない時間（ms）
const MODIFIED_SELF_EDIT_GRACE_MS = 1500;
// 作られてからこの時間（ms）以内の空のノートは、Templater がテンプレートを当てる前とみなす
const MODIFIED_NEW_FILE_GRACE_MS = 10000;

// 実行中の状態（待ち合わせのタイマー、入力し始めたときの内容、自分の書き換え、通知済みのノート）
const modifiedTrackerState = {
    applying: false,
    timers: new Map(),
    baselines: new Map(),
    selfEditAt: new Map(),
    unavailableNotified: new Set(),
};

/**
 * ミリ秒の時刻を、日本時間（UTC+9）の `YYYY-MM-DD HH:mm:ss` にする。日時として読めない値は null。
 **/
const formatJstDateTime = (ms) => {
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return null;
    const jst = new Date(ms + 9 * 60 * 60 * 1000);
    const pad = (value) => String(value).padStart(2, "0");
    return `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())} `
        + `${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}:${pad(jst.getUTCSeconds())}`;
};

/**
 * フロントマターの modified を value にするための書き換え（{from, to, text}）を求める。書き換え不要なら null。
 * @param {string} content ノートの本文全体
 * @param {string} value 書き込む日時
 * @param {{overwrite?: boolean}} [options] overwrite: すでに値があっても書き換える（編集時）。false なら値が空のときだけ書く（開いたとき）
 **/
const findFrontmatterModifiedEdit = (content, value, { overwrite = false } = {}) => {
    const text = String(content ?? "");
    const start = text.startsWith("﻿") ? 1 : 0;
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const newLine = `${MODIFIED_FRONTMATTER_KEY}: ${value}`;

    const match = /^---[ \t]*\r?\n((?:.*\r?\n)*?)---[ \t]*(?:\r?\n|$)/.exec(text.slice(start));
    if (!match) {
        return { from: start, to: start, text: `---${eol}${newLine}${eol}---${eol}` };
    }

    const innerStart = start + match[0].indexOf("\n") + 1;
    const inner = match[1];
    const closeStart = innerStart + inner.length;
    const keyPattern = new RegExp(`^${MODIFIED_FRONTMATTER_KEY}[ \\t]*:`);

    let createdLineEnd = null;
    let lineStart = innerStart;
    for (const rawLine of inner.split("\n").slice(0, -1)) {
        const lineEnd = lineStart + rawLine.length; // 行末の \r を含む
        const line = rawLine.replace(/\r$/, "");
        const keyMatch = keyPattern.exec(line);
        if (keyMatch) {
            const current = line.slice(keyMatch[0].length).trim();
            const unquoted = current.replace(/^(["'])(.*)\1$/, "$2");
            if (current && (!overwrite || unquoted === value)) return null;
            return { from: lineStart + keyMatch[0].length, to: lineStart + line.length, text: ` ${value}` };
        }
        if (createdLineEnd === null && /^created[ \t]*:/.test(line)) createdLineEnd = lineEnd + 1;
        lineStart = lineEnd + 1;
    }

    const insertAt = createdLineEnd ?? closeStart;
    return { from: insertAt, to: insertAt, text: `${newLine}${eol}` };
};

/**
 * modified を書く対象のノートか（01_data フォルダの下の Markdown のノートで、Excalidraw・MarkMind ではない）
 **/
const isModifiedTrackedNote = (path, content) => {
    const filePath = String(path || "");
    // modified を書くのは 01_data フォルダの下（深い階層も含む）だけ
    if (!filePath.startsWith("01_data/")) return false;
    if (!/\.md$/i.test(filePath) || /\.excalidraw\.md$/i.test(filePath)) return false;
    const match = /^﻿?---[ \t]*\r?\n((?:.*\r?\n)*?)---[ \t]*(?:\r?\n|$)/.exec(String(content ?? ""));
    if (match && /^(excalidraw-plugin|mindmap-plugin)[ \t]*:/m.test(match[1])) return false;
    return true;
};

/**
 * CodeMirror の書き換えを Undo の履歴に入れない指定を返す（取得できなければ null）。
 * Transaction クラスはエディタの state から取り出す（スクリプトからは @codemirror/state を読み込めないことがあるため）。
 **/
const getHistorylessAnnotation = (cm) => {
    try {
        const Transaction = cm?.state?.update?.({})?.constructor;
        if (Transaction?.addToHistory?.of) return Transaction.addToHistory.of(false);
    } catch {
        // 下の方法を試す
    }
    try {
        return require("@codemirror/state")?.Transaction?.addToHistory?.of(false) ?? null;
    } catch {
        return null;
    }
};

/**
 * 変わったかどうかを比べるための内容（改行コードをそろえ、modified の行を除く）
 **/
const getModifiedChangeSignature = (content) =>
    String(content ?? "").replace(/\r\n/g, "\n").replace(/^modified[ \t]*:.*(?:\n|$)/m, "");

/**
 * そのファイルを編集モード（ソース・ライブプレビュー）で開いているビューを返す（無ければ null）
 **/
const findEditableMarkdownViewForFile = (file) => {
    if (!file) return null;
    for (const leaf of app.workspace?.getLeavesOfType?.("markdown") || []) {
        const view = leaf?.view;
        if (view?.file?.path === file.path && view.getMode?.() !== "preview" && view.editor) return view;
    }
    return null;
};

/**
 * ノートのフロントマターの modified を value にする。書き換えたら true。
 * 編集モードで開いていればエディタを（Undo の履歴に入れずに）、それ以外はファイルを書き換える。
 **/
const applyFrontmatterModifiedEdit = async (file, value, { overwrite = false } = {}) => {
    const view = findEditableMarkdownViewForFile(file);
    const cm = view?.editor?.cm;
    if (view && typeof cm?.dispatch === "function") {
        const content = view.editor.getValue();
        if (!isModifiedTrackedNote(file.path, content)) return false;
        const edit = findFrontmatterModifiedEdit(content, value, { overwrite });
        if (!edit) return false;
        const spec = { changes: { from: edit.from, to: edit.to, insert: edit.text } };
        const annotation = getHistorylessAnnotation(cm);
        if (annotation) spec.annotations = annotation;
        modifiedTrackerState.applying = true;
        try {
            cm.dispatch(spec);
        } finally {
            modifiedTrackerState.applying = false;
        }
        return true;
    }

    let changed = false;
    await app.vault.process(file, (content) => {
        if (!isModifiedTrackedNote(file.path, content)) return content;
        const edit = findFrontmatterModifiedEdit(content, value, { overwrite });
        if (!edit) return content;
        changed = true;
        return content.slice(0, edit.from) + edit.text + content.slice(edit.to);
    });
    if (changed) modifiedTrackerState.selfEditAt.set(file.path, Date.now());
    return changed;
};

/**
 * ノートを開いたとき、modified が無ければファイルの最終更新日時で足す。
 * @returns {Promise<"added"|"exists"|"skipped"|"unavailable">}
 **/
const ensureModifiedOnOpen = async (file) => {
    if (!file || file.extension !== "md") return "skipped";
    const content = await app.vault.read(file);
    if (!isModifiedTrackedNote(file.path, content)) return "skipped";
    if (findFrontmatterModifiedEdit(content, "-") === null) return "exists";

    const ctime = file.stat?.ctime;
    if (String(content).trim() === "" && typeof ctime === "number" && Date.now() - ctime < MODIFIED_NEW_FILE_GRACE_MS) {
        return "skipped";
    }

    // エディタがまだファイルを読み込んでいない、または未保存の変更がある場合は、編集時の更新に任せる
    const view = findEditableMarkdownViewForFile(file);
    if (view && getModifiedChangeSignature(view.editor.getValue()) !== getModifiedChangeSignature(content)) {
        return "skipped";
    }

    const value = formatJstDateTime(file.stat?.mtime);
    if (!value) {
        if (!modifiedTrackerState.unavailableNotified.has(file.path)) {
            modifiedTrackerState.unavailableNotified.add(file.path);
            new Notice(`modified を追加できません: ${file.path} の最終更新日時を取得できないため、日時を推測せずに空けています`, 8000);
        }
        return "unavailable";
    }

    await applyFrontmatterModifiedEdit(file, value, { overwrite: false });
    return "added";
};

/**
 * エディタで編集したとき（editor-change）、最後の入力から少し待って modified を今の日時に書き換える。
 * @param {object} editor Obsidian の Editor
 * @param {object} info 編集したビュー（MarkdownView。file を持つ）
 **/
const handleModifiedEditorChange = (editor, info) => {
    if (modifiedTrackerState.applying) return;
    const file = info?.file;
    // 対象外のフォルダ・ファイルは、内容を読まずにここで止める
    if (!file || file.extension !== "md" || !isModifiedTrackedNote(file.path, "")) return;
    const selfEditAt = modifiedTrackerState.selfEditAt.get(file.path);
    if (typeof selfEditAt === "number" && Date.now() - selfEditAt < MODIFIED_SELF_EDIT_GRACE_MS) return;

    // 入力し始めたときのファイルの内容を覚えておく（Obsidian の保存より前に読む）
    if (!modifiedTrackerState.baselines.has(file.path)) {
        modifiedTrackerState.baselines.set(
            file.path,
            Promise.resolve(app.vault.cachedRead(file)).then(getModifiedChangeSignature, () => null),
        );
    }

    clearTimeout(modifiedTrackerState.timers.get(file.path));
    modifiedTrackerState.timers.set(file.path, setTimeout(async () => {
        modifiedTrackerState.timers.delete(file.path);
        const baseline = await modifiedTrackerState.baselines.get(file.path);
        modifiedTrackerState.baselines.delete(file.path);
        try {
            const view = findEditableMarkdownViewForFile(file);
            const current = view ? view.editor.getValue() : await app.vault.read(file);
            if (baseline !== null && baseline !== undefined && getModifiedChangeSignature(current) === baseline) return;
            const value = formatJstDateTime(Date.now());
            if (value) await applyFrontmatterModifiedEdit(file, value, { overwrite: true });
        } catch (error) {
            console.error("modified の更新に失敗しました:", file.path, error);
        }
    }, MODIFIED_EDIT_DELAY_MS));
};

// 開いた直後はエディタへの読み込みが終わっていないことがあるため、少し待ってから確かめる
registerWorkspaceEvent("_customModifiedFileOpenListener", "file-open", (file) => {
    setTimeout(() => {
        ensureModifiedOnOpen(file).catch((error) => console.error("modified の補完に失敗しました:", file?.path, error));
    }, 300);
});
registerWorkspaceEvent("_customModifiedEditorChangeListener", "editor-change", handleModifiedEditorChange);

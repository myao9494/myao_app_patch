// =============================================================================
// 番号付きリストの番号を、下の階層（字下げしたリスト）を挟んでも続ける
// =============================================================================

/**
 * 仕様（詳細は docs/ordered_list_numbering_spec.md）
 *
 * Obsidian 本体のリスト編集には、番号付きリストの番号がずれる動きが2つある。
 *  - 番号付きの項目の下に箇条書き（`-`）の階層を作り、Shift+Tab や空の項目での Enter で戻ると、
 *    続きの番号（`4.`）ではなく `-` になる（直前の行と同じ種類の記号で次の行を作るため）。
 *  - コピペした文章の字下げが空白2〜3個だと、番号の振り直しで下の階層を同じ段として数えたり、
 *    下の階層の後ろで振り直しが止まったりする（タブか空白4個でしか1段下と判断しないため）。
 *
 * 1. 字下げの段の判断（analyzeMarkdownLists）
 *    - 直前の項目より字下げが深ければ1段下、同じなら同じ段（空白2〜3個でも1段下として扱う）。
 *      タブは tabSize（既定 4）の桁まで進める。
 *    - 空行ではリストを終えない。字下げの無い文章は、空行の後なら（見出し・引用・表・コードブロック・区切り線は常に）リストを終える。
 *    - フロントマターとコードブロックの中は項目として数えない。
 *    - 同じ段で続く番号付きの項目を1つの並び（run）とする。同じ段の箇条書きの項目で並びは切れる。
 *      下の階層を挟んでも並びは切れない。
 * 2. 番号の振り直し（computeListRenumberEdits）
 *    - 並びの最初の番号はそのまま残し、2つ目からは1つずつ増やす（途中から始まる並び「4. 5.」も 4 から）。
 *    - indentUnit を渡すと、項目の字下げを段の数だけの indentUnit（タブなど）にそろえ、
 *      項目に続く行（続きの文章・項目の中のコードブロック）も同じだけずらす。
 * 3. Shift+Tab と、空の項目での Enter（handleOrderedListKey / computeOrderedListOutdentEdit）
 *    - 1段上の項目（親）が番号付きなら、その段へ戻った行を `-` ではなく親の次の番号にし、後ろの番号も振り直す。
 *    - 親が番号付きでないとき、選択範囲があるとき、日本語の変換中は何もしない（Obsidian の動きのまま）。
 * 4. コマンド「番号付きリストの番号を振り直す」（renumberOrderedListsInEditor）
 *    - ノート全体（選択範囲があれば、その行だけ）の番号を振り直し、字下げを Obsidian の設定（タブ / 空白）にそろえる。
 *    - 1回の Undo で元に戻せる。
 * 5. Obsidian が読み違える字下げの自動修正（computeListIndentFixEdits）
 *    - Obsidian 1.15 は編集のたびに番号付きリストを振り直すが、字下げの幅を tabSize で割った数を段とみなすため、
 *      空白1〜3個の下の階層を同じ段の項目として数える（箇条書きの後の番号が 1 からやり直し、下の階層に親の続きの番号）。
 *    - そのような項目を含むリストのまとまりだけ、字下げを段の数だけのタブにそろえ、番号を振り直す。
 *    - 編集するとき（fixListIndentAtCursor）: カーソルのあるリストで、本文を書き換えるキーが押されたら、Obsidian より先に直す。
 *    - 貼り付けるとき（handleOrderedListPaste）: 文章だけ（HTML なし）の貼り付けなら、直してから貼り付ける。
 *    - 最上段の項目が字下げされたまとまりは触らない。
 **/

// 番号付き・箇条書きの項目（字下げ、記号、記号の後の空白、本文）
const LIST_ITEM_LINE_PATTERN = /^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))(?=[ \t]|$)([ \t]*)(.*)$/;
// 区切り線（`---`、`* * *` など）。箇条書きの項目と見分ける
const HORIZONTAL_RULE_PATTERN = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
// コードブロックの開始・終了
const CODE_FENCE_PATTERN = /^[ \t]*(`{3,}|~{3,})/;
// 字下げの無い行のうち、リストを終える行（見出し、引用、表、コードブロック）
const LIST_BREAKING_LINE_PATTERN = /^(?:#{1,6}(?:[ \t]|$)|>|\||`{3,}|~{3,})/;

/**
 * 字下げの幅（桁数）を求める。タブは tabSize の倍数の桁まで進める。
 **/
const measureIndentWidth = (indent, tabSize = 4) => {
    let width = 0;
    for (const char of String(indent || "")) {
        width = char === "\t" ? width + tabSize - (width % tabSize) : width + 1;
    }
    return width;
};

/**
 * 行の先頭から columns 桁分の字下げを取り除いた残りを返す（タブで行き過ぎた分は空白で補う）。
 **/
const stripIndentColumns = (line, columns, tabSize = 4) => {
    let width = 0;
    let index = 0;
    while (index < line.length && width < columns && (line[index] === " " || line[index] === "\t")) {
        width = line[index] === "\t" ? width + tabSize - (width % tabSize) : width + 1;
        index += 1;
    }
    return " ".repeat(Math.max(0, width - columns)) + line.slice(index);
};

/**
 * リストの項目の行を読む。項目でなければ null。
 * @returns {{indent: string, bullet: string|null, numText: string|null, delim: string|null, gap: string, rest: string, ordered: boolean}|null}
 **/
const parseListItemLine = (line) => {
    const text = String(line ?? "");
    if (HORIZONTAL_RULE_PATTERN.test(text)) return null;
    const match = LIST_ITEM_LINE_PATTERN.exec(text);
    if (!match) return null;
    const [, indent, bullet, numText, delim, gap, rest] = match;
    return {
        indent,
        bullet: bullet ?? null,
        numText: numText ?? null,
        delim: delim ?? null,
        gap,
        rest,
        ordered: numText !== undefined,
    };
};

/**
 * ノートのリストの構造を読む。
 * @param {string[]} lines ノートの行
 * @returns {{items: Map<number, object>, continuationOwners: Map<number, number>, blocks: Map<number, {firstLine: number, lastLine: number}>}}
 *   items: 行番号 → 項目（indent, width, depth, parentLine, runId, blockId と parseListItemLine の結果）
 *   continuationOwners: 項目に続く行（続きの文章・項目の中のコードブロック）の行番号 → その項目の行番号
 *   blocks: リストのまとまり（空行を挟んでも続く、1つのリスト）の最初と最後の行
 **/
const analyzeMarkdownLists = (lines, { tabSize = 4 } = {}) => {
    const items = new Map();
    const continuationOwners = new Map();
    let stack = []; // 開いている段（浅い順）: {width, depth, parentLine, lastItem, runId}
    let fence = null; // 開いているコードブロック: {char, length, owner}
    let previousBlank = true;
    let runCounter = 0;
    const blocks = new Map(); // リストのまとまり: blockId → {firstLine, lastLine}
    let blockId = null;
    const touchBlock = (line) => {
        if (blockId !== null) blocks.get(blockId).lastLine = line;
    };

    // 字下げが width の行が属する項目（いちばん深い、字下げが width 以下の段の最後の項目）
    const findOwnerLine = (width) => {
        for (let i = stack.length - 1; i >= 0; i -= 1) {
            if (stack[i].width <= width) return stack[i].lastItem.line;
        }
        return null;
    };

    let start = 0;
    if (/^---[ \t]*$/.test(lines[0] ?? "")) {
        for (let i = 1; i < lines.length; i += 1) {
            if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[i])) {
                start = i + 1;
                break;
            }
        }
    }

    for (let i = start; i < lines.length; i += 1) {
        const line = String(lines[i] ?? "").replace(/\r$/, "");

        if (fence) {
            if (fence.owner !== null) {
                continuationOwners.set(i, fence.owner);
                touchBlock(i);
            }
            const close = CODE_FENCE_PATTERN.exec(line);
            if (close && close[1][0] === fence.char && close[1].length >= fence.length && line.trim() === close[1]) {
                fence = null;
            }
            previousBlank = false;
            continue;
        }

        if (line.trim() === "") {
            previousBlank = true;
            continue;
        }

        const indent = /^[ \t]*/.exec(line)[0];
        const width = measureIndentWidth(indent, tabSize);
        const fenceOpen = CODE_FENCE_PATTERN.exec(line);
        const item = parseListItemLine(line);

        if (item) {
            if (!stack.length) {
                blockId = blocks.size + 1;
                blocks.set(blockId, { firstLine: i, lastLine: i });
            }
            touchBlock(i);
            let popped = null;
            while (stack.length && stack[stack.length - 1].width > width) popped = stack.pop();
            const top = stack[stack.length - 1] ?? null;
            const parentLine = top ? top.lastItem.line : null;
            let level;
            if (top && top.width === width) {
                level = top;
            } else if (popped && popped.parentLine === parentLine) {
                // 字下げが段の途中（例: 空白4個の項目の後の空白2個の項目）。閉じたばかりの段と同じ段とみなす
                level = popped;
                level.width = width;
                stack.push(level);
            } else {
                level = { width, depth: stack.length, parentLine, lastItem: null, runId: null };
                stack.push(level);
            }

            let runId = null;
            if (item.ordered) {
                if (level.runId === null) {
                    runCounter += 1;
                    level.runId = runCounter;
                }
                runId = level.runId;
            } else {
                level.runId = null;
            }

            const info = { ...item, line: i, width, depth: level.depth, parentLine: level.parentLine, runId, blockId };
            items.set(i, info);
            level.lastItem = info;
        } else if (width === 0 && (previousBlank || LIST_BREAKING_LINE_PATTERN.test(line) || HORIZONTAL_RULE_PATTERN.test(line))) {
            stack = [];
            blockId = null;
            if (fenceOpen) fence = { char: fenceOpen[1][0], length: fenceOpen[1].length, owner: null };
        } else {
            const owner = findOwnerLine(width);
            if (owner !== null) {
                continuationOwners.set(i, owner);
                touchBlock(i);
            }
            if (fenceOpen) fence = { char: fenceOpen[1][0], length: fenceOpen[1].length, owner };
        }
        previousBlank = false;
    }

    return { items, continuationOwners, blocks };
};

/**
 * 番号付きリストの番号を振り直す書き換え（行ごと）を求める。
 * @param {string[]} lines ノートの行
 * @param {{tabSize?: number, indentUnit?: string|null, onlyRunOfLine?: number|null}} [options]
 *   indentUnit: 1段分の字下げ（"\t" など）。渡すと項目の字下げを段の数だけの indentUnit にそろえる
 *   onlyRunOfLine: その行の項目が属する並びだけを振り直す
 * @returns {{line: number, text: string}[]} 行番号の順
 **/
const computeListRenumberEdits = (lines, { tabSize = 4, indentUnit = null, onlyRunOfLine = null } = {}) => {
    const { items, continuationOwners } = analyzeMarkdownLists(lines, { tabSize });
    let targetRun = null;
    if (onlyRunOfLine !== null && onlyRunOfLine !== undefined) {
        targetRun = items.get(onlyRunOfLine)?.runId ?? null;
        if (targetRun === null) return [];
    }

    const edits = new Map();
    const nextNumbers = new Map();
    for (const info of items.values()) {
        let numText = info.numText;
        if (info.ordered) {
            if (nextNumbers.has(info.runId)) numText = String(nextNumbers.get(info.runId));
            nextNumbers.set(info.runId, Number(numText) + 1);
        }
        if (targetRun !== null && info.runId !== targetRun) continue;
        const indent = indentUnit === null ? info.indent : indentUnit.repeat(info.depth);
        const marker = info.ordered ? `${numText}${info.delim}` : info.bullet;
        const text = `${indent}${marker}${info.gap}${info.rest}`;
        const original = String(lines[info.line] ?? "").replace(/\r$/, "");
        if (text !== original) edits.set(info.line, text);
    }

    if (indentUnit !== null && targetRun === null) {
        for (const [line, ownerLine] of continuationOwners) {
            const owner = items.get(ownerLine);
            const newIndent = indentUnit.repeat(owner.depth);
            if (newIndent === owner.indent) continue;
            const original = String(lines[line] ?? "").replace(/\r$/, "");
            if (original.trim() === "") continue;
            if (measureIndentWidth(/^[ \t]*/.exec(original)[0], tabSize) < owner.width) continue;
            const text = newIndent + stripIndentColumns(original, owner.width, tabSize);
            if (text !== original) edits.set(line, text);
        }
    }

    return [...edits.entries()].sort((a, b) => a[0] - b[0]).map(([line, text]) => ({ line, text }));
};

/**
 * Shift+Tab（mode: "shift-tab"）または空の項目での Enter（mode: "enter"）で、下の階層の項目を1段上へ戻すとき、
 * 1段上の項目（親）が番号付きなら、戻した行を親の次の番号にする書き換えを求める。対象外なら null。
 * @returns {{changes: {line: number, text: string}[], cursor: {line: number, ch: number}}|null}
 **/
const computeOrderedListOutdentEdit = (lines, lineIndex, ch, mode, { tabSize = 4 } = {}) => {
    const current = parseListItemLine(lines[lineIndex]);
    if (!current) return null;
    if (mode === "enter" && current.rest.trim() !== "") return null;

    const { items } = analyzeMarkdownLists(lines, { tabSize });
    const info = items.get(lineIndex);
    if (!info || info.parentLine === null) return null;
    const parent = items.get(info.parentLine);
    if (!parent?.ordered) return null;

    const rest = mode === "enter" ? "" : info.rest;
    const outdented = `${parent.indent}${Number(parent.numText) + 1}${parent.delim} ${rest}`;
    const nextLines = lines.slice();
    nextLines[lineIndex] = outdented;

    const changes = new Map([[lineIndex, outdented]]);
    for (const edit of computeListRenumberEdits(nextLines, { tabSize, onlyRunOfLine: lineIndex })) {
        changes.set(edit.line, edit.text);
    }

    const finalText = changes.get(lineIndex);
    const newPrefixLength = finalText.length - rest.length;
    const oldPrefixLength = String(lines[lineIndex]).length - info.rest.length;
    const cursorCh = mode === "enter"
        ? newPrefixLength
        : Math.max(newPrefixLength, ch - oldPrefixLength + newPrefixLength);

    return {
        changes: [...changes.entries()]
            .filter(([line, text]) => text !== lines[line])
            .sort((a, b) => a[0] - b[0])
            .map(([line, text]) => ({ line, text })),
        cursor: { line: lineIndex, ch: Math.min(cursorCh, finalText.length) },
    };
};

/**
 * Obsidian が下の階層と判断しない字下げ（空白1〜3個など）の項目を含むリストのまとまりについて、
 * 字下げを段の数だけの indentUnit にそろえ、番号を振り直す書き換えを求める。
 * Obsidian は字下げの幅を tabSize で割った数を段とみなし、空白2〜3個の下の階層を同じ段の項目として番号を振り直すため
 * （箇条書きの後の番号が 1 からやり直しになる、下の階層に親の続きの番号が付く）。
 * @param {{tabSize?: number, indentUnit?: string, fromLine?: number, toLine?: number}} [options]
 *   fromLine〜toLine: この範囲にかかるリストのまとまりだけを見る（省略時はすべて）
 * @returns {{line: number, text: string}[]}
 **/
const computeListIndentFixEdits = (lines, { tabSize = 4, indentUnit = "\t", fromLine = 0, toLine = Infinity } = {}) => {
    const { items, blocks } = analyzeMarkdownLists(lines, { tabSize });
    const targets = [];
    for (const [blockId, block] of blocks) {
        if (block.lastLine < fromLine || block.firstLine > toLine) continue;
        const blockItems = [...items.values()].filter((info) => info.blockId === blockId);
        // 最上段が字下げされたまとまり（引用のようなもの、インデントしたコード）は触らない
        if (blockItems.some((info) => info.depth === 0 && info.width >= tabSize)) continue;
        const misread = blockItems.some((info) => info.depth > 0 && Math.floor(info.width / tabSize) !== info.depth);
        if (misread) targets.push(block);
    }
    if (!targets.length) return [];
    return computeListRenumberEdits(lines, { tabSize, indentUnit })
        .filter(({ line }) => targets.some((block) => line >= block.firstLine && line <= block.lastLine));
};

/**
 * 貼り付ける文章のリストの字下げを、Obsidian が下の階層と判断する字下げ（indentUnit）にそろえる。直すところが無ければそのまま返す。
 **/
const normalizePastedListText = (text, { tabSize = 4, indentUnit = "\t" } = {}) => {
    const source = String(text ?? "");
    const eol = source.includes("\r\n") ? "\r\n" : "\n";
    const lines = source.split(/\r?\n/);
    const edits = computeListIndentFixEdits(lines, { tabSize, indentUnit });
    if (!edits.length) return source;
    for (const { line, text: replacement } of edits) lines[line] = replacement;
    return lines.join(eol);
};

/**
 * 行の書き換えのうち、実際に変わる部分（前後の同じ文字を除いた範囲）を求める。
 * 行全体を置き換えるとカーソルが行の端へ飛ぶため、変わる部分だけを書き換える。
 **/
const diffLineEdit = (before, after) => {
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
    let end = 0;
    while (
        end < before.length - start && end < after.length - start
        && before[before.length - 1 - end] === after[after.length - 1 - end]
    ) end += 1;
    return { from: start, to: before.length - end, text: after.slice(start, after.length - end) };
};

/**
 * Obsidian の字下げの設定（タブを使うか、タブの幅）
 **/
const getEditorIndentSettings = () => {
    const tabSize = Number(app.vault?.getConfig?.("tabSize")) || 4;
    const useTab = app.vault?.getConfig?.("useTab") !== false;
    return { tabSize, indentUnit: useTab ? "\t" : " ".repeat(tabSize) };
};

/**
 * 行ごとの書き換えを、1回の Undo で戻せる1つの変更としてエディタへ当てる（各行の変わる部分だけを書き換える）。
 **/
const applyLineEditsToEditor = (editor, edits, selection) => {
    const changes = edits.map(({ line, text }) => {
        const diff = diffLineEdit(editor.getLine(line), text);
        return { from: { line, ch: diff.from }, to: { line, ch: diff.to }, text: diff.text };
    });
    const transaction = { changes };
    if (selection) transaction.selection = { from: selection };
    editor.transaction(transaction);
};

/**
 * キー入力・貼り付けの対象が、編集モードの Markdown ノートの本文なら、そのエディタを返す（それ以外は null）。
 **/
const getListEditorForEvent = (event) => {
    const target = event.target;
    if (!target?.closest?.(".cm-content") || target.closest(".modal, .prompt, .step-viewer-embed")) return null;
    const obsidianLib = getObsidianModule();
    const view = obsidianLib ? app.workspace.getActiveViewOfType(obsidianLib.MarkdownView) : null;
    const editor = view?.editor;
    if (!editor || view.getMode?.() === "preview" || !view.contentEl?.contains?.(target)) return null;
    return editor;
};

/**
 * 本文を書き換えるキーか（文字・Enter・Backspace・Delete・Tab、日本語入力の開始、切り取り・貼り付け）。
 * 取り消し（Cmd/Ctrl+Z）や移動のキーは含めない。
 **/
const isListEditingKey = (event) => {
    if (event.isComposing) return false;
    if (event.keyCode === 229) return true;
    if (event.ctrlKey || event.metaKey) {
        return !event.altKey && ["v", "x"].includes(String(event.key).toLowerCase());
    }
    if (event.altKey) return false;
    return String(event.key).length === 1 || ["Enter", "Backspace", "Delete", "Tab"].includes(event.key);
};

/**
 * カーソルの行が、Obsidian が字下げを読み違えるリストの中なら、Obsidian が番号を振り直す前に字下げをそろえる。
 * 直したら true。
 **/
const fixListIndentAtCursor = (editor) => {
    const line = editor.getCursor?.("head")?.line ?? editor.listSelections?.()?.[0]?.head?.line;
    if (typeof line !== "number") return false;
    const lineText = editor.getLine(line);
    // リストの項目でも、字下げした行でもなければ、ノート全体を読まずにここで止める
    if (!parseListItemLine(lineText) && !/^[ \t]/.test(lineText)) return false;
    const { tabSize, indentUnit } = getEditorIndentSettings();
    const edits = computeListIndentFixEdits(editor.getValue().split("\n"), { tabSize, indentUnit, fromLine: line, toLine: line });
    if (!edits.length) return false;
    applyLineEditsToEditor(editor, edits);
    return true;
};

/**
 * キー入力を受け取る（document のキャプチャ段階。CodeMirror と Obsidian のリスト編集より先）。
 * 1. 本文を書き換えるキーなら、カーソルのあるリストの字下げを先にそろえる（Obsidian の番号の振り直しで崩れないように）。
 * 2. Shift+Tab・空の項目での Enter で番号付きの項目の下の階層から戻るときは、続きの番号にする。
 **/
const handleOrderedListKey = (event) => {
    if (event.defaultPrevented) return;
    const editor = getListEditorForEvent(event);
    if (!editor) return;

    if (isListEditingKey(event)) fixListIndentAtCursor(editor);

    if (event.isComposing || event.keyCode === 229) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const isShiftTab = event.key === "Tab" && event.shiftKey;
    const isEnter = event.key === "Enter" && !event.shiftKey;
    if (!isShiftTab && !isEnter) return;
    if (isEnter && app.vault?.getConfig?.("smartIndentList") === false) return;

    const selections = editor.listSelections?.() ?? [];
    if (selections.length !== 1) return;
    const { anchor, head } = selections[0];
    if (anchor.line !== head.line || anchor.ch !== head.ch) return;
    // 項目でない行は、ノート全体を読まずにここで止める
    if (!parseListItemLine(editor.getLine(head.line))) return;

    const { tabSize } = getEditorIndentSettings();
    const lines = editor.getValue().split("\n");
    const edit = computeOrderedListOutdentEdit(lines, head.line, head.ch, isEnter ? "enter" : "shift-tab", { tabSize });
    if (!edit) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    applyLineEditsToEditor(editor, edit.changes, edit.cursor);
};

/**
 * 文章（text/plain だけ。ChatGPT などのコピーボタン）の貼り付けで、リストの字下げが Obsidian の読み違える幅なら、
 * タブにそろえてから貼り付ける。HTML を含む貼り付けは Obsidian の変換（字下げは空白4個）に任せる。
 **/
const handleOrderedListPaste = (event) => {
    if (event.defaultPrevented) return;
    const data = event.clipboardData;
    if (!data || data.files?.length || data.getData("text/html")) return;
    const text = data.getData("text/plain");
    if (!text || !/\n/.test(text)) return;
    const editor = getListEditorForEvent(event);
    if (!editor) return;

    const { tabSize, indentUnit } = getEditorIndentSettings();
    const fixed = normalizePastedListText(text, { tabSize, indentUnit });
    if (fixed === text) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    editor.replaceSelection(fixed.replace(/\r\n/g, "\n"));
};

/**
 * コマンド「番号付きリストの番号を振り直す」。ノート全体（選択範囲があればその行だけ）の番号を振り直し、
 * 字下げを Obsidian の設定（タブ / 空白）にそろえる。
 **/
const renumberOrderedListsInEditor = (editor) => {
    const { tabSize, indentUnit } = getEditorIndentSettings();
    const lines = editor.getValue().split("\n");
    let edits = computeListRenumberEdits(lines, { tabSize, indentUnit });
    if (editor.somethingSelected?.()) {
        const from = editor.getCursor("from").line;
        const to = editor.getCursor("to").line;
        edits = edits.filter(({ line }) => line >= from && line <= to);
    }
    if (!edits.length) {
        new Notice("番号付きリストに直すところはありません");
        return;
    }
    applyLineEditsToEditor(editor, edits);
    new Notice(`番号付きリストの ${edits.length} 行を直しました`);
};

registerDocumentListener("_customOrderedListKeyListener", "keydown", handleOrderedListKey);
registerDocumentListener("_customOrderedListPasteListener", "paste", handleOrderedListPaste);

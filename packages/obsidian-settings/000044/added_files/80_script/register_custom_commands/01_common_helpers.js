// =============================================================================
// 共通ヘルパー（Obsidianモジュール取得、Menu クラス、今日のフォルダ、起動時の当て直し、リスナー登録、メニュー項目の並べ替え）
// =============================================================================

/**
 * Obsidian のモジュール（Modal, Notice, TFile, MarkdownView などのクラス）を取得する。
 * require("obsidian") を使えない環境では、Templater が保持するモジュール、tp.obsidian、
 * window.obsidian の順に探す。見つからない場合は null / undefined を返すため、呼び出し側で確認する。
 **/
const getObsidianModule = () => {
    try {
        return require("obsidian");
    } catch {
        return app.plugins?.plugins?.["templater-obsidian"]?.obsidian
            || (typeof tp !== "undefined" ? tp.obsidian : null)
            || (typeof window !== "undefined" ? window.obsidian : null);
    }
};

// Obsidianモジュールから、このスクリプト全体で使うクラスを取得
const obsidianLib = getObsidianModule();
const Modal = obsidianLib?.Modal || class {};
const Setting = obsidianLib?.Setting;
const Notice = obsidianLib?.Notice || (typeof window !== 'undefined' && window.Notice) || (typeof global !== 'undefined' && global.Notice) || class {};

/**
 * 右クリックメニューを作るための Menu クラスを返す（取得できない環境では null）。
 **/
const getMenuClass = () =>
    tp?.obsidian?.Menu || window?.obsidian?.Menu || (typeof Menu !== "undefined" ? Menu : null);

/**
 * 今日のフォルダ（01_data/YYYY/MM/DD）の、保管庫内のパスを返す。
 **/
const getTodayFolderPath = (now = new Date()) => {
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    return `01_data/${yyyy}/${mm}/${dd}`;
};

/**
 * 関数をすぐ実行し、指定したミリ秒後にも実行し直す。
 * 他のプラグインの読み込みやコマンドの登録が、このスクリプトの実行より後になる場合に備えて、
 * パッチを当て直すために使う（渡す関数は、何度呼んでも二重に当たらない作りにしておく）。
 * @param {() => void} fn
 * @param {number[]} delays 実行し直すまでの時間（ms）
 **/
const runNowAndAgainLater = (fn, delays) => {
    fn();
    delays.forEach((delay) => setTimeout(fn, delay));
};

/**
 * document へグローバルリスナーを登録する（キャプチャ段階）。
 * 登録したハンドラを window[key] に保持し、このスクリプトを再実行したときは前回のハンドラを
 * 解除してから登録し直すため、同じ処理が二重に動かない。
 * @param {string} key ハンドラを保持する window のプロパティ名（_custom… で始める）
 * @param {string|string[]} types イベント名（複数指定可）
 * @param {(event: Event) => void} handler
 **/
const registerDocumentListener = (key, types, handler) => {
    const eventTypes = Array.isArray(types) ? types : [types];
    const previous = window[key];
    if (previous) eventTypes.forEach((type) => document.removeEventListener(type, previous, true));
    window[key] = handler;
    eventTypes.forEach((type) => document.addEventListener(type, handler, true));
};

/**
 * Obsidian のワークスペースイベント（file-menu, editor-menu, file-open, tag-menu など）へ登録する。
 * registerDocumentListener と同じく、再実行時は前回のハンドラを解除してから登録し直す。
 **/
const registerWorkspaceEvent = (key, name, handler) => {
    if (window[key]) app.workspace.off(name, window[key]);
    window[key] = handler;
    app.workspace.on(name, handler);
};

/**
 * Obsidian の保管庫イベント（modify, rename など）へ登録する。
 * registerWorkspaceEvent と同じく、再実行時は前回のハンドラを解除してから登録し直す。
 **/
const registerVaultEvent = (key, name, handler) => {
    if (window[key]) app.vault.off(name, window[key]);
    window[key] = handler;
    app.vault.on(name, handler);
};

/**
 * メニューの描画後に、指定した文言を含む項目をメニューの先頭へ移動する。
 * 配列の順に1つずつ先頭へ移動するため、配列の後ろに書いた項目ほど上に並ぶ。
 * 項目の検索は移動を始める前の並びに対して行い、同じ文言を含む項目が複数ある場合は最初のものを対象にする。
 * （Obsidian の Menu には項目の位置を指定するAPIが無いため、表示文言でDOM要素を探している）
 **/
const prependMenuItemsByText = (menu, titles) => {
    if (!menu.dom) return;
    const items = Array.from(menu.dom.querySelectorAll(".menu-item"));
    titles.forEach((title) => {
        const item = items.find((el) => el.textContent.includes(title));
        if (item) menu.dom.prepend(item);
    });
};

/**
 * ネイティブメニュー（macOS 標準のメニュー）向けに、メニュー項目の並びを書き換える。
 * ネイティブメニューは表示時に menu.items から作られ、DOM の並べ替えは反映されないため、
 * 項目の配列とセクションを直接並べ替える。結果の並びは DOM 版（prependMenuItemsByText /
 * insertAfterRenameOrPrepend）と同じになる。
 * @param {object} menu Obsidian の Menu
 * @param {{prepend?: string[], afterRename?: string[]}} operation
 *   prepend: 先頭へ移動する項目の文言（後ろに書いた項目ほど上に並ぶ）
 *   afterRename: 「名前を変更」の直後へ移動する項目の文言（無ければ先頭へ移動）
 **/
const reorderNativeMenuItems = (menu, operation) => {
    if (!Array.isArray(menu?.items)) return;
    // ※ ここで menu.sort() は呼ばない。表示前に呼ぶと、Obsidian 標準の項目（サブメニュー化される
    //    セクションなど）の並びが変わってしまう（実機で確認）。
    const isMenuItem = (item) => Boolean(item?.titleEl);
    const getTitle = (item) => item.titleEl.textContent || "";
    // 文言が完全に一致する項目を優先し、無ければ文言を含む最初の項目を対象にする。
    const findItem = (items, title) =>
        items.find((item) => getTitle(item) === title) || items.find((item) => getTitle(item).includes(title));
    // 表示時は「セクションの並び順 → 配列内の順」で並ぶ（セクションなしの項目は末尾）。
    // 最初に表示されるセクションへ入れ、配列の先頭へ動かすと、メニューの一番上に並ぶ。
    const getTopSection = () => {
        if (Array.isArray(menu.sections) && menu.sections.length > 0) return menu.sections[0];
        return menu.items.find((item) => isMenuItem(item) && item.section)?.section || "";
    };
    const moveToTop = (target) => {
        const index = menu.items.indexOf(target);
        if (index < 0) return;
        const topSection = getTopSection();
        menu.items.splice(index, 1);
        menu.items.unshift(target);
        target.section = topSection;
    };

    if (Array.isArray(operation.prepend)) {
        const snapshot = menu.items.filter(isMenuItem);
        operation.prepend
            .map((title) => findItem(snapshot, title))
            .filter(Boolean)
            .forEach(moveToTop);
    }

    (operation.afterRename || []).forEach((title) => {
        const snapshot = menu.items.filter(isMenuItem);
        const target = findItem(snapshot, title);
        if (!target) return;
        const rename = snapshot.find((item) => getTitle(item).includes("Rename") || getTitle(item).includes("名前を変更"));
        if (!rename || rename === target) {
            moveToTop(target);
            return;
        }
        menu.items.splice(menu.items.indexOf(target), 1);
        menu.items.splice(menu.items.indexOf(rename) + 1, 0, target);
        target.section = rename.section;
    });
};

// ネイティブメニュー向けの並べ替えを、メニューが表示される直前まで貯めておく場所
const pendingNativeMenuReorders = new WeakMap();

/**
 * 追加したメニュー項目の並べ替えを予約する。
 * - DOM で描画されるメニュー: 描画を待つため delay ミリ秒後に DOM を並べ替える。
 * - ネイティブメニュー: 表示と同時に項目が確定するため、flushNativeMenuReorders が呼ばれた時点で
 *   delay の小さい順（DOM 版でタイマーが発火する順）にまとめて並べ替える。
 **/
const reorderMenuItemsLater = (menu, delay, operation) => {
    if (menu?.useNativeMenu && Array.isArray(menu.items)) {
        const queue = pendingNativeMenuReorders.get(menu) || [];
        queue.push({ delay, operation });
        pendingNativeMenuReorders.set(menu, queue);
        return;
    }
    setTimeout(() => {
        if (Array.isArray(operation.prepend)) prependMenuItemsByText(menu, operation.prepend);
        (operation.afterRename || []).forEach((title) => insertAfterRenameOrPrepend(menu, title));
    }, delay);
};

/**
 * 予約済みのネイティブメニュー向けの並べ替えを実行する。メニューを表示する直前（イベントハンドラの最後）に呼ぶ。
 **/
const flushNativeMenuReorders = (menu) => {
    const queue = menu ? pendingNativeMenuReorders.get(menu) : null;
    if (!queue) return;
    pendingNativeMenuReorders.delete(menu);
    try {
        // Array.prototype.sort は安定ソートのため、同じ delay の予約は登録順のまま実行される。
        queue.slice().sort((a, b) => a.delay - b.delay).forEach(({ operation }) => reorderNativeMenuItems(menu, operation));
    } catch (error) {
        console.warn("Failed to reorder native menu items:", error);
    }
};

/**
 * メニューへ項目を追加するイベントハンドラ（file-menu / editor-menu / tag-menu）を包み、
 * ハンドラの終了時にネイティブメニュー向けの並べ替えを実行する。
 **/
const withNativeMenuReorder = (handler) => (menu, ...args) => {
    try {
        return handler(menu, ...args);
    } finally {
        flushNativeMenuReorders(menu);
    }
};

/**
 * 修飾キーなしで、指定した英字のキーが押されたか。
 * 日本語入力がオンのときは key が "Process" になるため、物理キー（code）で判定する。変換中は対象外。
 **/
const isPlainLetterKey = (e, letter) => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return false;
    if (e.key?.toLowerCase() === letter.toLowerCase()) return true;
    return e.key === "Process" && e.code === `Key${letter.toUpperCase()}`;
};

// メニューごとの、キーを割り当てた項目（{ item, letter } の配列）
const menuItemKeys = new WeakMap();

/**
 * Mac の標準メニュー（ネイティブメニュー）の項目に、割り当てたキーを付ける。
 * 標準メニューが開いている間は、画面側（menu.scope）にキーが届かないため、Electron のメニュー項目の accelerator を使う。
 * Obsidian の Menu には accelerator を渡す方法が無いので、このメニューを表示する間だけ buildFromTemplate を差し替える。
 **/
const addKeysToNativeMenu = (menu) => {
    const showAtPosition = menu.showAtPosition;
    menu.showAtPosition = function (position, doc) {
        const win = (doc || activeDocument)?.win || window;
        const nativeMenu = win.electron?.remote?.Menu;
        if (!nativeMenu) return showAtPosition.call(this, position, doc);
        const buildFromTemplate = nativeMenu.buildFromTemplate;
        nativeMenu.buildFromTemplate = (template) => {
            template.forEach((entry) => {
                const assigned = menuItemKeys.get(menu).find(({ item }) => entry.label && item.titleEl?.textContent === entry.label);
                if (assigned) entry.accelerator = assigned.letter;
            });
            return buildFromTemplate.call(nativeMenu, template);
        };
        try {
            return showAtPosition.call(this, position, doc);
        } finally {
            nativeMenu.buildFromTemplate = buildFromTemplate;
        }
    };
};

/**
 * メニューが出ている間だけ効くキー（修飾キーなしの英字1文字）を、項目に割り当てる。
 * @param {object} menu Obsidian の Menu
 * @param {object} item 割り当てる項目（MenuItem）
 * @param {string} letter 英大文字1文字
 * @param {() => void} action 項目をクリックしたときと同じ処理
 **/
const assignMenuItemKey = (menu, item, letter, action) => {
    if (!menuItemKeys.has(menu)) {
        menuItemKeys.set(menu, []);
        if (menu.useNativeMenu) addKeysToNativeMenu(menu);
    }
    menuItemKeys.get(menu).push({ item, letter });

    // Obsidian が描くメニューは、開いている間だけ menu.scope がキーを受け取る。
    // 日本語入力がオンのキー（"Process"）も受け取れるよう、キーを指定せずに登録して自分で判定する。
    menu.scope?.register?.(null, null, (e) => {
        if (item.disabled || !isPlainLetterKey(e, letter)) return undefined;
        // 日本語入力の変換は preventDefault で止まらず、本文に文字が入るため、フォーカスを外す
        if (e.key === "Process" || e.keyCode === 229) e.target?.ownerDocument?.activeElement?.blur?.();
        menu.hide();
        action();
        return false;
    });
};

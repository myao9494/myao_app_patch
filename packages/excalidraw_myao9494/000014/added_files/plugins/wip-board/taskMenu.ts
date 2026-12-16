/**
 * 右クリックメニューに WIP ボードの項目を足す（Excalidraw 標準のメニューの中に差し込む）
 *
 * - 「タスクに切り替え」: メモの付箋を選んでいるとき（useTaskShortcut.ts）
 * - 「タスクの編集」「関連タスクを強調」: Redmine とつながったタスクを 1 枚だけ選んでいるとき（useTaskEditMenu.ts。未登録のタスクには出さない）
 *
 * Excalidraw 0.18 には右クリックメニューに項目を足す公式の仕組みがないので、メニュー（ul.context-menu）が
 * 開いたのを見張り、標準の項目と同じ形（li > button.context-menu-item）の項目をいちばん上に差し込む
 * （WIP の項目がいくつかあれば、足した順に並べ、その下に区切り線を 1 本だけ引く）。
 * 本体のコードは変えない。Excalidraw の形が変わって差し込めなくなっても、項目が出ないだけで図面には影響しない
 * （E2E で確かめている）。Excalidraw に依存しない（テストで読めるように）。
 */
export const MENU_ITEM_TEST_ID = 'wip-convert-to-task';
export const EDIT_MENU_ITEM_TEST_ID = 'wip-edit-task';
export const RELATED_MENU_ITEM_TEST_ID = 'wip-related-task';
/** 足した項目の印（data-wip-menu-item） */
const MARK = 'wipMenuItem';
const MARK_SELECTOR = '[data-wip-menu-item]';

export interface MenuItemSpec {
  testId: string;
  label: string;
  /** 右に出すキー（なければ空） */
  shortcut?: string;
  onSelect: () => void;
}

/** WIP の項目を足す。足したら true（同じ項目は二重に足さない） */
export const addMenuItem = (menu: HTMLElement, spec: MenuItemSpec): boolean => {
  if (menu.querySelector(`[data-testid="${spec.testId}"]`)) return false;

  const item = document.createElement('li');
  item.dataset.testid = spec.testId;
  item.dataset[MARK] = '1';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'context-menu-item';
  const text = document.createElement('div');
  text.className = 'context-menu-item__label';
  text.textContent = spec.label;
  const shortcut = document.createElement('kbd');
  shortcut.className = 'context-menu-item__shortcut';
  shortcut.textContent = spec.shortcut ?? '';
  button.append(text, shortcut);
  item.appendChild(button);
  item.addEventListener('click', (event) => {
    event.stopPropagation();
    spec.onSelect();
  });

  const ours = menu.querySelectorAll<HTMLElement>(MARK_SELECTOR);
  if (ours.length) {
    ours[ours.length - 1].after(item);
  } else {
    const separator = document.createElement('hr');
    separator.className = 'context-menu-item-separator';
    menu.prepend(item, separator);
  }
  return true;
};

/** 「タスクに切り替え」を足す（Shift+N と同じ動き）。足したら true */
export const injectMenuItem = (menu: HTMLElement, label: string, onSelect: () => void): boolean =>
  addMenuItem(menu, { testId: MENU_ITEM_TEST_ID, label, shortcut: 'Shift+N', onSelect });

/** 右クリックメニュー（.context-menu）が開いたら onOpen を呼ぶ。戻り値で見張りをやめる */
export const watchContextMenu = (root: Node, onOpen: (menu: HTMLElement) => void): (() => void) => {
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of Array.from(record.addedNodes)) {
        if (!(node instanceof HTMLElement)) continue;
        const menu = node.matches('.context-menu') ? node : node.querySelector<HTMLElement>('.context-menu');
        if (menu) onOpen(menu);
      }
    }
  });
  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
};

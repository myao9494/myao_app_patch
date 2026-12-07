/**
 * 右クリックメニューに「タスクに切り替え」を足す（Excalidraw 標準のメニューの中に差し込む）
 *
 * Excalidraw 0.18 には右クリックメニューに項目を足す公式の仕組みがないので、メニュー（ul.context-menu）が
 * 開いたのを見張り、標準の項目と同じ形（li > button.context-menu-item）の項目をいちばん上に差し込む。
 * 本体のコードは変えない。Excalidraw の形が変わって差し込めなくなっても、項目が出ないだけで図面には影響しない
 * （E2E で確かめている）。Excalidraw に依存しない（テストで読めるように）。
 */
export const MENU_ITEM_TEST_ID = 'wip-convert-to-task';
const MARK = 'wipTaskMenu';

/** メニューのいちばん上に項目と区切り線を足す。足したら true（同じメニューには二重に足さない） */
export const injectMenuItem = (menu: HTMLElement, label: string, onSelect: () => void): boolean => {
  if (menu.dataset[MARK]) return false;
  menu.dataset[MARK] = '1';

  const item = document.createElement('li');
  item.dataset.testid = MENU_ITEM_TEST_ID;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'context-menu-item';
  const text = document.createElement('div');
  text.className = 'context-menu-item__label';
  text.textContent = label;
  const shortcut = document.createElement('kbd');
  shortcut.className = 'context-menu-item__shortcut';
  shortcut.textContent = 'Shift+N';
  button.append(text, shortcut);
  item.appendChild(button);
  item.addEventListener('click', (event) => {
    event.stopPropagation();
    onSelect();
  });

  const separator = document.createElement('hr');
  separator.className = 'context-menu-item-separator';
  menu.prepend(item, separator);
  return true;
};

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

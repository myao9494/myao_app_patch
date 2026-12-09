/**
 * 右クリックメニューへの「タスクに切り替え」の差し込み（Excalidraw 標準のメニューの HTML に合わせる）
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { addMenuItem, EDIT_MENU_ITEM_TEST_ID, injectMenuItem, MENU_ITEM_TEST_ID, watchContextMenu } from './taskMenu';

/** Excalidraw 0.18 の右クリックメニューと同じ形 */
const excalidrawMenu = () => {
  const ul = document.createElement('ul');
  ul.className = 'context-menu';
  ul.innerHTML =
    '<li data-testid="cut"><button type="button" class="context-menu-item"><div class="context-menu-item__label">切り取り</div><kbd class="context-menu-item__shortcut">Ctrl+X</kbd></button></li>';
  return ul;
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('injectMenuItem', () => {
  it('メニューのいちばん上に、標準の項目と同じ形で項目と区切り線を足す', () => {
    const menu = excalidrawMenu();
    expect(injectMenuItem(menu, 'タスクに切り替え', () => {})).toBe(true);
    const first = menu.firstElementChild as HTMLElement;
    expect(first.tagName).toBe('LI');
    expect(first.dataset.testid).toBe(MENU_ITEM_TEST_ID);
    expect(first.querySelector('button.context-menu-item .context-menu-item__label')?.textContent).toBe('タスクに切り替え');
    expect(first.querySelector('kbd.context-menu-item__shortcut')?.textContent).toBe('Shift+N');
    expect(first.nextElementSibling?.className).toBe('context-menu-item-separator');
    expect(menu.querySelector('[data-testid="cut"]')).not.toBeNull(); // 標準の項目は残す
  });

  it('押すと onSelect を 1 回呼ぶ。同じメニューに二重には足さない', () => {
    const menu = excalidrawMenu();
    const onSelect = vi.fn();
    injectMenuItem(menu, 'タスクに切り替え', onSelect);
    expect(injectMenuItem(menu, 'タスクに切り替え', onSelect)).toBe(false);
    expect(menu.querySelectorAll(`[data-testid="${MENU_ITEM_TEST_ID}"]`)).toHaveLength(1);
    (menu.querySelector('button') as HTMLButtonElement).click();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('addMenuItem（WIP の項目をいくつか足す）', () => {
  it('2 つ目の項目は 1 つ目の下に足し、区切り線は 1 本だけ', () => {
    const menu = excalidrawMenu();
    injectMenuItem(menu, 'タスクに切り替え', () => {});
    expect(addMenuItem(menu, { testId: EDIT_MENU_ITEM_TEST_ID, label: 'タスクの編集', onSelect: () => {} })).toBe(true);
    const items = Array.from(menu.children) as HTMLElement[];
    expect(items.map((el) => el.dataset.testid ?? el.className)).toEqual([
      MENU_ITEM_TEST_ID,
      EDIT_MENU_ITEM_TEST_ID,
      'context-menu-item-separator',
      'cut',
    ]);
    // ショートカットのない項目は kbd を空にする（標準の項目と同じ形）
    expect(items[1].querySelector('kbd.context-menu-item__shortcut')?.textContent).toBe('');
  });

  it('「タスクの編集」だけのときも、いちばん上に区切り線付きで足す。同じ項目は二重に足さない', () => {
    const menu = excalidrawMenu();
    const onSelect = vi.fn();
    addMenuItem(menu, { testId: EDIT_MENU_ITEM_TEST_ID, label: 'タスクの編集', onSelect });
    expect(addMenuItem(menu, { testId: EDIT_MENU_ITEM_TEST_ID, label: 'タスクの編集', onSelect })).toBe(false);
    expect((menu.firstElementChild as HTMLElement).dataset.testid).toBe(EDIT_MENU_ITEM_TEST_ID);
    expect(menu.querySelectorAll('.context-menu-item-separator')).toHaveLength(1);
    (menu.querySelector(`[data-testid="${EDIT_MENU_ITEM_TEST_ID}"] button`) as HTMLButtonElement).click();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('watchContextMenu', () => {
  it('右クリックメニューが開いたら（.context-menu が現れたら）知らせる。止めたら知らせない', async () => {
    const onOpen = vi.fn();
    const stop = watchContextMenu(document.body, onOpen);
    const wrapper = document.createElement('div');
    wrapper.appendChild(excalidrawMenu());
    document.body.appendChild(wrapper);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].className).toBe('context-menu');

    stop();
    document.body.appendChild(excalidrawMenu());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('関係のない要素が増えても知らせない', async () => {
    const onOpen = vi.fn();
    const stop = watchContextMenu(document.body, onOpen);
    document.body.appendChild(document.createElement('div'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onOpen).not.toHaveBeenCalled();
    stop();
  });
});

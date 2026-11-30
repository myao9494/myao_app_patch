/** 検索語の履歴（VS Code の検索欄の ↑↓ と同じく、端では止まる） */
export const HISTORY_LIMIT = 50;

export class SearchHistory {
  items: string[];
  private cursor: number;

  constructor(items: string[] = []) {
    this.items = items.slice(-HISTORY_LIMIT);
    this.cursor = this.items.length;
  }

  add(value: string): void {
    if (!value) return;
    const index = this.items.indexOf(value);
    if (index >= 0) this.items.splice(index, 1);
    this.items.push(value);
    if (this.items.length > HISTORY_LIMIT) this.items.splice(0, this.items.length - HISTORY_LIMIT);
    this.cursor = this.items.length;
  }

  private sync(current: string): void {
    const index = this.items.lastIndexOf(current);
    if (index >= 0) this.cursor = index;
    else if (this.cursor > this.items.length) this.cursor = this.items.length;
  }

  previous(current: string): string | null {
    this.sync(current);
    if (this.cursor <= 0) return null;
    this.cursor--;
    return this.items[this.cursor];
  }

  next(current: string): string | null {
    this.sync(current);
    if (this.cursor >= this.items.length - 1) return null;
    this.cursor++;
    return this.items[this.cursor];
  }
}

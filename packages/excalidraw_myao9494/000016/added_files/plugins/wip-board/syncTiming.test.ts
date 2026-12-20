import { describe, expect, it } from 'vitest';
import { createStopwatch } from './syncTiming';

describe('同期の段階ごとの時間', () => {
  it('前の区切りからの時間を、段階の名前と並べて返す', () => {
    const times = [1000, 1250, 4250.4, 4300];
    const watch = createStopwatch(() => times.shift() as number);
    watch.lap('設定の読み込み');
    watch.lap('取得');
    watch.lap('計画');
    expect(watch.stages()).toEqual([
      { name: '設定の読み込み', ms: 250 },
      { name: '取得', ms: 3000 },
      { name: '計画', ms: 50 },
    ]);
  });

  it('合計も足す', () => {
    const times = [0, 100, 300];
    const watch = createStopwatch(() => times.shift() as number);
    watch.lap('a');
    watch.lap('b');
    expect(watch.withTotal()).toEqual([{ name: 'a', ms: 100 }, { name: 'b', ms: 200 }, { name: '合計', ms: 300 }]);
  });
});

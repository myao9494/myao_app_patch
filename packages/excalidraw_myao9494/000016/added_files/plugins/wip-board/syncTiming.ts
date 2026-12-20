/**
 * 同期の段階ごとの時間（画面の側）。サーバーの同期の時間のログ（logs/wip-sync.log）に送り、
 * Redmine を待った時間（サーバーが書く）と並べて、どこが遅いかを読めるようにする。
 */
export interface TimingStage {
  name: string;
  ms: number;
}

export const createStopwatch = (now: () => number = () => performance.now()) => {
  const started = now();
  let last = started;
  const laps: TimingStage[] = [];
  return {
    /** 前の区切りから今までを、name の段階として記録する */
    lap(name: string) {
      const at = now();
      laps.push({ name, ms: Math.round(at - last) });
      last = at;
    },
    stages: (): TimingStage[] => laps.slice(),
    /** 段階と、最初から最後の区切りまでの合計 */
    withTotal: (): TimingStage[] => [...laps, { name: '合計', ms: Math.round(last - started) }],
  };
};

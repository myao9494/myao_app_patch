/**
 * 工程の追加画面の「続けて追加する」の状態。
 * 最初はチェック済み。外したら、タブを閉じるまで外したままを覚えておく。
 */
let continueStepInsert = true;

export function getContinueStepInsert(): boolean {
  return continueStepInsert;
}

export function setContinueStepInsert(value: boolean) {
  continueStepInsert = value;
}

/** テスト用: 最初の状態（チェック済み）に戻す */
export function resetContinueStepInsert() {
  continueStepInsert = true;
}

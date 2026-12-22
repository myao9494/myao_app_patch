/**
 * ビルドし直したあとも開いたままのタブで、後から読み込む部品が見つからなかったときの処理。
 * ビルドすると部品のファイル名が変わるので、画面を読み込み直すと新しい版で開ける。
 * 書きかけの内容が黙って消えないよう、読み込み直す前に確かめる（同じ画面で聞くのは 1 回だけ）。
 * 部品を読み込めないと画面全体が消えて、画面の中のダイアログ（utils/dialogs.ts）は出せないので、ブラウザー標準の確認を使う。
 */
const MESSAGE =
  '画面の部品を読み込めませんでした。アプリが新しい版になったか、サーバーが止まっています。\n' +
  '画面を読み込み直しますか？（保存していない内容は消えます）';

let hasAsked = false;

/** アプリの起動時に 1 回だけ呼ぶ。Vite は、後から読み込む部品の失敗を vite:preloadError で知らせる */
export function installStaleTabReload(): void {
  window.addEventListener('vite:preloadError', () => {
    if (hasAsked) return;
    hasAsked = true;
    if (window.confirm(MESSAGE)) window.location.reload();
  });
}

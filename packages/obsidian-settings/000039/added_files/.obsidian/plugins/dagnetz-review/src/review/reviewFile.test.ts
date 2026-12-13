import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewDoc } from "./model";
import { fenceFor, formatReviewFile, joinFullPath, parseReviewFile, reviewPathFor } from "./reviewFile";

const doc: ReviewDoc = {
  notePath: "01_data/2026/12/12/株の戦略一覧.md",
  comments: [
    {
      id: "rv-1",
      kind: "text",
      status: "open",
      target: "大陽線ブレイクアウトは**効いている**。",
      comment: "根拠の件数を書いて。\n\n## これは見出しではない\n```js\nx\n```",
      reply: "",
      line: 12,
      heading: "# 結論",
      created: "2026-12-12 10:00:00",
    },
    {
      id: "rv-2",
      kind: "figure",
      status: "done",
      target: "![[図_株の戦略.excalidraw|1475]]",
      comment: "矢印の向きが逆",
      reply: "図を作り直した",
      line: 30,
      heading: "",
      created: "2026-12-12 10:05:00",
    },
  ],
};

test("レビューファイルのパスはノートのパスを .handoff/reviews の下に写す", () => {
  assert.equal(reviewPathFor("01_data/2026/12/12/a b.md"), ".handoff/reviews/01_data/2026/12/12/a b.review.md");
});

test("囲いは中身のバッククォートより長くする", () => {
  assert.equal(fenceFor("abc"), "```");
  assert.equal(fenceFor("a ```js``` b"), "````");
  assert.equal(fenceFor("``````"), "```````");
});

test("書き出して読み戻すと同じ中身になる（コメントの中の見出しやコードブロックもそのまま）", () => {
  const text = formatReviewFile(doc, "2026-12-12 10:10:00");
  const back = parseReviewFile(text, "x.md");
  assert.deepEqual(back, doc);
  assert.match(text, /^---\nnote: 01_data\/2026\/12\/12\/株の戦略一覧.md\n/);
  assert.match(text, /- 状態: 未対応/);
  assert.match(text, /- 場所: L12（# 結論）/);
  assert.match(text, /うち未対応 1件/);
});

test("AI が状態を書き換えて返答を足しても読み戻せる", () => {
  let text = formatReviewFile(doc, "2026-12-12 10:10:00");
  text = text.replace("- 状態: 未対応", "- 状態: 対応済み");
  text = text.replace(/(## 1[\s\S]*?コメント:\n````text[\s\S]*?\n````\n)/, "$1\nAIの返答:\n```text\n件数を足した\n```\n");
  const back = parseReviewFile(text, "x.md");
  assert.equal(back.comments[0].status, "done");
  assert.equal(back.comments[0].reply, "件数を足した");
  assert.equal(back.comments[0].comment, doc.comments[0].comment);
});

test("id か対象の無い項目は飛ばす。CRLF でも読める", () => {
  const text = "---\r\nnote: a.md\r\n---\r\n## 1\r\n- 状態: 未対応\r\n## 2\r\n- id: rv-x\r\n対象:\r\n```text\r\nabc\r\n```\r\n";
  const back = parseReviewFile(text, "fallback.md");
  assert.equal(back.notePath, "a.md");
  assert.equal(back.comments.length, 1);
  assert.equal(back.comments[0].target, "abc");
  assert.equal(back.comments[0].status, "open");
});

test("フルパスは保管庫のフォルダとつなぐ（Windows の形なら区切りを \\ に）", () => {
  assert.equal(joinFullPath("/Users/mine/vault", "01_data/a.md"), "/Users/mine/vault/01_data/a.md");
  assert.equal(joinFullPath("/Users/mine/vault/", ".handoff/reviews/a.review.md"), "/Users/mine/vault/.handoff/reviews/a.review.md");
  assert.equal(joinFullPath("C:\\Users\\me\\vault", "01_data/a.md"), "C:\\Users\\me\\vault\\01_data\\a.md");
  assert.equal(joinFullPath("", "01_data/a.md"), "01_data/a.md");
});

test("フルパスを渡すと、レビューファイルにノートとレビューファイルのフルパスを書く。読み戻しは保管庫からのパスのまま", () => {
  const text = formatReviewFile(doc, "2026-12-12 10:10:00", {
    note: "/Users/mine/vault/01_data/2026/12/12/株の戦略一覧.md",
    review: "/Users/mine/vault/.handoff/reviews/01_data/2026/12/12/株の戦略一覧.review.md",
  });
  assert.match(text, /^---\nnote: \/Users\/mine\/vault\/01_data\/2026\/12\/12\/株の戦略一覧.md\nreview: \/Users\/mine\/vault\/\.handoff\//);
  assert.match(text, /人がノート `\/Users\/mine\/vault\/01_data\/2026\/12\/12\/株の戦略一覧.md` を読んで/);
  const back = parseReviewFile(text, doc.notePath);
  assert.deepEqual(back.comments, doc.comments);
});

test("範囲のあるコメントは、範囲・画像・印付きの画像・切り出した画像を書き、範囲と画像の大きさを読み戻す", () => {
  const withRegion: ReviewDoc = {
    notePath: "01_data/2026/12/13/a.md",
    comments: [
      {
        ...doc.comments[1],
        id: "rv-r1",
        status: "open",
        target: "![[sample.png|300]]",
        reply: "",
        region: { shape: "rect", x: 12.3, y: 40, w: 20, h: 15.5 },
        image: { width: 1200, height: 800, bytes: 12345 },
      },
      { ...doc.comments[1], id: "rv-r2", target: "![[sample.png|300]]", reply: "", region: { shape: "pin", x: 50, y: 20, w: 0, h: 0 } },
    ],
  };
  const text = formatReviewFile(withRegion, "2026-12-13 10:00:00", {
    note: "/v/01_data/2026/12/13/a.md",
    review: "/v/.handoff/reviews/01_data/2026/12/13/a.review.md",
    base: "/v",
    images: { "rv-r1": "01_data/2026/12/13/sample.png", "rv-r2": "01_data/2026/12/13/sample.png" },
  });
  assert.match(text, /- 範囲: 四角 x=12\.3% y=40% w=20% h=15\.5%/);
  assert.match(text, /- 範囲: ピン x=50% y=20%/);
  assert.match(text, /- 画像: \/v\/01_data\/2026\/12\/13\/sample\.png（1200×800px、12345バイト）/);
  assert.match(text, /- 印付きの画像: \/v\/\.handoff\/reviews\/01_data\/2026\/12\/13\/a\.review-images\/sample_印\.png/);
  assert.match(text, /- 切り出した画像: \/v\/\.handoff\/reviews\/01_data\/2026\/12\/13\/a\.review-images\/rv-r1\.png/);
  assert.match(text, /「印付きの画像」/);
  const back = parseReviewFile(text, withRegion.notePath);
  assert.deepEqual(back.comments, withRegion.comments);
});

test("範囲の無いレビューには、範囲の説明を書かない", () => {
  const text = formatReviewFile(doc, "2026-12-12 10:10:00");
  assert.doesNotMatch(text, /印付きの画像/);
});

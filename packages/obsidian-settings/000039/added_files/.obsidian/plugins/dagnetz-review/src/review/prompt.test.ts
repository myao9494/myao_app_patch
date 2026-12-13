import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAiPrompt } from "./prompt";

test("依頼文はレビューファイルとノートのパスを含む", () => {
  const p = buildAiPrompt({ notePath: "a.md", reviewPath: ".handoff/reviews/a.review.md" });
  assert.match(p, /`\.handoff\/reviews\/a\.review\.md`/);
  assert.match(p, /`a\.md`/);
  const withText = buildAiPrompt({ notePath: "a.md", reviewPath: "r.md", reviewText: "本文" });
  assert.ok(withText.endsWith("本文"));
});

test("図の範囲のコメントがあれば、開く画像のフルパスと、開けないときの頼み方を足す", () => {
  const images = { marked: ["/v/.handoff/reviews/a.review-images/s_印.png"], crops: [{ n: 2, path: "/v/.handoff/reviews/a.review-images/rv-1.png" }] };
  const p = buildAiPrompt({ notePath: "/v/a.md", reviewPath: "/v/.handoff/reviews/a.review.md", images });
  assert.match(p, /次の画像を開いて、どこの指摘かを見てから直して/);
  assert.match(p, /- 印付きの画像: `\/v\/\.handoff\/reviews\/a\.review-images\/s_印\.png`/);
  assert.match(p, /- 2 の切り出し: `\/v\/\.handoff\/reviews\/a\.review-images\/rv-1\.png`/);
  assert.match(p, /画像を添付するよう人に頼んで/);
  // 全文つきでも、画像の一覧は全文の前に置く
  const withText = buildAiPrompt({ notePath: "/v/a.md", reviewPath: "r.md", reviewText: "本文", images });
  assert.ok(withText.indexOf("印付きの画像") < withText.indexOf("本文"));
  // 画像が無ければ足さない
  assert.doesNotMatch(buildAiPrompt({ notePath: "a.md", reviewPath: "r.md", images: { marked: [], crops: [] } }), /画像/);
});

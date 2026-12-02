/**
 * HTML出力（report/standaloneReport.js）と表示範囲計算（report/reportGeometry.js）の単体テスト。
 * - 自己完結HTMLに埋め込む文字列は必ずエスケープする
 * - 出力領域（crop）と表示範囲は画像に対する % で計算する
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  effectiveMemoStageSize,
  normalizeReportCrop,
  normalizeReportView,
  reportViewportGeometry,
  reportViewportSize,
  reportVisibleCrop,
} from "../src/report/reportGeometry.js";
import { buildTextReportSection, gitReportFilename, groupOpenComments, reportLineHtml, reviewSummary } from "../src/report/standaloneReport.js";
import { escapeHtml } from "../src/lib/util.js";

test("reportViewportSize: 実測した枠があれば、カードサイズではなく枠で表示範囲を計算する", () => {
  const imageSize = { width: 1600, height: 1000 };
  const view = normalizeReportView({ centerX: 50, centerY: 50, zoom: 200, cardWidth: 900, cardHeight: 420, stageWidth: 788, stageHeight: 418 });
  assert.deepEqual(reportViewportSize(view), { width: 788, height: 418 });
  assert.deepEqual(
    reportVisibleCrop(imageSize, reportViewportSize(view), view),
    reportVisibleCrop(imageSize, { width: 788, height: 418 }, view),
  );

  const unseen = normalizeReportView({ cardWidth: 900, cardHeight: 420 });
  assert.deepEqual(reportViewportSize(unseen), { width: 900, height: 420 });
});

test("escapeHtml: HTMLの特殊文字をすべてエスケープする", () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  assert.equal(escapeHtml(null), "");
});

test("reportLineHtml: 変更箇所だけ mark で囲み、内容はエスケープする", () => {
  const row = { kind: "replace", old_segments: [{ text: "a<b", changed: false }, { text: "c", changed: true }] };
  assert.equal(reportLineHtml(row, "old"), "a&lt;b<mark>c</mark>");
  assert.equal(reportLineHtml({ kind: "insert", new: "<x>" }, "new"), "<mark>&lt;x&gt;</mark>");
  assert.equal(reportLineHtml({ kind: "equal", old: "same" }, "old"), "same");
});

test("buildTextReportSection: パスとメモをエスケープし、行を左右セルとして出力する", () => {
  const html = buildTextReportSection({
    file: { path: "<evil>.md", head_path: "old.md", change_type: "modified" },
    data: { rows: [{ kind: "replace", old_number: 1, new_number: 1, old: "a", new: "b" }] },
    memo: "line1\n<script>",
  });
  assert.ok(html.includes("&lt;evil&gt;.md"));
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("line1<br>&lt;script&gt;"));
  assert.equal((html.match(/class="code-cell/g) ?? []).length, 2);
});

test("buildTextReportSection: 書式だけの違いの行は変更の色を付けない", () => {
  const html = buildTextReportSection({
    file: { path: "a.md", head_path: "a.md", change_type: "modified" },
    data: { rows: [
      { kind: "format", old_number: 1, new_number: 1, old: "* a", new: "- a" },
      { kind: "format", old_number: null, new_number: "A", old: null, new: "" },
    ] },
    memo: "",
  });
  assert.equal((html.match(/class="code-cell format"/g) ?? []).length, 4);
  assert.ok(!html.includes("removed") && !html.includes("added"));
});

test("buildTextReportSection: 行コメントを場所・行の内容・本文・状態つきで出力する（エスケープする）", () => {
  const html = buildTextReportSection({
    file: { path: "a.md", head_path: "a.md", change_type: "modified" },
    data: { rows: [] },
    memo: "",
    lineComments: [
      { id: "1", side: "new", index: 2, lineText: "- 寸法 <120>", text: "図面と一致？" },
      { id: "2", side: "old", index: 0, lineText: "古い", text: "済", status: "resolved" },
    ],
  });
  assert.ok(html.includes("行コメント"));
  assert.ok(html.includes("変更後のファイル 3行目") && html.includes("変更前のファイル 1行目"));
  assert.ok(html.includes("- 寸法 &lt;120&gt;"));
  assert.ok(html.includes("図面と一致？"));
  assert.equal((html.match(/解決済み/g) ?? []).length, 1);
});

test("reviewSummary: 確認済みはファイル単位、コメントは未解決と解決済みに分けて数える", () => {
  const summary = reviewSummary([
    { file: { path: "a.md" }, reviewed: true, lineComments: [
      { id: "1", side: "new", index: 4, lineText: "x", text: "要確認" },
      { id: "2", side: "new", index: 5, lineText: "y", text: "済", status: "resolved" },
    ] },
    // 同じファイルのサブ項目（埋め込み図）は1ファイルとして数える
    { file: { path: "a.md", display_path: "a.md / Excalidraw" }, imageMemo: { notes: [{ id: "n", text: "図の矢印" }], stickies: [{ id: "s", text: "付箋", status: "resolved" }] } },
    { file: { path: "b.png" }, reviewed: false, imageMemo: null },
  ]);
  assert.equal(summary.files, 2);
  assert.equal(summary.reviewed, 1);
  assert.equal(summary.resolved, 2);
  assert.deepEqual(summary.open.map((item) => [item.entryIndex, item.path, item.place, item.text]), [
    [0, "a.md", "変更後のファイル 5行目", "要確認"],
    [1, "a.md / Excalidraw", "画像メモ", "図の矢印"],
  ]);
});

test("reviewSummary: 未確認のファイルを並べ、行の内容が変わった行コメントはそうと示し、コメントはファイルごとにまとめる", () => {
  const rows = [{ kind: "replace", old: "a", new: "150MB", old_index: 0, new_index: 0 }];
  const summary = reviewSummary([
    { file: { path: "a.md" }, reviewed: false, data: { rows }, lineComments: [{ id: "1", side: "new", index: 0, lineText: "200MB", text: "上限は？" }] },
    { file: { path: "b.png" }, reviewed: true, imageMemo: { notes: [{ id: "n1", text: "x" }, { id: "n2", text: "y" }] } },
    { file: { path: "c.step" }, reviewed: true, threeComments: [{ id: "t1", text: "長さ" }, { id: "t2", text: "済", status: "resolved" }] },
  ]);
  assert.deepEqual(summary.unreviewed, [{ path: "a.md", entryIndex: 0 }]);
  assert.equal(summary.open[0].place, "変更後のファイル 1行目（行の内容が変わりました）");
  assert.deepEqual(groupOpenComments(summary.open).map((group) => [group.path, group.items.length]), [["a.md", 1], ["b.png", 2], ["c.step", 1]]);
  assert.equal(summary.open.at(-1).place, "3Dのコメント");
  assert.equal(summary.resolved, 1);
});

test("buildTextReportSection: 行の内容が変わった行コメントに印を付ける", () => {
  const html = buildTextReportSection({
    file: { path: "a.md", head_path: "a.md", change_type: "modified" },
    data: { rows: [{ kind: "replace", old: "a", new: "150MB", old_index: 0, new_index: 0 }] },
    memo: "",
    lineComments: [{ id: "1", side: "new", index: 0, lineText: "200MB", text: "上限は？" }],
  });
  assert.ok(html.includes("行の内容が変わりました"));
});

test("buildTextReportSection: 節へのリンク先の id と確認済みの印を付ける", () => {
  const html = buildTextReportSection({ file: { path: "a.md", head_path: "a.md", change_type: "modified" }, data: { rows: [] }, memo: "", reviewed: true }, 3);
  assert.ok(html.startsWith('<section id="entry-3">'));
  assert.ok(html.includes("確認済み"));
});

test("gitReportFilename: Markdown起点はノート名、通常はリポジトリ名と日付", () => {
  assert.equal(gitReportFilename({ source_markdown: "C:\\vault\\設計メモ.md" }), "設計メモ_変更差分レポート.html");
  assert.match(gitReportFilename({ repo_root: "/work/my-repo" }), /^my-repo-diff-\d{8}\.html$/);
});

test("normalizeReportCrop: 範囲外を補正し、不正な値は null", () => {
  assert.equal(normalizeReportCrop(null), null);
  assert.deepEqual(normalizeReportCrop({ x: 99, y: -5, width: 50, height: 1 }), { x: 98, y: 0, width: 2, height: 2 });
});

test("reportViewportGeometry / reportVisibleCrop: 倍率100%では画像全体が表示範囲になる", () => {
  const view = normalizeReportView({ centerX: 50, centerY: 50, zoom: 100, cardWidth: 500, cardHeight: 250 });
  const imageSize = { width: 1000, height: 500 };
  const viewport = { width: 500, height: 250 };
  const geometry = reportViewportGeometry(imageSize, viewport, view);
  assert.deepEqual({ width: geometry.width, height: geometry.height, left: geometry.left, top: geometry.top }, {
    width: 500, height: 250, left: 0, top: 0,
  });
  assert.deepEqual(reportVisibleCrop(imageSize, viewport, view), { x: 0, y: 0, width: 100, height: 100 });
});

test("reportVisibleCrop: 倍率200%・中心を左上寄りにすると左上1/4付近を切り出す", () => {
  const view = normalizeReportView({ centerX: 25, centerY: 25, zoom: 200, cardWidth: 500, cardHeight: 250 });
  assert.deepEqual(reportVisibleCrop({ width: 1000, height: 500 }, { width: 500, height: 250 }, view), {
    x: 0, y: 0, width: 50, height: 50,
  });
});

test("effectiveMemoStageSize: 新形式は画像倍率を掛け、旧形式は妥当な寸法だけ使う", () => {
  assert.deepEqual(
    effectiveMemoStageSize({ stageSize: { width: 800, height: 600 }, memoGeometryVersion: 2, memoImageScale: 50 }),
    { width: 400, height: 300 },
  );
  assert.deepEqual(effectiveMemoStageSize({ stageSize: { width: 900, height: 600 } }), { width: 900, height: 600 });
  assert.equal(effectiveMemoStageSize({ stageSize: { width: 3000, height: 600 } }), null);
  assert.equal(effectiveMemoStageSize(null), null);
});

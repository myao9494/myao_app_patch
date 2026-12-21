/**
 * 追加の検索対象（Outlook・OneNote・Everything など）を DOM へ描画して操作するテスト。
 *
 * 【仕様】(docs/search_sources_spec.md)
 * - 検索バーに、この PC の設定にある対象をチェックボックスで並べる。使えない対象は灰色で選べず、理由を title に出す。
 * - チェックを変えると、最後に選んだものとして保存する（PUT /api/search-sources/selection）。
 * - 検索すると、チェックした対象へも問い合わせ、対象ごとの段に結果を出す（通常の検索結果とは別）。
 * - 本文で開く対象（opens=text）は、押すと本文を画面に出す。リンク（OneNote）があれば外のアプリで開ける。
 * - ファイルとして開く対象（opens=path、Everything）は、既存の「開く」の仕組み（open hub）のリンクにする。
 * - web_visible=false の PC（会社）では、Web の切り替えを出さない。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { withApp } from "./testing/appHarness.ts";
import { click, findBySelector, findByText, hasElement, last, normalizeText, queryAllByText, settle } from "./testing/dom.ts";
import { closeRenderer } from "./testing/render.ts";
import { searchResponse } from "./testing/apiFixtures.ts";

test.after(() => closeRenderer());

type SourceRow = { id: string; label: string; result_title: string; opens: "text" | "path"; available: boolean; reason: string; checked: boolean };

function source(overrides: Partial<SourceRow> & { id: string }): SourceRow {
  return { label: overrides.id, result_title: `${overrides.id} の結果`, opens: "text", available: true, reason: "", checked: true, ...overrides };
}

const companySources = {
  web_visible: false,
  sources: [
    source({ id: "everything", label: "Everything", result_title: "ファイル名で見つかったもの", opens: "path" }),
    source({ id: "outlook", label: "Outlook", result_title: "Outlook のメール" }),
    source({ id: "onenote", label: "OneNote", result_title: "OneNote のページ", available: false, checked: false, reason: "onenote-cache.sqlite3 がありません" }),
  ],
};

const routes = {
  "GET /api/search-sources": companySources,
  "POST /api/search": searchResponse([]),
  "PUT /api/search-sources/selection": { last_checked: [] },
  "GET /api/search-sources/outlook/search": {
    items: [{ ref: "E1", title: "見積のご連絡", place: "受信 受信トレイ", updated_at: "2026-11-06 09:00", snippet: "配管の金額は 120 万円", badge: "" }],
    has_more: true,
  },
  "GET /api/search-sources/everything/search": {
    items: [
      { ref: "C:\\共有\\設計\\配管仕様書.xlsx", title: "配管仕様書.xlsx", place: "C:\\共有\\設計", updated_at: "2025-12-01 10:00", snippet: "", badge: "" },
      { ref: "C:\\共有\\配管", title: "配管", place: "C:\\共有", updated_at: "2025-12-01 10:00", snippet: "", badge: "フォルダ" },
    ],
    has_more: false,
  },
  "GET /api/search-sources/outlook/open": { kind: "text", title: "見積のご連絡", detail: "差出人: 山田", body: "配管の金額は 120 万円です。", url: "", path: "" },
};

function checkbox(container: HTMLElement, label: string): HTMLInputElement {
  return findByText(container, "label.search-source-toggle", label).querySelector("input") as HTMLInputElement;
}

test("この PC の対象をチェックボックスで並べ、使えない対象は理由つきで選べない", async () => {
  await withApp({ routes }, async (app) => {
    assert.equal(checkbox(app.container, "Everything").checked, true);
    assert.equal(checkbox(app.container, "Outlook").checked, true);
    const onenote = checkbox(app.container, "OneNote");
    assert.equal(onenote.disabled, true);
    assert.equal(onenote.checked, false);
    assert.match(findByText(app.container, "label.search-source-toggle", "OneNote").getAttribute("title") ?? "", /onenote-cache\.sqlite3/);
  });
});

test("Web を出さない PC では、ローカルと Web の切り替えを出さない", async () => {
  await withApp({ routes }, async (app) => {
    assert.equal(queryAllByText(app.container, "button.source-toggle-button", "Web").length, 0);
  });
});

test("Web を出す PC では切り替えを出し、対象が無ければチェックボックスも出さない", async () => {
  await withApp({ routes: { ...routes, "GET /api/search-sources": { web_visible: true, sources: [] } } }, async (app) => {
    assert.equal(queryAllByText(app.container, "button.source-toggle-button", "Web").length, 1);
    assert.equal(hasElement(app.container, "label.search-source-toggle"), false);
  });
});

test("チェックを外すと最後の選択として保存し、その対象には問い合わせない", async () => {
  await withApp({ routes }, async (app) => {
    await click(checkbox(app.container, "Everything"));
    const saved = last(app.api.requestsTo("PUT /api/search-sources/selection"))?.body as { checked: string[]; unchecked: string[] };
    assert.deepEqual(saved.checked, ["outlook"]);
    // 使えない対象（OneNote）は送らない。保存しても前のチェックのまま残る
    assert.deepEqual(saved.unchecked, ["everything"]);

    await app.runSearch("配管");
    await settle();
    assert.equal(app.api.requestsTo("GET /api/search-sources/everything/search").length, 0);
    assert.equal(app.api.requestsTo("GET /api/search-sources/onenote/search").length, 0);
    assert.equal(last(app.api.requestsTo("GET /api/search-sources/outlook/search"))?.query.get("q"), "配管");
  });
});

test("検索すると、対象ごとの段に結果を出す", async () => {
  await withApp({ routes }, async (app) => {
    await app.runSearch("配管");
    await settle();
    const outlook = findByText(app.container, "section.source-results", "Outlook のメール");
    const text = normalizeText(outlook.textContent);
    assert.match(text, /見積のご連絡/);
    assert.match(text, /受信 受信トレイ/);
    assert.match(text, /配管の金額は 120 万円/);
    assert.match(text, /続きがあります/);
    assert.equal(queryAllByText(app.container, "section.source-results", "OneNote のページ").length, 0);
  });
});

test("本文で開く対象は、押すと本文を画面に出す", async () => {
  await withApp({ routes }, async (app) => {
    await app.runSearch("配管");
    await settle();
    await click(findByText(app.container, "section.source-results button.source-hit-title", "見積のご連絡"));
    await settle();
    const dialog = findBySelector(app.container, "[role=dialog].source-document-dialog");
    assert.match(normalizeText(dialog.textContent), /差出人: 山田/);
    assert.match(normalizeText(dialog.textContent), /配管の金額は 120 万円です。/);
    assert.equal(last(app.api.requestsTo("GET /api/search-sources/outlook/open"))?.query.get("ref"), "E1");

    await click(findByText(dialog, "button", "閉じる"));
    assert.equal(hasElement(app.container, "[role=dialog].source-document-dialog"), false);
  });
});

test("リンクのある本文は、外のアプリで開くリンクを出す", async () => {
  const withOneNote = {
    ...routes,
    "GET /api/search-sources": { web_visible: true, sources: [source({ id: "onenote", label: "OneNote", result_title: "OneNote のページ" })] },
    "GET /api/search-sources/onenote/search": { items: [{ ref: "{P1}", title: "定例会議", place: "業務 / 会議", updated_at: "2026-12-01 10:00", snippet: "", badge: "画像だけ" }], has_more: false },
    "GET /api/search-sources/onenote/open": { kind: "text", title: "定例会議", detail: "", body: "決定事項", url: "onenote:https://example/会議.one", path: "" },
  };
  await withApp({ routes: withOneNote }, async (app) => {
    await app.runSearch("会議");
    await settle();
    assert.match(normalizeText(findByText(app.container, "section.source-results", "OneNote のページ").textContent), /画像だけ/);
    await click(findByText(app.container, "button.source-hit-title", "定例会議"));
    await settle();
    const link = findByText(app.container, "[role=dialog] a", "OneNote で開く") as HTMLAnchorElement;
    assert.equal(link.getAttribute("href"), "onenote:https://example/会議.one");
  });
});

test("ファイルとして開く対象は、既存の「開く」の仕組みのリンクにする", async () => {
  await withApp({ routes }, async (app) => {
    await app.runSearch("配管");
    await settle();
    const section = findByText(app.container, "section.source-results", "ファイル名で見つかったもの");
    const file = findByText(section, "a.source-hit-title", "配管仕様書.xlsx") as HTMLAnchorElement;
    assert.equal(file.getAttribute("href"), `http://127.0.0.1:8001/api/fullpath?path=${encodeURIComponent("C:\\共有\\設計\\配管仕様書.xlsx")}`);
    const folder = findByText(section, "a.source-hit-title", /^配管$/) as HTMLAnchorElement;
    assert.equal(folder.getAttribute("href"), `http://127.0.0.1:8001/?path=${encodeURIComponent("C:\\共有\\配管")}`);
    // 8001 が自分のアプリからのリンクと分かるよう、Referer（オリジンだけ）を消さない（noreferrer にしない）
    assert.equal(file.getAttribute("rel"), "noopener");
    assert.equal(folder.getAttribute("rel"), "noopener");
    assert.equal(app.api.requestsTo("GET /api/search-sources/everything/open").length, 0);
  });
});

test("対象の検索に失敗したら、その段にだけ理由を出す", async () => {
  const failing = { ...routes, "GET /api/search-sources/everything/search": { __httpError: true, status: 409, detail: "Everything に届きません" } };
  await withApp({ routes: failing }, async (app) => {
    await app.runSearch("配管");
    await settle();
    assert.match(normalizeText(findByText(app.container, "section.source-results", "ファイル名で見つかったもの").textContent), /Everything に届きません/);
    assert.match(normalizeText(findByText(app.container, "section.source-results", "Outlook のメール").textContent), /見積のご連絡/);
  });
});

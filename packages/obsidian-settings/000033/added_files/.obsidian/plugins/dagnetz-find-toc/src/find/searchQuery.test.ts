/**
 * 仕様: ノート内検索（VS Code のエディタ内検索に合わせる）のテスト
 *
 * 1. 既定は大文字と小文字を区別しない。「大文字と小文字を区別」で区別する
 * 2. 正規表現でないときは、入力した文字をそのまま探す（. * ( などを特別扱いしない）
 * 3. 単語単位: 一致の前後が文字列の端・空白・改行・VS Code の区切り文字のときだけ一致とする
 *    （一致の端の文字が区切り文字のときも一致とする）。日本語の途中は一致しない
 * 4. 正規表現: 複数行（^ $ は行ごと）、\n を含む複数行の一致、空の一致（^ など）でも止まらない
 * 5. 不正な正規表現は結果なしで、エラーを返す
 * 6. 選択範囲内: 指定した範囲の中だけを探す（範囲の先頭を ^ の行頭として扱う）
 * 7. 一致は 19,999 件まで。超えたら limitHit
 * 8. 正規表現のときは、置換用にグループの値を持つ
 */

import test from "node:test";
import assert from "node:assert/strict";
import { findMatches, MATCH_LIMIT, type FindOptions } from "./searchQuery";

const opts = (query: string, o: Partial<FindOptions> = {}): FindOptions => ({
  query,
  matchCase: false,
  wholeWord: false,
  regex: false,
  ...o,
});
const ranges = (text: string, o: FindOptions, scopes?: { from: number; to: number }[]) =>
  findMatches(text, o, scopes).matches.map((m) => text.slice(m.from, m.to));
const positions = (text: string, o: FindOptions) =>
  findMatches(text, o).matches.map((m) => [m.from, m.to]);

test("空の検索語は結果なし", () => {
  const r = findMatches("abc", opts(""));
  assert.deepEqual(r.matches, []);
  assert.equal(r.error, null);
});

test("既定は大文字と小文字を区別しない", () => {
  assert.deepEqual(ranges("Foo foo FOO", opts("foo")), ["Foo", "foo", "FOO"]);
});

test("大文字と小文字を区別するときは同じ形だけ", () => {
  assert.deepEqual(ranges("Foo foo FOO", opts("foo", { matchCase: true })), ["foo"]);
});

test("正規表現でないときは記号をそのまま探す", () => {
  assert.deepEqual(ranges("a.b axb (x) [y] $z ^ a*b", opts("a.b")), ["a.b"]);
  assert.deepEqual(ranges("(x) [y]", opts("(x)")), ["(x)"]);
  assert.deepEqual(ranges("$z", opts("$z")), ["$z"]);
  assert.deepEqual(ranges("a-b #c", opts("a-b #c")), ["a-b #c"]);
});

test("重ならないように左から順に探す", () => {
  assert.deepEqual(positions("aaaa", opts("aa")), [[0, 2], [2, 4]]);
});

test("日本語を探す", () => {
  assert.deepEqual(ranges("全文検索と検索機能", opts("検索")), ["検索", "検索"]);
});

test("単語単位: 前後が区切り文字・空白・端のときだけ", () => {
  const text = "foo foobar barfoo (foo) foo.bar foo_x\nfoo";
  assert.deepEqual(positions(text, opts("foo", { wholeWord: true })), [
    [0, 3],
    [19, 22],
    [24, 27],
    [38, 41],
  ]);
});

test("単語単位: 一致の端の文字が区切り文字なら一致とする", () => {
  assert.deepEqual(ranges("x.foo", opts(".foo", { wholeWord: true })), [".foo"]);
});

test("単語単位: 日本語の途中は一致しない（VS Code の既定）", () => {
  assert.deepEqual(ranges("全文検索機能", opts("検索", { wholeWord: true })), []);
  assert.deepEqual(ranges("全文 検索 機能", opts("検索", { wholeWord: true })), ["検索"]);
});

test("単語単位: 正規表現と組み合わせる", () => {
  assert.deepEqual(ranges("cat cats cat", opts("cats?", { regex: true, wholeWord: true })), [
    "cat",
    "cats",
    "cat",
  ]);
  assert.deepEqual(ranges("concat cat", opts("cat", { regex: true, wholeWord: true })), ["cat"]);
});

test("正規表現: ^ と $ は行ごと", () => {
  assert.deepEqual(ranges("ab\nab\nxab", opts("^ab$", { regex: true })), ["ab", "ab"]);
});

test("正規表現: 改行をまたぐ一致", () => {
  assert.deepEqual(ranges("a\nb\na\nc", opts("a\\nb", { regex: true })), ["a\nb"]);
});

test("正規表現: 空の一致でも止まらず、行ごとに見つける", () => {
  assert.deepEqual(positions("ab\ncd\n", opts("^", { regex: true })), [[0, 0], [3, 3], [6, 6]]);
  assert.deepEqual(positions("baa", opts("a*", { regex: true })), [[0, 0], [1, 3], [3, 3]]);
});

test("正規表現: サロゲートペアの文字の途中で空の一致を作らない", () => {
  assert.deepEqual(positions("😀a", opts("x*", { regex: true })), [[0, 0], [2, 2], [3, 3]]);
});

test("正規表現: 大文字と小文字の区別もできる", () => {
  assert.deepEqual(ranges("Ab ab", opts("a.", { regex: true })), ["Ab", "ab"]);
  assert.deepEqual(ranges("Ab ab", opts("a.", { regex: true, matchCase: true })), ["ab"]);
});

test("不正な正規表現はエラーを返し、結果なし", () => {
  const r = findMatches("abc", opts("a(", { regex: true }));
  assert.deepEqual(r.matches, []);
  assert.ok(r.error);
});

test("正規表現のときはグループの値を持つ", () => {
  const r = findMatches("key=1 k2=22", opts("(\\w+)=(\\d+)", { regex: true }));
  assert.deepEqual(
    r.matches.map((m) => m.groups),
    [
      ["key=1", "key", "1"],
      ["k2=22", "k2", "22"],
    ],
  );
});

test("選択範囲内: 範囲の中だけを探す", () => {
  const text = "foo foo foo foo";
  const r = findMatches(text, opts("foo"), [{ from: 4, to: 11 }]);
  assert.deepEqual(
    r.matches.map((m) => [m.from, m.to]),
    [
      [4, 7],
      [8, 11],
    ],
  );
});

test("選択範囲内: 範囲からはみ出す一致は含めない", () => {
  assert.deepEqual(ranges("foofoo", opts("foo"), [{ from: 1, to: 5 }]), []);
});

test("選択範囲内: 複数の範囲を前から順に", () => {
  const text = "a1 a2 a3 a4";
  assert.deepEqual(
    ranges(text, opts("a\\d", { regex: true }), [
      { from: 9, to: 11 },
      { from: 0, to: 2 },
    ]),
    ["a1", "a4"],
  );
});

test("選択範囲内: 範囲の先頭を行頭として扱う（^）", () => {
  assert.deepEqual(positions("xx ab", opts("^ab", { regex: true })), []);
  const r = findMatches("xx ab", opts("^ab", { regex: true }), [{ from: 3, to: 5 }]);
  assert.deepEqual(r.matches.map((m) => [m.from, m.to]), [[3, 5]]);
});

test("一致は上限まで。超えたら limitHit", () => {
  const text = "a".repeat(MATCH_LIMIT + 5);
  const r = findMatches(text, opts("a"));
  assert.equal(r.matches.length, MATCH_LIMIT);
  assert.equal(r.limitHit, true);
  const r2 = findMatches("a".repeat(10), opts("a"));
  assert.equal(r2.limitHit, false);
});

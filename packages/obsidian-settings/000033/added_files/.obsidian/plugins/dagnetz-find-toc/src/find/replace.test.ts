/**
 * 仕様: 置換文字列（VS Code の置換に合わせる）のテスト
 *
 * 1. 正規表現でないときは置換文字列を文字どおり使う（$1 や \n も文字のまま）
 * 2. 正規表現のときは $0 / $& / $1〜$99 / $$ / \n / \t / \\ を展開する。知らない \x はそのまま
 * 3. \u \l（次の1文字）、\U \L（グループ全体）は直後の $n に効く
 * 4. 大文字と小文字の保持（buildReplaceStringWithCasePreserved と同じ規則）:
 *    すべて大文字→大文字、すべて小文字→小文字、先頭が大文字→先頭だけ大文字、
 *    - または _ で区切った語の数が同じなら語ごとに判定
 */

import test from "node:test";
import assert from "node:assert/strict";
import { buildReplaceStringWithCasePreserved, computeReplacement, expandReplacePattern } from "./replace";

test("正規表現でないときは文字どおり", () => {
  assert.equal(computeReplacement(["foo"], "$1\\n$&", false, false), "$1\\n$&");
});

test("$0 と $& は一致全体、$1 はグループ", () => {
  const g = ["key=1", "key", "1"];
  assert.equal(expandReplacePattern("[$0]", g), "[key=1]");
  assert.equal(expandReplacePattern("[$&]", g), "[key=1]");
  assert.equal(expandReplacePattern("$2:$1", g), "1:key");
});

test("$$ は $ 1文字、数字でない $ はそのまま", () => {
  assert.equal(expandReplacePattern("$$1 $x $", ["a", "b"]), "$1 $x $");
});

test("2桁のグループ番号", () => {
  const g = ["m", "1", "2", "3", "4", "5", "6", "7", "8", "9", "ten", "eleven"];
  assert.equal(expandReplacePattern("$10-$11", g), "ten-eleven");
});

test("2桁の番号のグループが無ければ1桁と数字として読む", () => {
  assert.equal(expandReplacePattern("$10", ["m", "one"]), "one0");
});

test("存在しない・参加しなかったグループは空", () => {
  assert.equal(expandReplacePattern("[$3][$2]", ["m", "a", undefined]), "[][]");
});

test("\\n と \\t と \\\\ を展開し、知らない \\x はそのまま", () => {
  assert.equal(expandReplacePattern("a\\nb\\tc\\\\d\\qe", ["m"]), "a\nb\tc\\d\\qe");
});

test("\\u \\l は次の1文字、\\U \\L はグループ全体", () => {
  const g = ["m", "hello", "WORLD"];
  assert.equal(expandReplacePattern("\\u$1 \\l$2", g), "Hello wORLD");
  assert.equal(expandReplacePattern("\\U$1 \\L$2", g), "HELLO world");
});

test("大文字小文字の変換は直後のグループだけに効き、文字には効かない", () => {
  assert.equal(expandReplacePattern("\\Uab$1 $1", ["m", "x"]), "abX x");
});

test("大文字小文字の保持: すべて大文字・すべて小文字", () => {
  assert.equal(buildReplaceStringWithCasePreserved(["FOO"], "bar"), "BAR");
  assert.equal(buildReplaceStringWithCasePreserved(["foo"], "BAR"), "bar");
});

test("大文字小文字の保持: 先頭だけ大文字", () => {
  assert.equal(buildReplaceStringWithCasePreserved(["Foo"], "bar"), "Bar");
  assert.equal(buildReplaceStringWithCasePreserved(["FoO"], "bar"), "Bar");
});

test("大文字小文字の保持: 先頭が小文字で途中に大文字", () => {
  assert.equal(buildReplaceStringWithCasePreserved(["fOO"], "Bar"), "bar");
});

test("大文字小文字の保持: - や _ で区切った語ごと", () => {
  assert.equal(buildReplaceStringWithCasePreserved(["Foo-BAR"], "baz-qux"), "Baz-QUX");
  assert.equal(buildReplaceStringWithCasePreserved(["foo_Bar"], "baz_qux"), "baz_Qux");
  assert.equal(buildReplaceStringWithCasePreserved(["Foo-Bar"], "baz"), "Baz");
});

test("大文字小文字の保持: 一致が空なら置換文字列のまま", () => {
  assert.equal(buildReplaceStringWithCasePreserved([""], "Bar"), "Bar");
});

test("大文字小文字の保持: 大文字小文字の無い文字（日本語）は「すべて大文字」とみなす（VS Code と同じ）", () => {
  assert.equal(buildReplaceStringWithCasePreserved(["検索"], "abc"), "ABC");
});

test("computeReplacement: 正規表現の展開のあとに大文字小文字の保持", () => {
  assert.equal(computeReplacement(["FOO", "FOO"], "x$1y", true, true), "XFOOY");
  assert.equal(computeReplacement(["Foo"], "bar", false, true), "Bar");
});

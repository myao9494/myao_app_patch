/**
 * Markdownエディタの整形ユーティリティ
 * Obsidian風ショートカットで使う選択範囲操作を純粋関数として提供する
 */

export interface TextSelectionTransformResult {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

function normalizeSelectionBounds(selectionStart: number, selectionEnd: number) {
  const start = Math.max(0, Math.min(selectionStart, selectionEnd));
  const end = Math.max(start, Math.max(selectionStart, selectionEnd));

  return { start, end };
}

function findLineStart(text: string, index: number): number {
  if (index <= 0) {
    return 0;
  }

  const previousNewline = text.lastIndexOf("\n", index - 1);
  return previousNewline === -1 ? 0 : previousNewline + 1;
}

function findLineEnd(text: string, index: number): number {
  const nextNewline = text.indexOf("\n", index);
  return nextNewline === -1 ? text.length : nextNewline;
}

function replaceRange(
  text: string,
  start: number,
  end: number,
  replacement: string,
  selectionStart: number,
  selectionEnd: number
): TextSelectionTransformResult {
  return {
    text: `${text.slice(0, start)}${replacement}${text.slice(end)}`,
    selectionStart,
    selectionEnd,
  };
}

function transformSelectedLines(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  lineTransformer: (line: string) => string
): TextSelectionTransformResult {
  const { start, end } = normalizeSelectionBounds(selectionStart, selectionEnd);
  const lineStart = findLineStart(text, start);
  const lineEnd = findLineEnd(text, end);
  const block = text.slice(lineStart, lineEnd);
  const isCollapsed = start === end;

  const transformed = block
    .split("\n")
    .map((line) => lineTransformer(line))
    .join("\n");

  let nextSelectionStart = lineStart;
  let nextSelectionEnd = lineStart + transformed.length;

  if (isCollapsed) {
    const diff = transformed.length - block.length;
    nextSelectionStart = Math.max(lineStart, start + diff);
    nextSelectionEnd = nextSelectionStart;
  }

  return {
    text: `${text.slice(0, lineStart)}${transformed}${text.slice(lineEnd)}`,
    selectionStart: nextSelectionStart,
    selectionEnd: nextSelectionEnd,
  };
}

export function wrapSelection(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  prefix: string,
  suffix: string,
  placeholder = ""
): TextSelectionTransformResult {
  const { start, end } = normalizeSelectionBounds(selectionStart, selectionEnd);
  const selectedText = text.slice(start, end);
  const innerText = selectedText || placeholder;
  const transformed = `${prefix}${innerText}${suffix}`;
  const insertedText = `${text.slice(0, start)}${transformed}${text.slice(end)}`;
  const innerStart = start + prefix.length;

  return {
    text: insertedText,
    selectionStart: innerStart,
    selectionEnd: innerStart + innerText.length,
  };
}

export function indentSelection(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  indent = "  "
): TextSelectionTransformResult {
  return transformSelectedLines(text, selectionStart, selectionEnd, (line) => `${indent}${line}`);
}

export function outdentSelection(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  indentSize = 2
): TextSelectionTransformResult {
  const indentPattern = new RegExp(`^( {1,${indentSize}}|\t)`);
  return transformSelectedLines(text, selectionStart, selectionEnd, (line) => line.replace(indentPattern, ""));
}

export function adjustHeadingLevel(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  delta: 1 | -1
): TextSelectionTransformResult {
  const { start } = normalizeSelectionBounds(selectionStart, selectionEnd);
  const lineStart = findLineStart(text, start);
  const lineEnd = findLineEnd(text, start);
  const line = text.slice(lineStart, lineEnd);
  const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);

  let nextLine = line;
  let cursorOffset = start - lineStart;

  if (headingMatch) {
    const currentLevel = headingMatch[1].length;
    const content = headingMatch[2];
    const nextLevel = currentLevel + delta;

    if (nextLevel <= 0) {
      nextLine = content;
      cursorOffset = Math.max(0, cursorOffset - (currentLevel + 1));
    } else {
      const boundedLevel = Math.min(6, nextLevel);
      nextLine = `${"#".repeat(boundedLevel)} ${content}`;
      cursorOffset = Math.max(0, cursorOffset + (boundedLevel - currentLevel));
    }
  } else if (delta > 0) {
    nextLine = `# ${line}`;
    cursorOffset += 2;
  }

  const nextCursor = lineStart + Math.min(nextLine.length, cursorOffset);
  return replaceRange(text, lineStart, lineEnd, nextLine, nextCursor, nextCursor);
}

export function insertMarkdownNewline(
  text: string,
  selectionStart: number,
  selectionEnd: number
): TextSelectionTransformResult {
  const { start, end } = normalizeSelectionBounds(selectionStart, selectionEnd);
  const lineStart = findLineStart(text, start);
  const lineEnd = findLineEnd(text, start);
  const line = text.slice(lineStart, lineEnd);

  // 箇条書き（- * +）・番号付き（1. と 1)）・タスク（[ ] / [x]）を、同じ記号・インデントで続ける。
  // 記号だけの空の行で Enter を押したら、その記号を消してリストを終える
  const listMatch = line.match(/^(\s*)([-*+]|\d{1,9}[.)])\s+(\[[ xX]\](?:\s|$))?(.*)$/);
  if (listMatch) {
    const [, indent, marker, task, content] = listMatch;
    if (content.trim() === "") {
      return replaceRange(text, lineStart, lineEnd, "", lineStart, lineStart);
    }

    const numbered = marker.match(/^(\d+)([.)])$/);
    const nextMarker = numbered ? `${Number(numbered[1]) + 1}${numbered[2]}` : marker;
    const insertion = `\n${indent}${nextMarker} ${task ? "[ ] " : ""}`;
    const cursor = start + insertion.length;
    return replaceRange(text, start, end, insertion, cursor, cursor);
  }

  const insertion = "\n";
  const cursor = start + insertion.length;
  return replaceRange(text, start, end, insertion, cursor, cursor);
}

export function setTaskListItemChecked(
  text: string,
  lineNumber: number,
  checked: boolean
): TextSelectionTransformResult {
  const lines = text.split("\n");
  const line = lines[lineNumber];

  if (line === undefined) {
    return { text, selectionStart: 0, selectionEnd: 0 };
  }

  const nextLine = line.replace(
    /^(\s*(?:[-*+]|\d+[.)])\s+\[)( |x|X)(\]\s+.*)$/,
    `$1${checked ? "x" : " "}$3`
  );

  if (nextLine === line) {
    return { text, selectionStart: 0, selectionEnd: 0 };
  }

  lines[lineNumber] = nextLine;
  return {
    text: lines.join("\n"),
    selectionStart: 0,
    selectionEnd: 0,
  };
}

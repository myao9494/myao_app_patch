/**
 * 置換文字列の組み立て（VS Code の ReplacePattern / buildReplaceStringWithCasePreserved に合わせる）。
 */

type CaseOp = "u" | "l" | "U" | "L";

function applyCaseOps(value: string, ops: CaseOp[]): string {
  if (ops.length === 0) return value;
  let result = "";
  let opIndex = 0;
  let mode: "U" | "L" | null = null;
  for (const ch of value) {
    let out = ch;
    // 先頭から順に、1文字だけの変換（u / l）と、残り全部の変換（U / L）を当てる
    let single: "u" | "l" | null = null;
    while (opIndex < ops.length) {
      const op = ops[opIndex];
      if (op === "U" || op === "L") {
        mode = op;
        opIndex++;
        continue;
      }
      single = op;
      opIndex++;
      break;
    }
    if (mode === "U") out = out.toUpperCase();
    else if (mode === "L") out = out.toLowerCase();
    if (single === "u") out = out.toUpperCase();
    else if (single === "l") out = out.toLowerCase();
    result += out;
  }
  return result;
}

const isDigit = (ch: string | undefined): boolean => ch !== undefined && ch >= "0" && ch <= "9";

/** 正規表現のときの置換文字列を展開する。groups は [一致全体, $1, $2, ...] */
export function expandReplacePattern(pattern: string, groups: (string | undefined)[]): string {
  let result = "";
  let caseOps: CaseOp[] = [];
  const group = (index: number): string => groups[index] ?? "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "\\" && i + 1 < pattern.length) {
      const next = pattern[i + 1];
      if (next === "n") result += "\n";
      else if (next === "t") result += "\t";
      else if (next === "\\") result += "\\";
      else if (next === "u" || next === "l" || next === "U" || next === "L") caseOps.push(next);
      else result += "\\" + next;
      i++;
      continue;
    }
    if (ch === "$" && i + 1 < pattern.length) {
      const next = pattern[i + 1];
      if (next === "$") {
        result += "$";
        i++;
        continue;
      }
      if (next === "&") {
        result += applyCaseOps(group(0), caseOps);
        caseOps = [];
        i++;
        continue;
      }
      if (isDigit(next)) {
        const two = pattern[i + 2];
        if (isDigit(two)) {
          const index = Number(next + two);
          if (index > 0 && index < groups.length) {
            result += applyCaseOps(group(index), caseOps);
            caseOps = [];
            i += 2;
            continue;
          }
        }
        result += applyCaseOps(group(Number(next)), caseOps);
        caseOps = [];
        i++;
        continue;
      }
    }
    result += ch;
  }
  return result;
}

const containsUppercaseCharacter = (value: string): boolean => value.toLowerCase() !== value;

function validateSpecificSpecialCharacter(matches: string[], pattern: string, special: string): boolean {
  const contains = matches[0].indexOf(special) !== -1 && pattern.indexOf(special) !== -1;
  return contains && matches[0].split(special).length === pattern.split(special).length;
}

function buildReplaceStringForSpecificSpecialCharacter(
  matches: string[],
  pattern: string,
  special: string,
): string {
  const patternParts = pattern.split(special);
  const matchParts = matches[0].split(special);
  return patternParts
    .map((part, index) => buildReplaceStringWithCasePreserved([matchParts[index]], part))
    .join(special);
}

/** VS Code の buildReplaceStringWithCasePreserved と同じ規則 */
export function buildReplaceStringWithCasePreserved(matches: string[] | null, pattern: string): string {
  if (!matches || matches[0] === "") return pattern;
  const hyphens = validateSpecificSpecialCharacter(matches, pattern, "-");
  const underscores = validateSpecificSpecialCharacter(matches, pattern, "_");
  if (hyphens && !underscores) return buildReplaceStringForSpecificSpecialCharacter(matches, pattern, "-");
  if (!hyphens && underscores) return buildReplaceStringForSpecificSpecialCharacter(matches, pattern, "_");
  const first = matches[0];
  if (first.toUpperCase() === first) return pattern.toUpperCase();
  if (first.toLowerCase() === first) return pattern.toLowerCase();
  if (containsUppercaseCharacter(first[0]) && pattern.length > 0) {
    return pattern[0].toUpperCase() + pattern.slice(1);
  }
  if (first[0].toUpperCase() !== first[0] && pattern.length > 0) {
    return pattern[0].toLowerCase() + pattern.slice(1);
  }
  return pattern;
}

/**
 * 1つの一致の置換後の文字列。groups は [一致全体, $1, ...]（正規表現でないときは [一致全体] だけでよい）
 */
export function computeReplacement(
  groups: (string | undefined)[],
  replaceText: string,
  regex: boolean,
  preserveCase: boolean,
): string {
  const value = regex ? expandReplacePattern(replaceText, groups) : replaceText;
  if (!preserveCase) return value;
  return buildReplaceStringWithCasePreserved([groups[0] ?? ""], value);
}

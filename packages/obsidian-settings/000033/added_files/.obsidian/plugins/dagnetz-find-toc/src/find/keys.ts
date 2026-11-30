/**
 * 検索欄・置換欄のキー操作（VS Code のキーに合わせる）。
 */

export interface KeyLike {
  key: string;
  code: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode: number;
}

export type FindWidgetAction =
  | "next"
  | "prev"
  | "toggleCase"
  | "toggleWord"
  | "toggleRegex"
  | "togglePreserveCase"
  | "toggleInSelection"
  | "replaceOne"
  | "replaceAll"
  | "insertNewline"
  | "close";

const TOGGLES: Record<string, FindWidgetAction> = {
  KeyC: "toggleCase",
  KeyW: "toggleWord",
  KeyR: "toggleRegex",
  KeyP: "togglePreserveCase",
  KeyL: "toggleInSelection",
};

export function findWidgetKeyAction(
  e: KeyLike,
  field: "find" | "replace",
  isMac: boolean,
): FindWidgetAction | null {
  if (e.isComposing || e.keyCode === 229 || e.key === "Process") return null;
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const isEnter = e.key === "Enter" || e.code === "Enter" || e.code === "NumpadEnter";

  if (e.key === "Escape") return "close";

  // 切り替え: Mac は Cmd+Option、Windows は Alt だけ
  const toggleMods = isMac
    ? e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey
    : e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
  if (toggleMods && TOGGLES[e.code]) return TOGGLES[e.code];

  if (isEnter) {
    if (mod && e.altKey && !e.shiftKey) return "replaceAll";
    if (field === "find" && e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) return "insertNewline";
    if (field === "replace") {
      if (mod && !e.altKey && !e.shiftKey) return "replaceAll";
      if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) return "replaceOne";
      return null;
    }
    if (!e.altKey && !e.ctrlKey && !e.metaKey) return e.shiftKey ? "prev" : "next";
    return null;
  }

  if (e.code === "Digit1" && mod && e.shiftKey && !e.altKey) return "replaceOne";

  if (e.key === "F3" && !e.altKey && !e.ctrlKey && !e.metaKey) return e.shiftKey ? "prev" : "next";
  if (isMac && e.code === "KeyG" && e.metaKey && !e.altKey && !e.ctrlKey) return e.shiftKey ? "prev" : "next";

  return null;
}

/**
 * AI へ貼り付ける依頼文。レビューファイルのパスを渡すだけで、コメントは加工しない。
 * 図の範囲へのコメント（未対応）があるときは、AI が画像を見ずに直さないよう、開く画像のフルパスも並べる。
 */

export interface PromptImages {
  /** 番号付きの枠を描き込んだ画像全体（画像ごとに1枚） */
  marked: string[];
  /** 未対応の範囲のコメントの切り出し（n はレビューファイルの `## n`） */
  crops: Array<{ n: number; path: string }>;
}

export interface PromptInput {
  notePath: string;
  reviewPath: string;
  /** レビューファイルの全文を依頼文に含めるか（AI がファイルを読めないとき用） */
  reviewText?: string;
  images?: PromptImages;
}

export function hasPromptImages(images?: PromptImages): images is PromptImages {
  return !!images && images.marked.length + images.crops.length > 0;
}

export function buildAiPrompt(input: PromptInput): string {
  const lines = [
    `レビューファイル \`${input.reviewPath}\` のコメントを元に、ノート \`${input.notePath}\` を修正してください。` +
      "やり方はレビューファイルの冒頭の「AI への依頼」に従ってください。",
  ];
  if (hasPromptImages(input.images)) {
    lines.push("");
    lines.push(
      "図の範囲へのコメントがあるので、次の画像を開いて、どこの指摘かを見てから直してください（枠の番号は、レビューファイルの `## ` の番号と同じ）。" +
        "画像を開けないときは、直す前に、画像を添付するよう人に頼んでください。",
    );
    for (const m of input.images.marked) lines.push(`- 印付きの画像: \`${m}\``);
    for (const c of input.images.crops) lines.push(`- ${c.n} の切り出し: \`${c.path}\``);
  }
  const head = lines.join("\n");
  if (!input.reviewText) return head + "\n";
  return `${head}\n\n---\n\n${input.reviewText}`;
}

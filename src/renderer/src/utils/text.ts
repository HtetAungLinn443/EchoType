/** Removes the last sentence (everything after the previous sentence terminator). */
export function removeLastSentence(text: string): string {
  const trimmed = text.replace(/\s+$/u, "");
  if (!trimmed) return "";
  const body = trimmed.replace(/[။.!?\n]+$/u, "");
  const match = body.match(/^([\s\S]*[။.!?\n])[^။.!?\n]*$/u);
  return match ? match[1].replace(/\s+$/u, "") : "";
}

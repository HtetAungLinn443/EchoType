import type { TranscribeSegment } from "../types/electron";

export type ExportFormat = "txt" | "md" | "docx" | "srt" | "vtt";

export interface ExportInput {
  text: string;
  title: string;
  segments: TranscribeSegment[];
  durationSec: number;
}

function pad(value: number, size = 2): string {
  return String(value).padStart(size, "0");
}

export function formatTimestamp(seconds: number, separator: "," | "."): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60) % 60;
  const hour = Math.floor(totalSec / 3600);
  return `${pad(hour)}:${pad(min)}:${pad(sec)}${separator}${pad(ms, 3)}`;
}

/** Whisper segments when available; otherwise one cue spanning the whole recording. */
function cuesFor({ text, segments, durationSec }: ExportInput): TranscribeSegment[] {
  if (segments.length > 0) return segments;
  return [{ start: 0, end: Math.max(durationSec, 1), text }];
}

export function buildSrt(input: ExportInput): string {
  return cuesFor(input)
    .map(
      (cue, index) =>
        `${index + 1}\n${formatTimestamp(cue.start, ",")} --> ${formatTimestamp(cue.end, ",")}\n${cue.text.trim()}\n`
    )
    .join("\n");
}

export function buildVtt(input: ExportInput): string {
  const cues = cuesFor(input)
    .map(
      (cue) =>
        `${formatTimestamp(cue.start, ".")} --> ${formatTimestamp(cue.end, ".")}\n${cue.text.trim()}\n`
    )
    .join("\n");
  return `WEBVTT\n\n${cues}`;
}

export async function buildDocx(input: ExportInput): Promise<Blob> {
  const { Document, HeadingLevel, Packer, Paragraph, TextRun } = await import("docx");
  const lines = input.text.split(/\n+/).filter((line) => line.trim().length > 0);
  const children = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun({ text: input.title, font: "Myanmar Text" })],
    }),
    ...lines.map(
      (line) => new Paragraph({ children: [new TextRun({ text: line, font: "Myanmar Text" })] })
    ),
  ];
  const doc = new Document({ sections: [{ children }] });
  return Packer.toBlob(doc);
}

export async function buildExport(format: ExportFormat, input: ExportInput): Promise<Blob> {
  switch (format) {
    case "txt":
      return new Blob([input.text], { type: "text/plain;charset=utf-8" });
    case "md":
      return new Blob([`# ${input.title}\n\n${input.text}\n`], { type: "text/markdown;charset=utf-8" });
    case "srt":
      return new Blob([buildSrt(input)], { type: "application/x-subrip;charset=utf-8" });
    case "vtt":
      return new Blob([buildVtt(input)], { type: "text/vtt;charset=utf-8" });
    case "docx":
      return buildDocx(input);
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

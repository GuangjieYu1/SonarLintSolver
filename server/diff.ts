import { createTwoFilesPatch } from "diff";

export function createSourceDiff(
  originalSource: string,
  fixedSource: string,
  originalFileName: string,
  outputFileName: string
): string {
  if (originalSource === fixedSource) {
    return "";
  }

  return createTwoFilesPatch(
    originalFileName,
    outputFileName,
    normalizeTrailingNewline(originalSource),
    normalizeTrailingNewline(fixedSource),
    "",
    "",
    { context: 3 }
  );
}

function normalizeTrailingNewline(source: string): string {
  return source.endsWith("\n") ? source : `${source}\n`;
}

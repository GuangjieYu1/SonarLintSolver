import { promises as fs } from "node:fs";
import path from "node:path";
import { PDFParse } from "pdf-parse";
import { AppError } from "./errors.js";

export const MAX_JAVA_BYTES = 1_000_000;
export const MAX_REVIEW_ATTACHMENT_BYTES = 20_000_000;
export const MAX_PDF_TEXT_CHARS = 10_000;

export type ReviewAttachment =
  | {
      kind: "image";
      dataUrl: string;
    }
  | {
      kind: "pdf";
      text: string;
      fileName: string;
    };

const imageMimeByExtension = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"]
]);

const reviewAttachmentMimeByExtension = new Map([
  ...imageMimeByExtension,
  [".pdf", "application/pdf"]
]);

export function validateJavaBuffer(buffer: Buffer, fileName: string): string {
  if (!fileName.toLowerCase().endsWith(".java")) {
    throw new AppError(400, "Java input must be a .java file.");
  }

  if (buffer.length === 0) {
    throw new AppError(400, "Java file is empty.");
  }

  if (buffer.length > MAX_JAVA_BYTES) {
    throw new AppError(400, "Java file is too large. The limit is 1 MB.");
  }

  const source = buffer.toString("utf8");
  if (!source.trim()) {
    throw new AppError(400, "Java file contains no source text.");
  }

  return source;
}

export async function reviewAttachmentBufferToInput(
  buffer: Buffer,
  fileName: string
): Promise<ReviewAttachment> {
  const mimeType = inferReviewAttachmentMimeType(fileName);

  if (buffer.length === 0) {
    throw new AppError(400, "Review attachment file is empty.");
  }

  if (buffer.length > MAX_REVIEW_ATTACHMENT_BYTES) {
    throw new AppError(400, "Review attachment file is too large. The limit is 20 MB.");
  }

  if (mimeType === "application/pdf") {
    return {
      kind: "pdf",
      text: await extractPdfText(buffer, fileName),
      fileName: path.basename(fileName)
    };
  }

  return {
    kind: "image",
    dataUrl: `data:${mimeType};base64,${buffer.toString("base64")}`
  };
}

export function inferReviewAttachmentMimeType(fileName: string): string {
  const extension = path.extname(fileName).toLowerCase();
  const mimeType = reviewAttachmentMimeByExtension.get(extension);

  if (!mimeType) {
    throw new AppError(400, "Review attachment must be a PNG, JPG, JPEG, WEBP image, or PDF file.");
  }

  return mimeType;
}

export async function readJavaFile(javaPath: string): Promise<{ source: string; fileName: string }> {
  const resolvedPath = path.resolve(javaPath);
  const buffer = await readFileWithFriendlyError(resolvedPath, "Java file");
  return {
    source: validateJavaBuffer(buffer, path.basename(resolvedPath)),
    fileName: path.basename(resolvedPath)
  };
}

export async function readReviewAttachment(reviewAttachmentPath: string): Promise<ReviewAttachment> {
  const resolvedPath = path.resolve(reviewAttachmentPath);
  const buffer = await readFileWithFriendlyError(resolvedPath, "Review attachment file");
  return reviewAttachmentBufferToInput(buffer, path.basename(resolvedPath));
}

async function extractPdfText(buffer: Buffer, fileName: string): Promise<string> {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const result = await parser.getText();
    const text = result.text.trim();
    if (!text) {
      throw new AppError(400, `PDF contains no extractable text: ${fileName}`);
    }
    return compactPdfText(text);
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(400, `Could not read PDF text from ${fileName}.`);
  } finally {
    await parser.destroy();
  }
}

function compactPdfText(text: string): string {
  if (text.length <= MAX_PDF_TEXT_CHARS) {
    return text;
  }

  const relevantLinePattern =
    /sonar|java\s*[:：]?\s*S\d+|\bS\d{2,5}\b|rule|issue|severity|code smell|bug|vulnerability|security hotspot|blocker|critical|major|minor|coverage|uncovered|not covered|missed|red|jacoco|line|branch|method|class|file|test|unit|测试|覆盖|未覆盖|红色|行|分支|方法|类/i;
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const relevantLines = lines.filter((line) => relevantLinePattern.test(line));
  const compacted = relevantLines.length > 0 ? relevantLines.join("\n") : text;

  if (compacted.length <= MAX_PDF_TEXT_CHARS) {
    return `${compacted}\n\n[PDF text compacted from ${text.length} characters to ${compacted.length} characters.]`;
  }

  return `${compacted.slice(0, MAX_PDF_TEXT_CHARS)}\n\n[PDF text compacted and truncated from ${text.length} characters to ${MAX_PDF_TEXT_CHARS} characters.]`;
}

export function defaultFixedPath(javaPathOrName: string): string {
  const parsed = path.parse(javaPathOrName);
  const extension = parsed.ext || ".java";
  const testName = parsed.name.endsWith("Test") ? `${parsed.name}Additional` : `${parsed.name}Test`;
  return path.join(parsed.dir, `${testName}${extension}`);
}

export function outputFileNameFor(originalFileName: string): string {
  return path.basename(defaultFixedPath(path.basename(originalFileName)));
}

export function resolveOutputPath(javaPath: string, outputPath?: string): string {
  const sourcePath = path.resolve(javaPath);
  const resolvedOutputPath = outputPath?.trim()
    ? path.resolve(outputPath)
    : defaultFixedPath(sourcePath);

  if (resolvedOutputPath === sourcePath) {
    throw new AppError(400, "Output path must not overwrite the original Java file.");
  }

  return resolvedOutputPath;
}

export async function writeFixedFile(params: {
  outputPath: string;
  sourcePath?: string;
  fixedSource: string;
}): Promise<string> {
  const resolvedOutputPath = path.resolve(params.outputPath);
  if (params.sourcePath && resolvedOutputPath === path.resolve(params.sourcePath)) {
    throw new AppError(400, "Output path must not overwrite the original Java file.");
  }

  try {
    await fs.writeFile(resolvedOutputPath, params.fixedSource, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (isNodeError(error) && error.code === "EEXIST") {
      throw new AppError(409, "Output file already exists. Choose another output path.");
    }
    if (isNodeError(error) && error.code === "ENOENT") {
      throw new AppError(400, "Output directory does not exist.");
    }
    throw error;
  }

  return resolvedOutputPath;
}

async function readFileWithFriendlyError(filePath: string, label: string): Promise<Buffer> {
  try {
    return await fs.readFile(filePath);
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      throw new AppError(400, `${label} does not exist: ${filePath}`);
    }
    throw error;
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

import { promises as fs } from "node:fs";
import path from "node:path";
import { AppError } from "./errors.js";

export const MAX_JAVA_BYTES = 1_000_000;
export const MAX_SCREENSHOT_BYTES = 8_000_000;

const imageMimeByExtension = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"]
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

export function screenshotBufferToDataUrl(buffer: Buffer, fileName: string): string {
  const mimeType = inferImageMimeType(fileName);

  if (buffer.length === 0) {
    throw new AppError(400, "Screenshot file is empty.");
  }

  if (buffer.length > MAX_SCREENSHOT_BYTES) {
    throw new AppError(400, "Screenshot file is too large. The limit is 8 MB.");
  }

  return `data:${mimeType};base64,${buffer.toString("base64")}`;
}

export function inferImageMimeType(fileName: string): string {
  const extension = path.extname(fileName).toLowerCase();
  const mimeType = imageMimeByExtension.get(extension);

  if (!mimeType) {
    throw new AppError(400, "Screenshot must be a PNG, JPG, JPEG, or WEBP image.");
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

export async function readScreenshotAsDataUrl(screenshotPath: string): Promise<string> {
  const resolvedPath = path.resolve(screenshotPath);
  const buffer = await readFileWithFriendlyError(resolvedPath, "Screenshot file");
  return screenshotBufferToDataUrl(buffer, path.basename(resolvedPath));
}

export function defaultFixedPath(javaPathOrName: string): string {
  const parsed = path.parse(javaPathOrName);
  const extension = parsed.ext || ".java";
  return path.join(parsed.dir, `${parsed.name}.sonarlint.fixed${extension}`);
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

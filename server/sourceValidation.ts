import { AppError } from "./errors.js";

export interface SourceValidationResult {
  warnings: string[];
}

export function validateFixedSource(originalSource: string, fixedSource: string): SourceValidationResult {
  const warnings: string[] = [];

  if (!fixedSource.trim()) {
    throw new AppError(502, "The model returned an empty Java test file.");
  }

  if (/```/.test(fixedSource)) {
    throw new AppError(502, "The model returned Markdown fences instead of a raw Java file.");
  }

  const originalPackage = extractPackageName(originalSource);
  const fixedPackage = extractPackageName(fixedSource);
  if (originalPackage && originalPackage !== fixedPackage) {
    throw new AppError(502, "The generated test file must use the same Java package name.");
  }

  const originalPublicType = extractPrimaryTypeName(originalSource);
  if (originalPublicType && !fixedSource.includes(originalPublicType.name)) {
    warnings.push(`Generated test file does not directly reference ${originalPublicType.name}.`);
  }

  const addedImports = findAddedImports(originalSource, fixedSource);
  if (addedImports.length > 0) {
    warnings.push(`Generated test file imports: ${addedImports.join(", ")}`);
  }

  return { warnings };
}

function extractPackageName(source: string): string | null {
  return source.match(/^\s*package\s+([A-Za-z_][\w.]*);/m)?.[1] ?? null;
}

function extractPrimaryTypeName(source: string): { kind: string; name: string } | null {
  const publicMatch = source.match(/\bpublic\s+(?:abstract\s+|final\s+|sealed\s+|non-sealed\s+)?(class|interface|enum|record)\s+([A-Za-z_]\w*)/);
  if (publicMatch) {
    return { kind: publicMatch[1], name: publicMatch[2] };
  }

  const packagePrivateMatch = source.match(/\b(class|interface|enum|record)\s+([A-Za-z_]\w*)/);
  return packagePrivateMatch ? { kind: packagePrivateMatch[1], name: packagePrivateMatch[2] } : null;
}

function findAddedImports(originalSource: string, fixedSource: string): string[] {
  const originalImports = new Set(extractImports(originalSource));
  return extractImports(fixedSource).filter((importLine) => !originalImports.has(importLine));
}

function extractImports(source: string): string[] {
  return [...source.matchAll(/^\s*import\s+[^;]+;/gm)].map((match) => match[0].trim());
}

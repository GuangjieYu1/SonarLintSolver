import type { ReviewResponse, SonarIssue } from "../shared/types.js";
import { createSourceDiff } from "./diff.js";
import { outputFileNameFor } from "./fileUtils.js";
import type { ReviewClient } from "./reviewClient.js";
import { validateFixedSource } from "./sourceValidation.js";

export interface ReviewJavaSourceInput {
  javaSource: string;
  screenshotDataUrl: string;
  originalFileName: string;
  outputFileName?: string;
}

export interface ReviewJavaSourceOutput {
  issues: SonarIssue[];
  notes: string[];
  fixedSource: string;
  appliedFixes: ReviewResponse["appliedFixes"];
  skippedFixes: ReviewResponse["skippedFixes"];
  warnings: string[];
  diff: string;
  outputFileName: string;
}

export async function reviewJavaSource(
  input: ReviewJavaSourceInput,
  client: ReviewClient
): Promise<ReviewJavaSourceOutput> {
  const extraction = await client.extractIssues({
    javaSource: input.javaSource,
    screenshotDataUrl: input.screenshotDataUrl
  });
  const outputFileName = input.outputFileName ?? outputFileNameFor(input.originalFileName);

  if (extraction.issues.length === 0) {
    return {
      issues: [],
      notes: extraction.notes,
      fixedSource: input.javaSource,
      appliedFixes: [],
      skippedFixes: [],
      warnings: ["No visible SonarLint issues were extracted from the screenshot."],
      diff: "",
      outputFileName
    };
  }

  const fixResult = await client.fixSource({
    javaSource: input.javaSource,
    issues: extraction.issues
  });
  const validation = validateFixedSource(input.javaSource, fixResult.fixedSource);

  return {
    issues: extraction.issues,
    notes: extraction.notes,
    fixedSource: fixResult.fixedSource,
    appliedFixes: fixResult.appliedFixes,
    skippedFixes: fixResult.skippedFixes,
    warnings: [...fixResult.warnings, ...validation.warnings],
    diff: createSourceDiff(input.javaSource, fixResult.fixedSource, input.originalFileName, outputFileName),
    outputFileName
  };
}

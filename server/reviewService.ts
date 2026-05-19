import type { ReviewResponse, SonarIssue } from "../shared/types.js";
import { createSourceDiff } from "./diff.js";
import { outputFileNameFor, type ReviewAttachment } from "./fileUtils.js";
import type { ReviewClient } from "./reviewClient.js";
import type { ExtractedIssues } from "./schemas.js";
import { validateFixedSource } from "./sourceValidation.js";

export interface ReviewJavaSourceInput {
  javaSource: string;
  reviewAttachment: ReviewAttachment;
  originalFileName: string;
  outputFileName?: string;
  onStatus?: (message: string) => void;
  onChunk?: (stage: "report-extraction" | "test-generation", chunk: string) => void;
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
  const extraction = await extractIssues(input, client);
  const outputFileName = input.outputFileName ?? outputFileNameFor(input.originalFileName);

  if (extraction.issues.length === 0) {
    input.onStatus?.("未识别到可用于生成单测的 SonarLint 报告项。");
    return {
      issues: [],
      notes: extraction.notes,
      fixedSource: input.javaSource,
      appliedFixes: [],
      skippedFixes: [],
      warnings: ["No visible testable SonarLint report items were extracted from the attachment."],
      diff: "",
      outputFileName
    };
  }

  input.onStatus?.(`识别到 ${extraction.issues.length} 个报告项，正在生成单元测试...`);
  const fixResult = await client.fixSource({
    javaSource: input.javaSource,
    issues: extraction.issues,
    ...(input.onChunk ? { onChunk: (chunk: string) => input.onChunk?.("test-generation", chunk) } : {})
  });
  const validation = validateFixedSource(input.javaSource, fixResult.fixedSource);
  input.onStatus?.("单元测试预览生成完成。");

  return {
    issues: extraction.issues,
    notes: extraction.notes,
    fixedSource: fixResult.fixedSource,
    appliedFixes: fixResult.appliedFixes,
    skippedFixes: fixResult.skippedFixes,
    warnings: [...fixResult.warnings, ...validation.warnings],
    diff: createSourceDiff("", fixResult.fixedSource, "/dev/null", outputFileName),
    outputFileName
  };
}

async function extractIssues(
  input: ReviewJavaSourceInput,
  client: ReviewClient
): Promise<ExtractedIssues> {
  input.onStatus?.(
    `正在提取 SonarLint 报告项（Java ${input.javaSource.length} 字符，${attachmentSummary(input.reviewAttachment)}）...`
  );

  if (input.reviewAttachment.kind === "pdf") {
    const localExtraction = extractIssuesFromPdfText(input.reviewAttachment.text);
    if (localExtraction.issues.length > 0) {
      input.onStatus?.(
        `已从 PDF 文本直接识别 ${localExtraction.issues.length} 个报告项，跳过模型提取。`
      );
      return localExtraction;
    }
    input.onStatus?.("PDF 文本中没有直接识别到报告项，改用模型提取。");
  }

  return client.extractIssues({
    javaSource: input.javaSource,
    reviewAttachment: input.reviewAttachment,
    ...(input.onChunk ? { onChunk: (chunk: string) => input.onChunk?.("report-extraction", chunk) } : {})
  });
}

function attachmentSummary(attachment: ReviewAttachment): string {
  return attachment.kind === "pdf" ? `PDF 文本 ${attachment.text.length} 字符` : "图片输入";
}

function extractIssuesFromPdfText(text: string): ExtractedIssues {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const issues: ExtractedIssues["issues"] = [];
  const seen = new Set<string>();

  lines.forEach((line, index) => {
    const window = lines.slice(Math.max(0, index - 4), Math.min(lines.length, index + 6));
    const locationLine = extractIssueLine(window);
    const sonarRuleId = extractRuleId(line, window);
    if (sonarRuleId) {
      const message = extractIssueMessage(sonarRuleId, line, window);
      const key = `${sonarRuleId}-${message}-${locationLine ?? ""}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);

      issues.push({
        ruleId: sonarRuleId,
        severity: extractSeverity(window),
        message,
        location: {
          line: locationLine,
          column: null,
          method: null,
          snippet: null
        },
        suggestedFix:
          extractSuggestedFix(window) ?? "Generate a focused unit test around this reported behavior when testable.",
        confidence: 0.76
      });
      return;
    }

    const isCoverageContext = /(uncovered|not covered|missed|coverage|jacoco|red|未覆盖|覆盖率|红色)/i.test(
      window.join(" ")
    );
    if (!locationLine || !isCoverageContext) {
      return;
    }

    const message = extractIssueMessage("coverage", line, window);
    const key = `coverage-${message}-${locationLine}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);

    issues.push({
      ruleId: "coverage:uncovered-line",
      severity: extractSeverity(window),
      message,
      location: {
        line: locationLine,
        column: null,
        method: null,
        snippet: null
      },
      suggestedFix: extractSuggestedFix(window) ?? "Add or extend unit tests that execute this uncovered code path.",
      confidence: 0.72
    });
  });

  return {
    issues,
    notes:
      issues.length > 0
        ? ["Report items were extracted locally from PDF text before calling the model."]
        : []
  };
}

function extractRuleId(line: string, nearbyLines: string[]): string | null {
  const javaRuleMatch = line.match(/\bjava\s*[:：]?\s*S\s*(\d{2,5})\b/i);
  if (javaRuleMatch?.[1]) {
    return `java:S${javaRuleMatch[1]}`;
  }

  const shortRuleMatch = line.match(/\bS\s*(\d{2,5})\b/i);
  if (!shortRuleMatch?.[1]) {
    return null;
  }

  const context = nearbyLines.join(" ").toLowerCase();
  if (!/(sonar|java|rule|issue|code smell|bug|vulnerability|security hotspot|major|minor|critical|blocker)/i.test(context)) {
    return null;
  }

  return `java:S${shortRuleMatch[1]}`;
}

function extractIssueMessage(ruleId: string, line: string, nearbyLines: string[]): string {
  const afterRule = line
    .slice(line.toLowerCase().indexOf(ruleId.toLowerCase()) + ruleId.length)
    .replace(/^[-:;,\s]+/, "")
    .trim();
  if (isUsefulMessage(afterRule)) {
    return afterRule;
  }

  const messageLine = nearbyLines.find((candidate) => {
    if (candidate.includes(ruleId)) {
      return false;
    }
    return isUsefulMessage(candidate) && !/^(major|minor|critical|blocker|info|severity)$/i.test(candidate);
  });

  return messageLine ?? `Uncovered code line ${extractIssueLine(nearbyLines) ?? ""}`.trim();
}

function isUsefulMessage(text: string): boolean {
  return text.length >= 8 && !/^(rule|severity|line|file|class|method)\b/i.test(text);
}

function extractIssueLine(lines: string[]): number | null {
  for (const line of lines) {
    const match =
      line.match(/\b(?:line|行)\s*[:#]?\s*(\d+)\b/i) ??
      line.match(/\bL(?:ine)?\s*(\d+)\b/i) ??
      line.match(/^\s*(\d{1,5})\s*[:|]/);
    if (match?.[1]) {
      return Number.parseInt(match[1], 10);
    }
  }
  return null;
}

function extractSeverity(lines: string[]): SonarIssue["severity"] {
  const joined = lines.join(" ").toLowerCase();
  if (joined.includes("blocker")) {
    return "blocker";
  }
  if (joined.includes("critical")) {
    return "critical";
  }
  if (joined.includes("major")) {
    return "major";
  }
  if (joined.includes("minor")) {
    return "minor";
  }
  if (joined.includes("info")) {
    return "info";
  }
  return "unknown";
}

function extractSuggestedFix(lines: string[]): string | null {
  const fixLine = lines.find((line) =>
    /\b(test|unit|cover|coverage|assert|mock|case|scenario|测试|单测|覆盖|断言|场景)\b/i.test(line)
  );
  return fixLine ?? null;
}

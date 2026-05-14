import { z } from "zod";

export const SeveritySchema = z.enum([
  "blocker",
  "critical",
  "major",
  "minor",
  "info",
  "unknown"
]);

export const SonarIssueLocationSchema = z
  .object({
    line: z.number().int().positive().nullable(),
    column: z.number().int().positive().nullable(),
    method: z.string().nullable(),
    snippet: z.string().nullable()
  })
  .strict();

export const SonarIssueSchema = z
  .object({
    ruleId: z.string().nullable(),
    severity: SeveritySchema,
    message: z.string().min(1),
    location: SonarIssueLocationSchema.nullable(),
    suggestedFix: z.string().nullable(),
    confidence: z.number().min(0).max(1)
  })
  .strict();

export const ExtractedIssuesSchema = z
  .object({
    issues: z.array(SonarIssueSchema),
    notes: z.array(z.string())
  })
  .strict();

export const AppliedFixSchema = z
  .object({
    issueIndex: z.number().int().min(0),
    summary: z.string().min(1)
  })
  .strict();

export const SkippedFixSchema = z
  .object({
    issueIndex: z.number().int().min(0),
    reason: z.string().min(1)
  })
  .strict();

export const FixResultSchema = z
  .object({
    fixedSource: z.string().min(1),
    appliedFixes: z.array(AppliedFixSchema),
    skippedFixes: z.array(SkippedFixSchema),
    warnings: z.array(z.string())
  })
  .strict();

export const PathReviewRequestSchema = z
  .object({
    javaPath: z.string().min(1),
    screenshotPath: z.string().min(1),
    outputPath: z.string().optional()
  })
  .strict();

export type ExtractedIssues = z.infer<typeof ExtractedIssuesSchema>;
export type FixResult = z.infer<typeof FixResultSchema>;

const nullableString = { type: ["string", "null"] };
const nullablePositiveInteger = { type: ["integer", "null"], minimum: 1 };

export const issueExtractionJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["issues", "notes"],
  properties: {
    issues: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "ruleId",
          "severity",
          "message",
          "location",
          "suggestedFix",
          "confidence"
        ],
        properties: {
          ruleId: nullableString,
          severity: {
            type: "string",
            enum: ["blocker", "critical", "major", "minor", "info", "unknown"]
          },
          message: { type: "string" },
          location: {
            type: ["object", "null"],
            additionalProperties: false,
            required: ["line", "column", "method", "snippet"],
            properties: {
              line: nullablePositiveInteger,
              column: nullablePositiveInteger,
              method: nullableString,
              snippet: nullableString
            }
          },
          suggestedFix: nullableString,
          confidence: { type: "number", minimum: 0, maximum: 1 }
        }
      }
    },
    notes: {
      type: "array",
      items: { type: "string" }
    }
  }
} as const;

export const fixResultJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["fixedSource", "appliedFixes", "skippedFixes", "warnings"],
  properties: {
    fixedSource: { type: "string" },
    appliedFixes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["issueIndex", "summary"],
        properties: {
          issueIndex: { type: "integer", minimum: 0 },
          summary: { type: "string" }
        }
      }
    },
    skippedFixes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["issueIndex", "reason"],
        properties: {
          issueIndex: { type: "integer", minimum: 0 },
          reason: { type: "string" }
        }
      }
    },
    warnings: {
      type: "array",
      items: { type: "string" }
    }
  }
} as const;

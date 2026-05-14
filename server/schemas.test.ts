import { describe, expect, it } from "vitest";
import { ExtractedIssuesSchema, FixResultSchema } from "./schemas.js";

describe("schemas", () => {
  it("validates extracted SonarLint issues", () => {
    const parsed = ExtractedIssuesSchema.parse({
      issues: [
        {
          ruleId: "java:S2259",
          severity: "major",
          message: "A null pointer could be thrown.",
          location: { line: 12, column: null, method: "read", snippet: "value.toString()" },
          suggestedFix: "Add a null guard.",
          confidence: 0.92
        }
      ],
      notes: []
    });

    expect(parsed.issues[0].severity).toBe("major");
  });

  it("rejects invalid confidence values", () => {
    expect(() =>
      ExtractedIssuesSchema.parse({
        issues: [
          {
            ruleId: null,
            severity: "minor",
            message: "message",
            location: null,
            suggestedFix: null,
            confidence: 2
          }
        ],
        notes: []
      })
    ).toThrow();
  });

  it("validates fix results", () => {
    const parsed = FixResultSchema.parse({
      fixedSource: "class Example {}\n",
      appliedFixes: [{ issueIndex: 0, summary: "Removed unused code." }],
      skippedFixes: [],
      warnings: []
    });

    expect(parsed.appliedFixes).toHaveLength(1);
  });
});

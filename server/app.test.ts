import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SonarIssue } from "../shared/types.js";
import { createApp } from "./app.js";
import type { ReviewClient } from "./reviewClient.js";

const sampleIssue: SonarIssue = {
  ruleId: "java:S1168",
  severity: "major",
  message: "Return an empty collection instead of null.",
  location: { line: 3, column: null, method: "items", snippet: "return null;" },
  suggestedFix: "Return Collections.emptyList().",
  confidence: 0.97
};

function createMockClient(): ReviewClient {
  return {
    extractIssues: vi.fn(async () => ({
      issues: [sampleIssue],
      notes: ["visible issue"]
    })),
    fixSource: vi.fn(async ({ javaSource }) => ({
      fixedSource: javaSource.replace("return null;", "return java.util.Collections.emptyList();"),
      appliedFixes: [{ issueIndex: 0, summary: "Returned an empty collection." }],
      skippedFixes: [],
      warnings: []
    }))
  };
}

describe("app routes", () => {
  const tempRoots: string[] = [];

  afterEach(async () => {
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("reviews uploaded Java and screenshot files", async () => {
    const app = createApp({ reviewClient: createMockClient() });

    const response = await request(app)
      .post("/api/review/upload")
      .attach("javaFile", Buffer.from("class Sample { Object items() { return null; } }\n"), {
        filename: "Sample.java",
        contentType: "text/x-java-source"
      })
      .attach("screenshotFile", Buffer.from([137, 80, 78, 71]), {
        filename: "review.png",
        contentType: "image/png"
      })
      .expect(200);

    expect(response.body.jobId).toBeTruthy();
    expect(response.body.outputFileName).toBe("Sample.sonarlint.fixed.java");
    expect(response.body.appliedFixes).toHaveLength(1);
    expect(response.body.diff).toContain("Collections.emptyList");
    expect(response.body.downloadUrl).toContain("/api/jobs/");
  });

  it("previews path mode without writing, then saves after confirmation", async () => {
    const tempRoot = path.resolve(".tmp-tests", randomUUID());
    tempRoots.push(tempRoot);
    await fs.mkdir(tempRoot, { recursive: true });

    const javaPath = path.join(tempRoot, "Sample.java");
    const screenshotPath = path.join(tempRoot, "review.png");
    const outputPath = path.join(tempRoot, "Sample.sonarlint.fixed.java");
    await fs.writeFile(javaPath, "class Sample { Object items() { return null; } }\n");
    await fs.writeFile(screenshotPath, Buffer.from([137, 80, 78, 71]));

    const app = createApp({ reviewClient: createMockClient() });
    const preview = await request(app)
      .post("/api/review/path")
      .send({ javaPath, screenshotPath })
      .expect(200);

    await expect(fs.access(outputPath)).rejects.toThrow();
    expect(preview.body.outputPath).toBe(outputPath);

    const save = await request(app).post(`/api/jobs/${preview.body.jobId}/save`).expect(200);

    expect(save.body.savedPath).toBe(outputPath);
    await expect(fs.readFile(outputPath, "utf8")).resolves.toContain("Collections.emptyList");
  });

  it("reports missing API key when no review client is configured", async () => {
    const previousLlmKey = process.env.LLM_API_KEY;
    const previousDeepSeekKey = process.env.DEEPSEEK_API_KEY;
    const previousOpenAiKey = process.env.OPENAI_API_KEY;
    delete process.env.LLM_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.OPENAI_API_KEY;

    const app = createApp();
    const response = await request(app)
      .post("/api/review/upload")
      .attach("javaFile", Buffer.from("class Sample {}\n"), "Sample.java")
      .attach("screenshotFile", Buffer.from([137, 80, 78, 71]), "review.png")
      .expect(500);

    if (previousLlmKey === undefined) {
      delete process.env.LLM_API_KEY;
    } else {
      process.env.LLM_API_KEY = previousLlmKey;
    }
    if (previousDeepSeekKey === undefined) {
      delete process.env.DEEPSEEK_API_KEY;
    } else {
      process.env.DEEPSEEK_API_KEY = previousDeepSeekKey;
    }
    if (previousOpenAiKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = previousOpenAiKey;
    }
    expect(response.body.error).toContain("DEEPSEEK_API_KEY");
  });
});

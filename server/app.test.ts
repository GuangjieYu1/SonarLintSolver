import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SonarIssue } from "../shared/types.js";
import { createApp } from "./app.js";
import type { ReviewClient } from "./reviewClient.js";

const sampleIssue: SonarIssue = {
  ruleId: "coverage:uncovered-line",
  severity: "major",
  message: "Line 3 is not covered by unit tests.",
  location: { line: 3, column: null, method: "items", snippet: "return null;" },
  suggestedFix: "Add a unit test that executes items().",
  confidence: 0.97
};

function createMockClient(): ReviewClient {
  return {
    extractIssues: vi.fn(async ({ onChunk }) => {
      onChunk?.('{"issues":[{"ruleId":"coverage:uncovered-line"}]');
      return {
        issues: [sampleIssue],
        notes: ["visible issue"]
      };
    }),
    fixSource: vi.fn(async ({ javaSource, onChunk }) => {
      onChunk?.('{"fixedSource":"class SampleTest"}');
      return {
        fixedSource: "import org.junit.jupiter.api.Test;\n\nclass SampleTest {\n  @Test\n  void coversItems() {\n    new Sample().items();\n  }\n}\n",
        appliedFixes: [{ issueIndex: 0, summary: "Added a unit test for items()." }],
        skippedFixes: [],
        warnings: []
      };
    })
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
    expect(response.body.outputFileName).toBe("SampleTest.java");
    expect(response.body.appliedFixes).toHaveLength(1);
    expect(response.body.diff).toContain("SampleTest");
    expect(response.body.downloadUrl).toContain("/api/jobs/");
  });

  it("reviews uploaded Java and PDF files", async () => {
    const client = createMockClient();
    const app = createApp({ reviewClient: client });

    await request(app)
      .post("/api/review/upload")
      .attach("javaFile", Buffer.from("class Sample { Object items() { return null; } }\n"), {
        filename: "Sample.java",
        contentType: "text/x-java-source"
      })
      .attach("screenshotFile", samplePdfBuffer(), {
        filename: "review.pdf",
        contentType: "application/pdf"
      })
      .expect(200);

    expect(client.extractIssues).not.toHaveBeenCalled();
    expect(client.fixSource).toHaveBeenCalledWith(
      expect.objectContaining({
        issues: [
          expect.objectContaining({
            ruleId: "java:S125",
            message: expect.stringContaining("commented-out")
          })
        ]
      })
    );
  });

  it("streams uploaded review progress and the final job", async () => {
    const app = createApp({ reviewClient: createMockClient() });

    const response = await request(app)
      .post("/api/review/upload/stream")
      .attach("javaFile", Buffer.from("class Sample { Object items() { return null; } }\n"), {
        filename: "Sample.java",
        contentType: "text/x-java-source"
      })
      .attach("screenshotFile", Buffer.from([137, 80, 78, 71]), {
        filename: "review.png",
        contentType: "image/png"
      })
      .expect(200);

    expect(response.headers["content-type"]).toContain("application/x-ndjson");
    expect(response.text).toContain('"type":"status"');
    expect(response.text).toContain('"type":"chunk"');
    expect(response.text).toContain('"type":"done"');
    expect(response.text).toContain("SampleTest.java");
  });

  it("previews path mode without writing, then saves after confirmation", async () => {
    const tempRoot = path.resolve(".tmp-tests", randomUUID());
    tempRoots.push(tempRoot);
    await fs.mkdir(tempRoot, { recursive: true });

    const javaPath = path.join(tempRoot, "Sample.java");
    const screenshotPath = path.join(tempRoot, "review.png");
    const outputPath = path.join(tempRoot, "SampleTest.java");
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
    await expect(fs.readFile(outputPath, "utf8")).resolves.toContain("SampleTest");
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

function samplePdfBuffer(): Buffer {
  return Buffer.from(
    [
      "%PDF-1.4",
      "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
      "2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj",
      "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>endobj",
      "4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj",
      "5 0 obj<</Length 59>>stream",
      "BT /F1 12 Tf 72 720 Td (java:S125 This block of commented-out lines of code should be removed. line 3) Tj ET",
      "endstream",
      "endobj",
      "trailer<</Root 1 0 R>>",
      "%%EOF"
    ].join("\n")
  );
}

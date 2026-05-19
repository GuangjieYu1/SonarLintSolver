import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultFixedPath,
  inferReviewAttachmentMimeType,
  outputFileNameFor,
  reviewAttachmentBufferToInput,
  resolveOutputPath,
  validateJavaBuffer
} from "./fileUtils.js";

describe("fileUtils", () => {
  it("creates non-overwriting default fixed names", () => {
    expect(outputFileNameFor("Example.java")).toBe("ExampleTest.java");
    expect(defaultFixedPath(path.join("src", "Example.java"))).toContain(
      path.join("src", "ExampleTest.java")
    );
  });

  it("rejects output paths that equal the source path", () => {
    const javaPath = path.resolve("Sample.java");
    expect(() => resolveOutputPath(javaPath, javaPath)).toThrow(/must not overwrite/);
  });

  it("validates Java input type and content", () => {
    expect(validateJavaBuffer(Buffer.from("class Sample {}\n"), "Sample.java")).toContain("Sample");
    expect(() => validateJavaBuffer(Buffer.from("class Sample {}\n"), "Sample.txt")).toThrow(
      /\.java/
    );
    expect(() => validateJavaBuffer(Buffer.from(""), "Sample.java")).toThrow(/empty/);
  });

  it("accepts supported review attachment image extensions", () => {
    expect(inferReviewAttachmentMimeType("review.png")).toBe("image/png");
    expect(inferReviewAttachmentMimeType("review.jpeg")).toBe("image/jpeg");
    expect(() => inferReviewAttachmentMimeType("review.bmp")).toThrow(/PNG/);
  });

  it("accepts PDF review attachments", async () => {
    expect(inferReviewAttachmentMimeType("review.pdf")).toBe("application/pdf");
    await expect(reviewAttachmentBufferToInput(samplePdfBuffer(), "review.pdf")).resolves.toMatchObject({
      kind: "pdf",
      fileName: "review.pdf",
      text: expect.stringContaining("java:S1168")
    });
    expect(() => inferReviewAttachmentMimeType("review.txt")).toThrow(/PDF/);
  });
});

export function samplePdfBuffer(): Buffer {
  return Buffer.from(
    [
      "%PDF-1.4",
      "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
      "2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj",
      "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>endobj",
      "4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj",
      "5 0 obj<</Length 59>>stream",
      "BT /F1 12 Tf 72 720 Td (java:S1168 Return empty collection) Tj ET",
      "endstream",
      "endobj",
      "trailer<</Root 1 0 R>>",
      "%%EOF"
    ].join("\n")
  );
}

import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultFixedPath,
  inferImageMimeType,
  outputFileNameFor,
  resolveOutputPath,
  validateJavaBuffer
} from "./fileUtils.js";

describe("fileUtils", () => {
  it("creates non-overwriting default fixed names", () => {
    expect(outputFileNameFor("Example.java")).toBe("Example.sonarlint.fixed.java");
    expect(defaultFixedPath(path.join("src", "Example.java"))).toContain(
      path.join("src", "Example.sonarlint.fixed.java")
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

  it("accepts supported screenshot image extensions", () => {
    expect(inferImageMimeType("review.png")).toBe("image/png");
    expect(inferImageMimeType("review.jpeg")).toBe("image/jpeg");
    expect(() => inferImageMimeType("review.bmp")).toThrow(/PNG/);
  });
});

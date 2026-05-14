import { describe, expect, it } from "vitest";
import { createSourceDiff } from "./diff.js";

describe("createSourceDiff", () => {
  it("returns an empty diff when source is unchanged", () => {
    expect(createSourceDiff("class A {}\n", "class A {}\n", "A.java", "A.fixed.java")).toBe("");
  });

  it("creates a unified diff for changed source", () => {
    const diff = createSourceDiff(
      "class A { String x() { return null; } }\n",
      "class A { String x() { return \"\"; } }\n",
      "A.java",
      "A.sonarlint.fixed.java"
    );

    expect(diff).toContain("--- A.java");
    expect(diff).toContain("+++ A.sonarlint.fixed.java");
    expect(diff).toContain("+class A { String x() { return \"\"; } }");
  });
});

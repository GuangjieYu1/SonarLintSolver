// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";

describe("App", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("switches between upload and path input modes", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole("tab", { name: /上传文件/ }).getAttribute("aria-selected")).toBe(
      "true"
    );

    await user.click(screen.getByRole("tab", { name: /本机路径/ }));

    expect(screen.getByRole("tab", { name: /本机路径/ }).getAttribute("aria-selected")).toBe(
      "true"
    );
    expect(screen.getByPlaceholderText(/sonarlint\.fixed\.java/)).toBeTruthy();
  });

  it("renders review results after a path-mode submit", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            jobId: "job-1",
            mode: "path",
            issues: [
              {
                ruleId: "java:S1168",
                severity: "major",
                message: "Return an empty collection instead of null.",
                location: { line: 3, column: null, method: "items", snippet: "return null;" },
                suggestedFix: "Return an empty collection.",
                confidence: 0.95
              }
            ],
            notes: [],
            appliedFixes: [{ issueIndex: 0, summary: "Returned an empty collection." }],
            skippedFixes: [],
            warnings: [],
            diff: "--- Sample.java\n+++ Sample.sonarlint.fixed.java\n+return Collections.emptyList();",
            outputFileName: "Sample.sonarlint.fixed.java",
            outputPath: "D:\\Projects\\Sample.sonarlint.fixed.java",
            downloadUrl: "/api/jobs/job-1/download"
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
    );

    render(<App />);
    await user.click(screen.getByRole("tab", { name: /本机路径/ }));
    await user.type(screen.getByLabelText("Java 文件路径"), "D:\\Projects\\Sample.java");
    await user.type(screen.getByLabelText("截图路径"), "D:\\Projects\\review.png");
    await user.click(screen.getByRole("button", { name: /生成预览/ }));

    await waitFor(() => expect(screen.getByText("修复预览")).toBeTruthy());
    expect(screen.getAllByText(/Return an empty collection/).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("diff 预览").textContent).toContain("Collections.emptyList");
  });
});

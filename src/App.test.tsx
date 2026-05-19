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
    expect(screen.getByPlaceholderText(/\*Test\.java/)).toBeTruthy();
  });

  it("renders review results after a path-mode submit", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          [
            JSON.stringify({ type: "status", message: "正在提取 SonarLint 报告项..." }),
            JSON.stringify({ type: "chunk", stage: "report-extraction", chunk: "{\"issues\":[]" }),
            JSON.stringify({
              type: "done",
              review: {
                jobId: "job-1",
                mode: "path",
                issues: [
                  {
                    ruleId: "coverage:uncovered-line",
                    severity: "major",
                    message: "Line 3 is not covered by unit tests.",
                    location: { line: 3, column: null, method: "items", snippet: "return null;" },
                    suggestedFix: "Add a unit test that executes items().",
                    confidence: 0.95
                  }
                ],
                notes: [],
                appliedFixes: [{ issueIndex: 0, summary: "Added a unit test." }],
                skippedFixes: [],
                warnings: [],
                diff: "--- /dev/null\n+++ SampleTest.java\n+class SampleTest {}",
                outputFileName: "SampleTest.java",
                outputPath: "D:\\Projects\\SampleTest.java",
                downloadUrl: "/api/jobs/job-1/download"
              }
            })
          ].join("\n"),
          { status: 200, headers: { "Content-Type": "application/x-ndjson" } }
        )
      )
    );

    render(<App />);
    await user.click(screen.getByRole("tab", { name: /本机路径/ }));
    await user.type(screen.getByLabelText("Java 文件路径"), "D:\\Projects\\Sample.java");
    await user.type(screen.getByLabelText("SonarLint 报告截图或 PDF 路径"), "D:\\Projects\\sonarlint-report.pdf");
    await user.click(screen.getByRole("button", { name: /生成预览/ }));

    await waitFor(() => expect(screen.getByText("单元测试预览")).toBeTruthy());
    expect(screen.getAllByText(/not covered by unit tests/).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("diff 预览").textContent).toContain("SampleTest");
    expect(screen.getByLabelText("模型流式输出").textContent).toContain("issues");
  });
});

import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  FolderOpen,
  Image,
  Loader2,
  Play,
  Save,
  Upload
} from "lucide-react";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import type { ReviewResponse, SonarIssue } from "../shared/types";
import { reviewPath, reviewUpload, saveJob } from "./api";

type InputMode = "upload" | "path";

export default function App() {
  const [mode, setMode] = useState<InputMode>("upload");
  const [javaFile, setJavaFile] = useState<File | null>(null);
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [javaPath, setJavaPath] = useState("");
  const [screenshotPath, setScreenshotPath] = useState("");
  const [outputPath, setOutputPath] = useState("");
  const [review, setReview] = useState<ReviewResponse | null>(null);
  const [error, setError] = useState("");
  const [isReviewing, setIsReviewing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savedPath, setSavedPath] = useState("");

  const canSubmit = useMemo(() => {
    if (isReviewing) {
      return false;
    }
    return mode === "upload"
      ? Boolean(javaFile && screenshotFile)
      : Boolean(javaPath.trim() && screenshotPath.trim());
  }, [isReviewing, javaFile, javaPath, mode, screenshotFile, screenshotPath]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setReview(null);
    setSavedPath("");
    setIsReviewing(true);

    try {
      const nextReview =
        mode === "upload"
          ? await reviewUpload(requiredFile(javaFile, "Java file"), requiredFile(screenshotFile, "Screenshot file"))
          : await reviewPath({
              javaPath: javaPath.trim(),
              screenshotPath: screenshotPath.trim(),
              outputPath: outputPath.trim() || undefined
            });
      setReview(nextReview);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "请求失败。");
    } finally {
      setIsReviewing(false);
    }
  }

  async function handleSave() {
    if (!review) {
      return;
    }

    setError("");
    setSavedPath("");
    setIsSaving(true);
    try {
      const result = await saveJob(review.jobId);
      setSavedPath(result.savedPath);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败。");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <FileCode2 aria-hidden="true" />
          <div>
            <h1>SonarLint Java Fixer</h1>
            <span>本地截图修复工作台</span>
          </div>
        </div>
        <div className="model-pill">DeepSeek V4</div>
      </header>

      <main className="workspace">
        <section className="surface input-pane" aria-label="输入">
          <div className="segmented" role="tablist" aria-label="输入模式">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "upload"}
              className={mode === "upload" ? "active" : ""}
              onClick={() => setMode("upload")}
            >
              <Upload aria-hidden="true" />
              上传文件
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "path"}
              className={mode === "path" ? "active" : ""}
              onClick={() => setMode("path")}
            >
              <FolderOpen aria-hidden="true" />
              本机路径
            </button>
          </div>

          <form className="input-form" onSubmit={handleSubmit}>
            {mode === "upload" ? (
              <div className="field-grid">
                <FilePicker
                  icon={<FileCode2 aria-hidden="true" />}
                  label="Java 类文件"
                  accept=".java,text/x-java-source,text/plain"
                  file={javaFile}
                  onChange={setJavaFile}
                />
                <FilePicker
                  icon={<Image aria-hidden="true" />}
                  label="SonarLint 截图"
                  accept="image/png,image/jpeg,image/webp"
                  file={screenshotFile}
                  onChange={setScreenshotFile}
                />
              </div>
            ) : (
              <div className="path-fields">
                <label>
                  <span>Java 文件路径</span>
                  <input
                    value={javaPath}
                    onChange={(event) => setJavaPath(event.target.value)}
                    placeholder="D:\Projects\Example.java"
                  />
                </label>
                <label>
                  <span>截图路径</span>
                  <input
                    value={screenshotPath}
                    onChange={(event) => setScreenshotPath(event.target.value)}
                    placeholder="D:\Projects\sonarlint.png"
                  />
                </label>
                <label>
                  <span>输出路径</span>
                  <input
                    value={outputPath}
                    onChange={(event) => setOutputPath(event.target.value)}
                    placeholder="留空则生成 .sonarlint.fixed.java"
                  />
                </label>
              </div>
            )}

            <button className="primary-action" type="submit" disabled={!canSubmit}>
              {isReviewing ? <Loader2 className="spin" aria-hidden="true" /> : <Play aria-hidden="true" />}
              生成预览
            </button>
          </form>

          {error && (
            <div className="notice error" role="alert">
              <AlertTriangle aria-hidden="true" />
              {error}
            </div>
          )}
        </section>

        <section className="surface result-pane" aria-label="结果">
          {review ? (
            <ReviewResult
              review={review}
              isSaving={isSaving}
              savedPath={savedPath}
              onSave={handleSave}
            />
          ) : (
            <div className="empty-state">
              <CheckCircle2 aria-hidden="true" />
              <p>等待生成预览</p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

interface FilePickerProps {
  icon: ReactNode;
  label: string;
  accept: string;
  file: File | null;
  onChange: (file: File | null) => void;
}

function FilePicker({ icon, label, accept, file, onChange }: FilePickerProps) {
  return (
    <label className="file-picker">
      <span className="file-picker-label">
        {icon}
        {label}
      </span>
      <input
        type="file"
        accept={accept}
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
      />
      <strong>{file?.name ?? "未选择"}</strong>
    </label>
  );
}

interface ReviewResultProps {
  review: ReviewResponse;
  isSaving: boolean;
  savedPath: string;
  onSave: () => void;
}

function ReviewResult({ review, isSaving, savedPath, onSave }: ReviewResultProps) {
  return (
    <div className="review-result">
      <div className="result-header">
        <div>
          <h2>修复预览</h2>
          <span>{review.outputPath ?? review.outputFileName}</span>
        </div>
        <div className="result-actions">
          <a className="icon-button" href={review.downloadUrl}>
            <Download aria-hidden="true" />
            下载
          </a>
          {review.mode === "path" && (
            <button className="icon-button" type="button" onClick={onSave} disabled={isSaving}>
              {isSaving ? <Loader2 className="spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
              保存
            </button>
          )}
        </div>
      </div>

      {savedPath && (
        <div className="notice success">
          <CheckCircle2 aria-hidden="true" />
          已保存到 {savedPath}
        </div>
      )}

      <div className="metrics">
        <Metric label="问题" value={review.issues.length} />
        <Metric label="已修复" value={review.appliedFixes.length} />
        <Metric label="跳过" value={review.skippedFixes.length} />
        <Metric label="警告" value={review.warnings.length} />
      </div>

      <IssueList issues={review.issues} notes={review.notes} />
      <ChangeSummary review={review} />
      <DiffViewer diff={review.diff} />
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="metric">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function IssueList({ issues, notes }: { issues: SonarIssue[]; notes: string[] }) {
  return (
    <section className="result-section">
      <h3>SonarLint 提示</h3>
      {issues.length === 0 ? (
        <p className="muted">未识别到可见问题。</p>
      ) : (
        <ol className="issue-list">
          {issues.map((issue, index) => (
            <li key={`${issue.message}-${index}`}>
              <div className="issue-title">
                <span className={`severity ${issue.severity}`}>{issue.severity}</span>
                <strong>{issue.message}</strong>
              </div>
              <div className="issue-meta">
                {issue.ruleId && <span>{issue.ruleId}</span>}
                {formatLocation(issue) && <span>{formatLocation(issue)}</span>}
                <span>confidence {Math.round(issue.confidence * 100)}%</span>
              </div>
              {issue.suggestedFix && <p>{issue.suggestedFix}</p>}
            </li>
          ))}
        </ol>
      )}
      {notes.length > 0 && <p className="muted">{notes.join(" ")}</p>}
    </section>
  );
}

function ChangeSummary({ review }: { review: ReviewResponse }) {
  return (
    <section className="result-section">
      <h3>修改摘要</h3>
      <SummaryList
        emptyText="没有已应用的修改。"
        items={review.appliedFixes.map((fix) => `#${fix.issueIndex + 1}: ${fix.summary}`)}
      />
      <SummaryList
        title="跳过"
        emptyText="没有跳过项。"
        items={review.skippedFixes.map((fix) => `#${fix.issueIndex + 1}: ${fix.reason}`)}
      />
      <SummaryList title="警告" emptyText="没有警告。" items={review.warnings} />
    </section>
  );
}

function SummaryList({
  title,
  items,
  emptyText
}: {
  title?: string;
  items: string[];
  emptyText: string;
}) {
  return (
    <div className="summary-block">
      {title && <h4>{title}</h4>}
      {items.length === 0 ? (
        <p className="muted">{emptyText}</p>
      ) : (
        <ul>
          {items.map((item, index) => (
            <li key={`${item}-${index}`}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DiffViewer({ diff }: { diff: string }) {
  const lines = diff ? diff.split("\n") : [];

  return (
    <section className="result-section diff-section">
      <h3>Diff</h3>
      {lines.length === 0 ? (
        <p className="muted">源文件没有变化。</p>
      ) : (
        <pre className="diff-viewer" aria-label="diff 预览">
          {lines.map((line, index) => (
            <span className={diffLineClass(line)} key={`${index}-${line}`}>
              {line || " "}
            </span>
          ))}
        </pre>
      )}
    </section>
  );
}

function diffLineClass(line: string): string {
  if (line.startsWith("+") && !line.startsWith("+++")) {
    return "diff-add";
  }
  if (line.startsWith("-") && !line.startsWith("---")) {
    return "diff-remove";
  }
  if (line.startsWith("@@")) {
    return "diff-hunk";
  }
  return "diff-context";
}

function formatLocation(issue: SonarIssue): string {
  const location = issue.location;
  if (!location) {
    return "";
  }

  const parts = [
    location.line ? `line ${location.line}` : "",
    location.column ? `col ${location.column}` : "",
    location.method ?? ""
  ].filter(Boolean);

  return parts.join(" / ");
}

function requiredFile(file: File | null, label: string): File {
  if (!file) {
    throw new Error(`${label} is required.`);
  }
  return file;
}

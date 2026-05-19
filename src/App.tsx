import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  FileText,
  FolderOpen,
  Loader2,
  Play,
  Save,
  Settings,
  Upload,
  X
} from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type {
  ModelConfigPayload,
  ModelConfigResponse,
  ReviewResponse,
  SonarIssue
} from "../shared/types";
import {
  getModelConfig,
  reviewPathStream,
  reviewUploadStream,
  saveJob,
  saveModelConfig,
  testModelConfig,
  type ReviewStreamStage
} from "./api";

type InputMode = "upload" | "path";
type ModelConfigField = keyof ModelConfigPayload;

const emptyModelConfig: ModelConfigResponse = {
  baseURL: "",
  port: "",
  model: "",
  hasApiKey: false
};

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
  const [streamStatus, setStreamStatus] = useState("等待模型输出");
  const [streamOutput, setStreamOutput] = useState("");
  const [modelConfig, setModelConfig] = useState<ModelConfigResponse>(emptyModelConfig);
  const [draftModelConfig, setDraftModelConfig] = useState<ModelConfigPayload>(emptyModelConfig);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isTestingModel, setIsTestingModel] = useState(false);
  const [isSavingModelConfig, setIsSavingModelConfig] = useState(false);
  const [configMessage, setConfigMessage] = useState("");
  const [configError, setConfigError] = useState("");
  const activeStreamStage = useRef<ReviewStreamStage | null>(null);

  const canSubmit = useMemo(() => {
    if (isReviewing) {
      return false;
    }
    return mode === "upload"
      ? Boolean(javaFile && screenshotFile)
      : Boolean(javaPath.trim() && screenshotPath.trim());
  }, [isReviewing, javaFile, javaPath, mode, screenshotFile, screenshotPath]);

  useEffect(() => {
    let isMounted = true;

    getModelConfig()
      .then((config) => {
        if (!isMounted) {
          return;
        }
        setModelConfig(config);
        setDraftModelConfig(toDraftModelConfig(config));
      })
      .catch((caught) => {
        if (!isMounted) {
          return;
        }
        setConfigError(
          caught instanceof Error ? `读取模型配置失败：${caught.message}` : "读取模型配置失败。"
        );
      });

    return () => {
      isMounted = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setReview(null);
    setSavedPath("");
    setStreamStatus("准备开始...");
    setStreamOutput("");
    activeStreamStage.current = null;
    setIsReviewing(true);

    try {
      const nextReview =
        mode === "upload"
          ? await reviewUploadStream(
              requiredFile(javaFile, "Java file"),
              requiredFile(screenshotFile, "Review attachment"),
              {
                onStatus: handleStreamStatus,
                onChunk: handleStreamChunk
              }
            )
          : await reviewPathStream(
              {
                javaPath: javaPath.trim(),
                screenshotPath: screenshotPath.trim(),
                outputPath: outputPath.trim() || undefined
              },
              {
                onStatus: handleStreamStatus,
                onChunk: handleStreamChunk
              }
            );
      setReview(nextReview);
      setStreamStatus("完成");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "请求失败。");
      setStreamStatus("已中断");
    } finally {
      setIsReviewing(false);
    }
  }

  function handleStreamStatus(message: string) {
    setStreamStatus(message);
    setStreamOutput((current) => `${current}${current ? "\n" : ""}[状态] ${message}\n`);
  }

  function handleStreamChunk(stage: ReviewStreamStage, chunk: string) {
    setStreamOutput((current) => {
      const stageHeading = activeStreamStage.current === stage ? "" : `\n[${streamStageLabel(stage)}]\n`;
      activeStreamStage.current = stage;
      return `${current}${stageHeading}${chunk}`;
    });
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

  function handleDraftModelConfigChange(field: ModelConfigField, value: string) {
    setDraftModelConfig((current) => ({
      ...current,
      [field]: value
    }));
    setConfigMessage("");
    setConfigError("");
  }

  async function handleTestModelConnection() {
    setConfigMessage("");
    setConfigError("");
    setIsTestingModel(true);
    try {
      const result = await testModelConfig(draftModelConfig);
      setConfigMessage(`连接成功，耗时 ${result.latencyMs} ms。${result.message}`);
    } catch (caught) {
      setConfigError(caught instanceof Error ? caught.message : "模型连接失败。");
    } finally {
      setIsTestingModel(false);
    }
  }

  async function handleSaveModelConfig() {
    setConfigMessage("");
    setConfigError("");
    setIsSavingModelConfig(true);
    try {
      const nextConfig = await saveModelConfig(draftModelConfig);
      setModelConfig(nextConfig);
      setDraftModelConfig(toDraftModelConfig(nextConfig));
      setConfigMessage("已保存模型配置，本次服务运行期间会使用该配置。");
    } catch (caught) {
      setConfigError(caught instanceof Error ? caught.message : "保存模型配置失败。");
    } finally {
      setIsSavingModelConfig(false);
    }
  }

  const modelLabel = modelConfig.model || draftModelConfig.model || "模型设置";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <FileCode2 aria-hidden="true" />
          <div>
            <h1>SonarLint Test Generator</h1>
            <span>根据 SonarLint 报告补充单元测试</span>
          </div>
        </div>
        <div className="topbar-actions">
          <button
            className="model-pill model-pill-button"
            type="button"
            aria-label="模型设置"
            aria-expanded={isSettingsOpen}
            aria-controls="model-settings-panel"
            onClick={() => setIsSettingsOpen((current) => !current)}
          >
            <Settings aria-hidden="true" />
            <span>{modelLabel}</span>
          </button>
          {isSettingsOpen && (
            <ModelSettingsPanel
              config={draftModelConfig}
              hasApiKey={modelConfig.hasApiKey}
              isTesting={isTestingModel}
              isSaving={isSavingModelConfig}
              message={configMessage}
              error={configError}
              onChange={handleDraftModelConfigChange}
              onTest={handleTestModelConnection}
              onSave={handleSaveModelConfig}
              onClose={() => setIsSettingsOpen(false)}
            />
          )}
        </div>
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
                  icon={<FileText aria-hidden="true" />}
                  label="SonarLint 报告截图或 PDF"
                  accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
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
                  <span>SonarLint 报告截图或 PDF 路径</span>
                  <input
                    value={screenshotPath}
                    onChange={(event) => setScreenshotPath(event.target.value)}
                    placeholder="D:\Projects\sonarlint-report.pdf"
                  />
                </label>
                <label>
                  <span>输出路径</span>
                  <input
                    value={outputPath}
                    onChange={(event) => setOutputPath(event.target.value)}
                    placeholder="留空则生成 *Test.java"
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

        <aside className="surface stream-pane" aria-label="模型输出">
          <LiveOutputPanel
            status={streamStatus}
            output={streamOutput}
            isReviewing={isReviewing}
          />
        </aside>
      </main>
    </div>
  );
}

function streamStageLabel(stage: ReviewStreamStage): string {
  return stage === "report-extraction" ? "报告提取" : "测试生成";
}

function toDraftModelConfig(config: ModelConfigResponse): ModelConfigPayload {
  return {
    baseURL: config.baseURL,
    port: config.port,
    model: config.model
  };
}

interface ModelSettingsPanelProps {
  config: ModelConfigPayload;
  hasApiKey: boolean;
  isTesting: boolean;
  isSaving: boolean;
  message: string;
  error: string;
  onChange: (field: ModelConfigField, value: string) => void;
  onTest: () => void;
  onSave: () => void;
  onClose: () => void;
}

function ModelSettingsPanel({
  config,
  hasApiKey,
  isTesting,
  isSaving,
  message,
  error,
  onChange,
  onTest,
  onSave,
  onClose
}: ModelSettingsPanelProps) {
  return (
    <form
      className="settings-panel"
      id="model-settings-panel"
      aria-label="模型配置"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div className="settings-header">
        <div>
          <h2>模型设置</h2>
          <span>配置 OpenAI 兼容接口</span>
        </div>
        <button className="settings-close" type="button" aria-label="关闭模型设置" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </div>

      <div className="settings-fields">
        <label>
          <span>模型地址</span>
          <input
            value={config.baseURL}
            onChange={(event) => onChange("baseURL", event.target.value)}
            placeholder="https://api.deepseek.com"
          />
        </label>
        <label>
          <span>Port</span>
          <input
            value={config.port}
            onChange={(event) => onChange("port", event.target.value)}
            inputMode="numeric"
            placeholder="留空使用默认端口"
          />
        </label>
        <label>
          <span>Model</span>
          <input
            value={config.model}
            onChange={(event) => onChange("model", event.target.value)}
            placeholder="deepseek-v4-pro"
          />
        </label>
      </div>

      {!hasApiKey && (
        <p className="settings-hint warning">未检测到 API Key，请先在 .env 配置 LLM_API_KEY。</p>
      )}
      {message && <p className="settings-hint success">{message}</p>}
      {error && <p className="settings-hint error">{error}</p>}

      <div className="settings-actions">
        <button className="secondary-action" type="button" onClick={onTest} disabled={isTesting || isSaving}>
          {isTesting ? <Loader2 className="spin" aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
          测试连接
        </button>
        <button className="secondary-action primary" type="submit" disabled={isSaving || isTesting}>
          {isSaving ? <Loader2 className="spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
          保存配置
        </button>
      </div>
    </form>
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

function LiveOutputPanel({
  status,
  output,
  isReviewing
}: {
  status: string;
  output: string;
  isReviewing: boolean;
}) {
  return (
    <div className="live-output">
      <div className="live-output-header">
        <div>
          <h2>模型输出</h2>
          <span>{status}</span>
        </div>
        {isReviewing && <Loader2 className="spin" aria-hidden="true" />}
      </div>
      <pre className="live-output-body" aria-label="模型流式输出">
        {output || "等待模型输出..."}
      </pre>
    </div>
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
          <h2>单元测试预览</h2>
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
        <Metric label="报告项" value={review.issues.length} />
        <Metric label="已补充" value={review.appliedFixes.length} />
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
      <h3>SonarLint 报告项</h3>
      {issues.length === 0 ? (
        <p className="muted">未识别到可用于生成单测的报告项。</p>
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
      <h3>测试补充摘要</h3>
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

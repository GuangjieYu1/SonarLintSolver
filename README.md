# SonarLint Test Generator

本地 Web 工具：输入一个 Java 类文件和 SonarLint/Sonar 报告截图或 PDF，提取报告项并生成对应的 Java 单元测试文件预览。

## 使用

1. 安装依赖：

   ```bash
   npm install
   ```

2. 配置环境变量：

   ```bash
   copy .env.example .env
   ```

   填入：

   ```env
   DEEPSEEK_API_KEY=your_api_key
   LLM_BASE_URL=https://api.deepseek.com
   LLM_MODEL=deepseek-v4-pro
   PORT=5174
   ```

3. 开发模式：

   ```bash
   npm run dev
   ```

   前端默认是 `http://127.0.0.1:5173/`，API 默认是 `http://127.0.0.1:5174/`。

4. 生产构建和启动：

   ```bash
   npm run build
   npm start
   ```

   构建后 Express 会托管前端和 API，访问 `http://127.0.0.1:5174/`。

## 功能

- 上传模式：上传 `.java` 文件和 PNG/JPG/JPEG/WEBP 报告截图或 PDF，生成 `*Test.java` 预览并下载。
- 路径模式：输入本机 Java 文件路径和报告截图/PDF 路径，先生成预览，确认后保存到默认同目录 `*Test.java` 或指定输出路径。
- 生成过程中会在右侧小窗流式显示模型原始输出和当前处理阶段。
- PDF 附件会先在后端抽取文本；如果文本里能直接识别 Sonar 规则编号或未覆盖行号，会跳过模型提取报告项，只调用模型生成单元测试。
- 默认不覆盖原 Java 文件；保存时如果输出文件已存在，会要求换一个路径。
- 模型输出会经过 Zod schema 校验，并检查空文件、Markdown fence、package 名和生产类型引用。
- DeepSeek V4 官方模型 ID 是 `deepseek-v4-pro` 或 `deepseek-v4-flash`；默认使用 `deepseek-v4-pro`。

## 验证

```bash
npm test
npm run typecheck
npm run build
```

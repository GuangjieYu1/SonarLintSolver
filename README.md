# SonarLint Screenshot Java Fixer

本地 Web 工具：输入一个 Java 类文件和一张 SonarLint reviewer 网页截图，调用 DeepSeek V4 / OpenAI-compatible LLM 提取截图中的提示，并生成按提示修改后的 Java 文件预览。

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

- 上传模式：上传 `.java` 文件和 PNG/JPG/JPEG/WEBP 截图，生成 diff 预览，并下载 `*.sonarlint.fixed.java`。
- 路径模式：输入本机 Java 文件路径和截图路径，先生成预览，确认后保存到默认同目录 `*.sonarlint.fixed.java` 或指定输出路径。
- 默认不覆盖原 Java 文件；保存时如果输出文件已存在，会要求换一个路径。
- 模型输出会经过 Zod schema 校验，并检查空文件、Markdown fence、package 名和主类型名。
- DeepSeek V4 官方模型 ID 是 `deepseek-v4-pro` 或 `deepseek-v4-flash`；默认使用 `deepseek-v4-pro`。

## 验证

```bash
npm test
npm run typecheck
npm run build
```

import "dotenv/config";
import { createApp } from "./app.js";
import { getServerConfig } from "./config.js";

const config = getServerConfig();
const app = createApp();

app.listen(config.port, () => {
  console.log(`SonarLint Screenshot Java Fixer API listening on http://127.0.0.1:${config.port}`);
});

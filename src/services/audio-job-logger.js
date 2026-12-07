import fs from "node:fs/promises";
import path from "node:path";

export async function createAudioJobLogger({ outputDir, chunkId }) {
  const logsDir = path.join(outputDir, "logs");
  await fs.mkdir(logsDir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const logPath = path.join(logsDir, `${chunkId}-${timestamp}.log`);

  return {
    logPath,
    async info(message, context = null) {
      await appendLine(logPath, "INFO", message, context);
    },
    async error(message, context = null) {
      await appendLine(logPath, "ERROR", message, context);
    },
  };
}

async function appendLine(logPath, level, message, context) {
  const timestamp = new Date().toISOString();
  const suffix = context ? ` ${JSON.stringify(context)}` : "";
  await fs.appendFile(logPath, `[${timestamp}] ${level} ${message}${suffix}\n`, "utf8");
}

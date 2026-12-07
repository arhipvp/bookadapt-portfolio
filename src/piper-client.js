import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { TtsGenerationError, ValidationError } from "./errors.js";

const WINDOWS_PIPER_BUILD_ROOT = path.win32.normalize(
  "D:\\a\\piper1-gpl\\piper1-gpl\\_skbuild\\win-amd64-3.9\\cmake-build\\espeak_ng-install\\share\\espeak-ng-data",
);

export async function ensureVoicesAvailable(config) {
  return ensureVoiceModelsAvailable(config, config.voices.map((voice) => voice.id));
}

export async function ensureVoiceModelsAvailable(config, voiceIds) {
  await fs.mkdir(config.piperDataDir, { recursive: true });

  for (const voiceName of [...new Set(voiceIds)]) {
    const modelPath = getModelPath(config.piperDataDir, voiceName);
    const configPath = `${modelPath}.json`;

    if (await exists(modelPath) && await exists(configPath)) {
      continue;
    }

    if (!config.autoDownload) {
      throw new ValidationError(
        `Missing Piper model "${voiceName}" in ${config.piperDataDir}. Enable PIPER_AUTO_DOWNLOAD or download it manually.`,
      );
    }

    await runPython(config.pythonCommand, [
      "-m",
      "piper.download_voices",
      "--download-dir",
      config.piperDataDir,
      voiceName,
    ]);
  }
}

export async function ensurePiperRuntime(config) {
  if (process.platform !== "win32") {
    return async () => {};
  }

  if (await exists(WINDOWS_PIPER_BUILD_ROOT)) {
    return async () => {};
  }

  const packageDir = await resolvePiperPackageDir(config.pythonCommand);
  const espeakSourceDir = path.join(packageDir, "espeak-ng-data");
  if (!await exists(espeakSourceDir)) {
    throw new ValidationError(
      `Unable to find Piper espeak-ng-data directory at ${espeakSourceDir}.`,
    );
  }

  const compatRoot = path.join(config.piperDataDir, ".piper-compat-drive");
  await fs.mkdir(compatRoot, { recursive: true });

  const driveLetter = "D:";
  const hasDrive = await driveExists(driveLetter);
  let createdSubst = false;

  if (!hasDrive) {
    await runCmd(["/c", "subst", driveLetter, compatRoot]);
    createdSubst = true;
  }

  try {
    await fs.mkdir(WINDOWS_PIPER_BUILD_ROOT, { recursive: true });
    await copyDirectory(espeakSourceDir, WINDOWS_PIPER_BUILD_ROOT);
  } catch (error) {
    if (createdSubst) {
      await safeUnsubst(driveLetter);
    }
    throw error;
  }

  return async () => {
    if (createdSubst) {
      await safeUnsubst(driveLetter);
    }
  };
}

export async function synthesizeDialogLine({
  entry,
  outputDir,
  config,
}) {
  const voiceName = entry.voiceId;
  const modelPath = getModelPath(config.piperDataDir, voiceName);
  const configPath = `${modelPath}.json`;
  const outputFile = path.join(outputDir, `${String(entry.index).padStart(4, "0")}.wav`);

  if (!await exists(modelPath) || !await exists(configPath)) {
    throw new TtsGenerationError(
      `Piper model files for "${voiceName}" are missing in ${config.piperDataDir}.`,
      { entry },
    );
  }

  await runPython(
    config.pythonCommand,
    [
      "-m",
      "piper",
      "--model",
      modelPath,
      "--config",
      configPath,
      "--output-file",
      outputFile,
      "--sentence-silence",
      "0.0",
      "--length-scale",
      String(entry.lengthScale ?? 1.0),
      "--noise-scale",
      String(entry.noiseScale ?? 0.667),
      "--noise-w-scale",
      String(entry.noiseWScale ?? 0.8),
      "--volume",
      String(entry.volume ?? 1.0),
    ],
    entry.text,
    entry,
  );

  return outputFile;
}

function getModelPath(dataDir, voiceName) {
  return path.join(dataDir, `${voiceName}.onnx`);
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function runPython(command, args, stdinText = "", entry = null) {
  return new Promise((resolve, reject) => {
  const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: buildPythonEnv(),
    });

    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      reject(
        new TtsGenerationError(
          `Failed to start Python command "${command}": ${error.message}`,
          { entry },
        ),
      );
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      const prefix = entry
        ? `Piper failed for line ${entry.index} (${entry.speaker}).`
        : "Piper command failed.";
      reject(
        new TtsGenerationError(
          `${prefix} ${stderr.trim()}`.trim(),
          { entry },
        ),
      );
    });

    if (stdinText) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();
  });
}

function runCmd(args) {
  return new Promise((resolve, reject) => {
    const child = spawn("cmd.exe", args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(stderr.trim() || `cmd exited with code ${code}`));
    });
  });
}

async function resolvePiperPackageDir(command) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      command,
      [
        "-X",
        "utf8",
        "-c",
        "import pathlib, piper, sys; sys.stdout.reconfigure(encoding='utf-8'); print(pathlib.Path(piper.__file__).resolve().parent)",
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: buildPythonEnv(),
      },
    );

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout.trim());
        return;
      }

      reject(
        new ValidationError(
          `Unable to resolve Piper package directory. ${stderr.trim()}`.trim(),
        ),
      );
    });
  });
}

function buildPythonEnv() {
  return {
    ...process.env,
    PYTHONUTF8: "1",
    PYTHONIOENCODING: "utf-8",
  };
}

async function driveExists(driveLetter) {
  try {
    await fs.access(`${driveLetter}\\`);
    return true;
  } catch {
    return false;
  }
}

async function copyDirectory(sourceDir, destinationDir) {
  await fs.cp(sourceDir, destinationDir, { recursive: true, force: true });
}

async function safeUnsubst(driveLetter) {
  try {
    await runCmd(["/c", "subst", driveLetter, "/d"]);
  } catch {
    // Ignore cleanup failures; they should not block successful generation.
  }
}

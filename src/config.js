import fs from "node:fs/promises";
import path from "node:path";
import dotenv from "dotenv";
import { ValidationError } from "./errors.js";

const DEFAULT_APP_NAME = "BookAdapt";

export async function loadConfig(cwd = process.cwd()) {
  dotenv.config({ path: path.join(cwd, ".env"), quiet: true });

  const voicesPath = path.join(cwd, "voices.json");
  const voices = await loadVoices(voicesPath);
  const dataDir = path.resolve(cwd, process.env.PIPER_DATA_DIR?.trim() || "models");
  const projectsDir = path.resolve(cwd, process.env.PROJECTS_DATA_DIR?.trim() || "data/projects");

  return {
    appName: process.env.APP_NAME?.trim() || DEFAULT_APP_NAME,
    port: parseInteger(process.env.PORT, 4310),
    piperDataDir: dataDir,
    projectsDir,
    autoDownload: parseBoolean(process.env.PIPER_AUTO_DOWNLOAD, true),
    pythonCommand: process.env.PYTHON_COMMAND?.trim() || "python",
    openRouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || "",
    openRouterModel:
      process.env.OPENROUTER_MODEL?.trim() || "openai/gpt-4.1-mini",
    voices,
  };
}

async function loadVoices(voicesPath) {
  try {
    const raw = await fs.readFile(voicesPath, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new ValidationError("voices.json must contain a non-empty array of voice objects.");
    }

    const normalized = parsed
      .map((voice, index) => normalizeVoiceEntry(voice, index))
      .filter(Boolean);

    if (normalized.length === 0) {
      throw new ValidationError("voices.json must contain at least one valid voice entry.");
    }

    return normalized;
  } catch (error) {
    if (error instanceof ValidationError) {
      throw error;
    }

    throw new ValidationError(
      `Unable to load voices from ${voicesPath}: ${error.message}`,
    );
  }
}

function normalizeVoiceEntry(voice, index) {
  if (!voice || typeof voice !== "object" || Array.isArray(voice)) {
    throw new ValidationError(
      `voices.json entry at index ${index} must be an object with id, label, and gender.`,
    );
  }

  const id = String(voice.id ?? "").trim();
  const label = String(voice.label ?? id).trim();
  const gender = String(voice.gender ?? "neutral").trim().toLowerCase();

  if (!id) {
    throw new ValidationError(`voices.json entry at index ${index} is missing a valid id.`);
  }

  if (!["male", "female", "neutral"].includes(gender)) {
    throw new ValidationError(
      `voices.json entry "${id}" has invalid gender "${gender}". Use male, female, or neutral.`,
    );
  }

  return {
    id,
    label: label || id,
    gender,
  };
}

function parseBoolean(value, fallback) {
  if (value == null || value === "") {
    return fallback;
  }

  const normalized = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }

  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }

  throw new ValidationError(
    `Invalid boolean value "${value}" in environment. Use true/false.`,
  );
}

function parseInteger(value, fallback) {
  if (value == null || value === "") {
    return fallback;
  }

  const numeric = Number.parseInt(value, 10);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    throw new ValidationError(`Invalid integer value "${value}" in environment.`);
  }

  return numeric;
}

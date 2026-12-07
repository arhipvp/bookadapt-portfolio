import { spawn } from "node:child_process";
import { ValidationError } from "./errors.js";

const GERMAN_PREFIX = "de_DE-";

export async function loadGermanVoiceCatalog(config) {
  const discoveredVoiceIds = await listGermanVoiceIds(config.pythonCommand);
  const germanVoiceIds = discoveredVoiceIds.filter((voiceId) => voiceId.startsWith(GERMAN_PREFIX));
  if (germanVoiceIds.length === 0) {
    throw new ValidationError("No German Piper voices were discovered from piper.download_voices.");
  }

  return mergeVoiceMetadata(config.voices, germanVoiceIds);
}

export function mergeVoiceMetadata(localVoices, discoveredVoiceIds) {
  const localById = new Map(localVoices.map((voice) => [voice.id, voice]));

  return discoveredVoiceIds
    .map((voiceId) => {
      const local = localById.get(voiceId);
      if (local) {
        return local;
      }

      return {
        id: voiceId,
        label: formatVoiceLabel(voiceId),
        gender: "unknown",
      };
    })
    .sort((left, right) => left.label.localeCompare(right.label, "en"));
}

export function formatVoiceLabel(voiceId) {
  const base = voiceId.startsWith(GERMAN_PREFIX) ? voiceId.slice(GERMAN_PREFIX.length) : voiceId;
  return base
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function listGermanVoiceIds(command) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      command,
      ["-X", "utf8", "-m", "piper.download_voices"],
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

    child.on("error", (error) => {
      reject(
        new ValidationError(`Unable to list Piper voices: ${error.message}`),
      );
    });

    child.on("close", (code) => {
      if (code !== 0) {
        reject(
          new ValidationError(
            `Unable to list Piper voices. ${stderr.trim()}`.trim(),
          ),
        );
        return;
      }

      const lines = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

      resolve(lines);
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

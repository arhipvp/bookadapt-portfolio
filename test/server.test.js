import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer } from "../src/server.js";

test("server adapts the portfolio dialogue, confirms its speaker, and deletes the draft", async () => {
  const demoText = await fs.readFile(new URL("../examples/demo-dialog.txt", import.meta.url), "utf8");
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "dialog-server-"));
  const previousProjectsDir = process.env.PROJECTS_DATA_DIR;
  const previousApiKey = process.env.OPENROUTER_API_KEY;
  const previousModel = process.env.OPENROUTER_MODEL;
  process.env.PROJECTS_DATA_DIR = rootDir;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.OPENROUTER_MODEL = "test-model";

  const { server, url } = await startServer({
    port: 0,
    openBrowser: false,
    llm: {
      async translateChunk() {
        return JSON.stringify({
          chunk_id: "chunk_override",
          level: "A2",
          translated_text: "Anna repariert eine Tischlampe.",
          segments: [
            {
              type: "dialogue",
              speaker: "Анна",
              text: "Hallo.",
              source_excerpt: "Анна чинит настольную лампу",
            },
          ],
        });
      },
    },
  });

  try {
    const projectResponse = await api(`${url}/api/projects`, {
      method: "POST",
      body: { name: "Book Flow" },
    });

    const preview = await api(`${url}/api/projects/${projectResponse.id}/chunk-preview`, {
      method: "POST",
      body: {
        sourceText: demoText,
        maxChars: 1800,
      },
    });

    const sessionResponse = await api(`${url}/api/projects/${projectResponse.id}/sessions`, {
      method: "POST",
      body: {
        title: "Глава 1",
        level: "A2",
        sourceText: demoText,
        chunks: preview.chunks.map((chunk) => ({ text: chunk.text })),
      },
    });

    const chunkId = sessionResponse.sessions[0].chunks[0].id;
    const translated = await api(
      `${url}/api/projects/${projectResponse.id}/chunks/${chunkId}/translate`,
      {
        method: "POST",
      },
    );

    assert.equal(translated.sessions[0].chunks[0].translatedText, "Anna repariert eine Tischlampe.");
    assert.equal(translated.sessions[0].chunks[0].segments[0].speaker, "Анна");
    assert.ok(!translated.characters.some((character) => character.name === "Анна"));
    assert.deepEqual(translated.pendingCharactersByChunk[chunkId], [
      { name: "Анна", voiceId: "de_DE-thorsten-high" },
    ]);

    const confirmed = await api(
      `${url}/api/projects/${projectResponse.id}/characters/confirm`,
      {
        method: "POST",
        body: {
          chunkId,
          accepted: [{ name: "Анна", voiceId: "" }],
        },
      },
    );

    assert.ok(confirmed.characters.some((character) => character.name === "Анна"));
    assert.deepEqual(confirmed.pendingCharactersByChunk[chunkId], []);

    const deleted = await api(
      `${url}/api/projects/${projectResponse.id}/chunks/${chunkId}`,
      {
        method: "DELETE",
      },
    );

    assert.equal(deleted.orderedChunks.length, 0);
    assert.equal(deleted.sessions.length, 0);
  } finally {
    restoreEnv("PROJECTS_DATA_DIR", previousProjectsDir);
    restoreEnv("OPENROUTER_API_KEY", previousApiKey);
    restoreEnv("OPENROUTER_MODEL", previousModel);
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test("server stores audio log path on success and failure", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "dialog-audio-logs-"));
  const previousProjectsDir = process.env.PROJECTS_DATA_DIR;
  process.env.PROJECTS_DATA_DIR = rootDir;

  const { server, url } = await startServer({
    port: 0,
    openBrowser: false,
    llm: {
      async translateChunk() {
        return JSON.stringify({
          chunk_id: "chunk_override",
          level: "A2",
          translated_text: "Hallo.",
          segments: [
            {
              type: "dialogue",
              speaker: "Narrator",
              text: "Hallo.",
              source_excerpt: "Привет.",
            },
          ],
        });
      },
    },
    audioSynthesizer: async ({ outputDir, chunk, speechRate }) => {
      const logDir = path.join(outputDir, "logs");
      await fs.mkdir(logDir, { recursive: true });
      const logPath = path.join(logDir, `${chunk.id}.log`);
      await fs.writeFile(logPath, "ok", "utf8");
      assert.equal(speechRate, 1.25);
      return {
        mp3Path: path.join(outputDir, `${chunk.id}.mp3`),
        txtPath: path.join(outputDir, `${chunk.id}.txt`),
        logPath,
        generatedAt: new Date().toISOString(),
      };
    },
  });

  try {
    const project = await createTranslatedProject(url, "Audio Success");
    const chunkId = project.sessions[0].chunks[0].id;
    const voiced = await api(`${url}/api/projects/${project.id}/chunks/${chunkId}/audio`, {
      method: "POST",
      body: { speechRate: 1.25 },
    });

    assert.ok(voiced.sessions[0].chunks[0].audio.logPath.endsWith(".log"));
    assert.ok(voiced.sessions[0].chunks[0].media.logUrl.includes(".log"));
    assert.equal(voiced.sessions[0].chunks[0].audioSettings.speechRate, 1.25);
  } finally {
    restoreEnv("PROJECTS_DATA_DIR", previousProjectsDir);
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }

  const failureRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dialog-audio-failure-"));
  process.env.PROJECTS_DATA_DIR = failureRoot;

  const { server: failureServer, url: failureUrl } = await startServer({
    port: 0,
    openBrowser: false,
    llm: {
      async translateChunk() {
        return JSON.stringify({
          chunk_id: "chunk_override",
          level: "A2",
          translated_text: "Hallo.",
          segments: [
            {
              type: "dialogue",
              speaker: "Narrator",
              text: "Hallo.",
              source_excerpt: "Привет.",
            },
          ],
        });
      },
    },
    audioSynthesizer: async ({ outputDir, chunk }) => {
      const logDir = path.join(outputDir, "logs");
      await fs.mkdir(logDir, { recursive: true });
      const logPath = path.join(logDir, `${chunk.id}.log`);
      await fs.writeFile(logPath, "failed", "utf8");
      const error = new Error("ffmpeg exploded");
      error.context = {
        logPath,
        mp3Path: path.join(outputDir, `${chunk.id}.mp3`),
        txtPath: path.join(outputDir, `${chunk.id}.txt`),
      };
      throw error;
    },
  });

  try {
    const project = await createTranslatedProject(failureUrl, "Audio Failure");
    const chunkId = project.sessions[0].chunks[0].id;
    const response = await fetch(`${failureUrl}/api/projects/${project.id}/chunks/${chunkId}/audio`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const payload = await response.json();

    assert.equal(response.ok, false);
    assert.equal(payload.error, "ffmpeg exploded");

    const reloaded = await api(`${failureUrl}/api/projects/${project.id}`);
    assert.equal(reloaded.sessions[0].chunks[0].status, "failed");
    assert.ok(reloaded.sessions[0].chunks[0].audio.logPath.endsWith(".log"));
  } finally {
    restoreEnv("PROJECTS_DATA_DIR", previousProjectsDir);
    await new Promise((resolve, reject) => failureServer.close((error) => (error ? reject(error) : resolve())));
  }
});

async function api(url, { method = "GET", body } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json();
  assert.equal(response.ok, true, payload.error);
  return payload;
}

async function createTranslatedProject(url, name) {
  const projectResponse = await api(`${url}/api/projects`, {
    method: "POST",
    body: { name },
  });

  const preview = await api(`${url}/api/projects/${projectResponse.id}/chunk-preview`, {
    method: "POST",
    body: {
      sourceText: "Анна сказала привет.",
      maxChars: 1800,
    },
  });

  const sessionResponse = await api(`${url}/api/projects/${projectResponse.id}/sessions`, {
    method: "POST",
    body: {
      title: "Глава 1",
      level: "A2",
      sourceText: "Анна сказала привет.",
      chunks: preview.chunks.map((chunk) => ({ text: chunk.text })),
    },
  });

  const chunkId = sessionResponse.sessions[0].chunks[0].id;
  return api(`${url}/api/projects/${projectResponse.id}/chunks/${chunkId}/translate`, {
    method: "POST",
  });
}

function restoreEnv(key, value) {
  if (value == null) {
    delete process.env[key];
    return;
  }

  process.env[key] = value;
}

import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { loadConfig } from "./config.js";
import { ValidationError } from "./errors.js";
import { previewChunks } from "./chunker.js";
import { buildSpeakerVoicePlan } from "./voice-assigner.js";
import { OpenRouterClient } from "./services/openrouter-client.js";
import { ProjectStore, createCharacter, summarizeProject } from "./services/project-store.js";
import { extractCharacterCandidates, normalizeTranslationResponse } from "./services/translation-normalizer.js";
import { synthesizeChunkAudio } from "./services/tts-service.js";
import { createId } from "./utils/id.js";

export async function startServer(options = {}) {
  const config = await loadConfig(process.cwd());
  const store = new ProjectStore({ rootDir: config.projectsDir });
  await store.ensureRoot();
  const audioSynthesizer = options.audioSynthesizer ?? synthesizeChunkAudio;
  const llm = options.llm
    ?? new OpenRouterClient({
      apiKey: config.openRouterApiKey,
      model: config.openRouterModel,
      appName: config.appName,
    });

  const server = http.createServer((request, response) =>
    handleRequest({ request, response, config, store, llm, audioSynthesizer }),
  );

  const port = options.port ?? config.port;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  const url = `http://127.0.0.1:${actualPort}`;
  if (options.openBrowser !== false) {
    openBrowser(url);
  }

  return { server, url, config };
}

async function handleRequest({ request, response, config, store, llm, audioSynthesizer }) {
  try {
    const url = new URL(request.url, "http://localhost");
    const pathname = url.pathname;

    if (pathname.startsWith("/api/")) {
      await handleApi({ request, response, url, pathname, config, store, llm, audioSynthesizer });
      return;
    }

    if (pathname.startsWith("/media/")) {
      await serveMedia({ response, pathname, config });
      return;
    }

    await serveStatic({ response, pathname });
  } catch (error) {
    writeJson(response, getStatusCode(error), {
      error: error.message,
    });
  }
}

async function handleApi({ request, response, url, pathname, config, store, llm, audioSynthesizer }) {
  if (request.method === "GET" && pathname === "/api/config") {
    writeJson(response, 200, {
      appName: config.appName,
      levels: ["A2", "B1", "B2"],
      voices: config.voices,
      openRouterConfigured: Boolean(config.openRouterApiKey),
    });
    return;
  }

  if (request.method === "GET" && pathname === "/api/projects") {
    writeJson(response, 200, {
      projects: await store.listProjects(),
    });
    return;
  }

  if (request.method === "POST" && pathname === "/api/projects") {
    const body = await readJsonBody(request);
    const project = await store.createProject({
      name: body.name,
      availableVoices: config.voices,
    });
    writeJson(response, 201, serializeProject(project, { pendingCharactersByChunk: {} }));
    return;
  }

  const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (request.method === "GET" && projectMatch) {
    const project = await store.loadProject(projectMatch[1]);
    writeJson(response, 200, serializeProject(project, { pendingCharactersByChunk: {} }));
    return;
  }

  const projectPatchMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (request.method === "PATCH" && projectPatchMatch) {
    const body = await readJsonBody(request);
    const project = await store.updateProject(projectPatchMatch[1], async (draft) => {
      draft.name = String(body.name ?? draft.name).trim() || draft.name;
      return draft;
    });
    writeJson(response, 200, serializeProject(project, { pendingCharactersByChunk: {} }));
    return;
  }

  const characterCreateMatch = pathname.match(/^\/api\/projects\/([^/]+)\/characters$/);
  if (request.method === "POST" && characterCreateMatch) {
    const body = await readJsonBody(request);
    const project = await store.updateProject(characterCreateMatch[1], async (draft) => {
      const character = createCharacter({
        name: String(body.name ?? "").trim(),
        aliases: normalizeAliases(body.aliases),
        availableVoices: config.voices,
        preferredVoiceId: body.voiceId ?? null,
        color: body.color ?? null,
      });
      draft.characters.push(character);
      return draft;
    });
    writeJson(response, 201, serializeProject(project, { pendingCharactersByChunk: {} }));
    return;
  }

  const characterPatchMatch = pathname.match(/^\/api\/projects\/([^/]+)\/characters\/([^/]+)$/);
  if (request.method === "PATCH" && characterPatchMatch) {
    const body = await readJsonBody(request);
    const project = await store.updateProject(characterPatchMatch[1], async (draft) => {
      const character = draft.characters.find((entry) => entry.id === characterPatchMatch[2]);
      if (!character) {
        throw new ValidationError("Character was not found.");
      }

      const previousName = character.name;
      if (body.name != null) {
        character.name = String(body.name).trim() || character.name;
      }
      if (body.aliases != null) {
        character.aliases = normalizeAliases(body.aliases);
      }
      if (body.voiceId != null) {
        const voice = config.voices.find((entry) => entry.id === body.voiceId);
        if (!voice) {
          throw new ValidationError(`Voice "${body.voiceId}" was not found.`);
        }
        character.voiceId = voice.id;
        character.voiceLabel = voice.label;
        character.gender = voice.gender;
      }
      if (body.color != null) {
        const color = normalizeColor(body.color);
        if (!color) {
          throw new ValidationError("Character color must be a hex value like #0f766e.");
        }
        character.color = color;
      }
      character.updatedAt = new Date().toISOString();
      syncSegmentsWithCharacterRename(draft, previousName, character.name);
      return draft;
    });
    writeJson(response, 200, serializeProject(project, { pendingCharactersByChunk: {} }));
    return;
  }

  const characterConfirmMatch = pathname.match(/^\/api\/projects\/([^/]+)\/characters\/confirm$/);
  if (request.method === "POST" && characterConfirmMatch) {
    const body = await readJsonBody(request);
    const chunkId = String(body.chunkId ?? "").trim();
    const accepted = Array.isArray(body.accepted) ? body.accepted : [];
    const project = await store.updateProject(characterConfirmMatch[1], async (draft) => {
      for (const item of accepted) {
        const name = String(item.name ?? "").trim();
        if (!name || name.toLowerCase() === "narrator") {
          continue;
        }

        const exists = draft.characters.some(
          (character) => character.name.trim().toLowerCase() === name.toLowerCase(),
        );
        if (exists) {
          continue;
        }

        draft.characters.push(
          createCharacter({
            name,
            aliases: [],
            availableVoices: config.voices,
            preferredVoiceId: item.voiceId ? String(item.voiceId).trim() : null,
            color: item.color ?? null,
          }),
        );
      }

      return draft;
    });
    writeJson(
      response,
      200,
      serializeProject(project, {
        pendingCharactersByChunk: {
          [chunkId]: [],
        },
      }),
    );
    return;
  }

  const previewMatch = pathname.match(/^\/api\/projects\/([^/]+)\/chunk-preview$/);
  if (request.method === "POST" && previewMatch) {
    const body = await readJsonBody(request);
    const chunks = previewChunks(body.sourceText, { maxChars: body.maxChars });
    writeJson(response, 200, { chunks });
    return;
  }

  const sessionCreateMatch = pathname.match(/^\/api\/projects\/([^/]+)\/sessions$/);
  if (request.method === "POST" && sessionCreateMatch) {
    const body = await readJsonBody(request);
    const project = await store.updateProject(sessionCreateMatch[1], async (draft) => {
      const level = normalizeLevel(body.level);
      const title = String(body.title ?? "").trim() || `Session ${draft.sessions.length + 1}`;
      const chunkInputs = Array.isArray(body.chunks) ? body.chunks : [];
      if (chunkInputs.length === 0) {
        throw new ValidationError("At least one chunk is required.");
      }

      const sessionId = createId("session");
      const chunkIds = [];
      for (const [index, chunkInput] of chunkInputs.entries()) {
        const text = String(chunkInput.text ?? "").trim();
        if (!text) {
          throw new ValidationError(`Chunk ${index + 1} is empty.`);
        }

        const chunkId = createId("chunk");
        chunkIds.push(chunkId);
        draft.chunks.push({
          id: chunkId,
          sessionId,
          index: index + 1,
          level,
          sourceText: text,
          status: "draft",
          translatedText: "",
          segments: [],
          error: null,
          audio: null,
          audioSettings: {
            speechRate: 1.0,
          },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }

      draft.sessions.push({
        id: sessionId,
        title,
        level,
        sourceText: String(body.sourceText ?? "").trim(),
        chunkIds,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      return draft;
    });
    writeJson(response, 201, serializeProject(project, { pendingCharactersByChunk: {} }));
    return;
  }

  const translateMatch = pathname.match(/^\/api\/projects\/([^/]+)\/chunks\/([^/]+)\/translate$/);
  if (request.method === "POST" && translateMatch) {
    try {
      const project = await store.loadProject(translateMatch[1]);
      const chunk = findChunk(project, translateMatch[2]);
      const llmPayload = await llm.translateChunk({
        chunkId: chunk.id,
        level: chunk.level,
        sourceText: chunk.sourceText,
        characters: project.characters,
      });

      const normalized = normalizeTranslationResponse({
        chunkId: chunk.id,
        level: chunk.level,
        payload: llmPayload,
        knownCharacters: project.characters,
      });

      const pendingCharacters = buildPendingCharacters(normalized, project.characters, config.voices);
      const nextProject = await store.updateProject(translateMatch[1], async (draft) => {
        const draftChunk = findChunk(draft, translateMatch[2]);
        draftChunk.level = normalized.level;
        draftChunk.translatedText = normalized.translated_text;
        draftChunk.segments = normalized.segments;
        draftChunk.status = "translated";
        draftChunk.markupDirty = false;
        draftChunk.error = null;
        draftChunk.updatedAt = new Date().toISOString();

        return draft;
      });

      writeJson(
        response,
        200,
        serializeProject(nextProject, {
          pendingCharactersByChunk: {
            [chunk.id]: pendingCharacters,
          },
        }),
      );
    } catch (error) {
      await store.updateProject(translateMatch[1], async (draft) => {
        const draftChunk = findChunk(draft, translateMatch[2]);
        draftChunk.status = "failed";
        draftChunk.error = error.message;
        draftChunk.updatedAt = new Date().toISOString();
        return draft;
      });
      throw error;
    }
    return;
  }

  const chunkPatchMatch = pathname.match(/^\/api\/projects\/([^/]+)\/chunks\/([^/]+)$/);
  if (request.method === "PATCH" && chunkPatchMatch) {
    const body = await readJsonBody(request);
    const project = await store.updateProject(chunkPatchMatch[1], async (draft) => {
      const chunk = findChunk(draft, chunkPatchMatch[2]);
      if (body.translatedText != null) {
        chunk.translatedText = String(body.translatedText).trim();
        chunk.markupDirty = true;
      }
      if (body.status != null) {
        chunk.status = String(body.status);
      }
      chunk.updatedAt = new Date().toISOString();
      return draft;
    });
    writeJson(response, 200, serializeProject(project, { pendingCharactersByChunk: {} }));
    return;
  }

  const chunkDeleteMatch = pathname.match(/^\/api\/projects\/([^/]+)\/chunks\/([^/]+)$/);
  if (request.method === "DELETE" && chunkDeleteMatch) {
    const project = await store.updateProject(chunkDeleteMatch[1], async (draft) => {
      const chunk = findChunk(draft, chunkDeleteMatch[2]);
      draft.chunks = draft.chunks.filter((entry) => entry.id !== chunk.id);

      const session = draft.sessions.find((entry) => entry.id === chunk.sessionId);
      if (session) {
        session.chunkIds = session.chunkIds.filter((entry) => entry !== chunk.id);
        session.updatedAt = new Date().toISOString();

        const remainingSessionChunks = draft.chunks
          .filter((entry) => entry.sessionId === session.id)
          .sort((left, right) => left.index - right.index);

        remainingSessionChunks.forEach((entry, index) => {
          entry.index = index + 1;
          entry.updatedAt = new Date().toISOString();
        });
      }

      draft.sessions = draft.sessions.filter((entry) => entry.chunkIds.length > 0);
      return draft;
    });
    writeJson(response, 200, serializeProject(project, { pendingCharactersByChunk: {} }));
    return;
  }

  const audioMatch = pathname.match(/^\/api\/projects\/([^/]+)\/chunks\/([^/]+)\/audio$/);
  if (request.method === "POST" && audioMatch) {
    let requestedSpeechRate = 1.0;
    try {
      const body = await readJsonBody(request);
      const project = await store.loadProject(audioMatch[1]);
      const chunk = findChunk(project, audioMatch[2]);
      const outputDir = path.join(store.getProjectDir(project.id), "audio");
      const speechRate = normalizeSpeechRate(body.speechRate ?? chunk.audioSettings?.speechRate ?? 1.0);
      requestedSpeechRate = speechRate;
      const audio = await audioSynthesizer({
        project,
        chunk,
        config,
        outputDir,
        speechRate,
      });

      const nextProject = await store.updateProject(audioMatch[1], async (draft) => {
        const draftChunk = findChunk(draft, audioMatch[2]);
        draftChunk.status = "voiced";
        draftChunk.audio = {
          mp3Path: audio.mp3Path,
          txtPath: audio.txtPath,
          logPath: audio.logPath,
          generatedAt: audio.generatedAt,
        };
        draftChunk.audioSettings = {
          ...(draftChunk.audioSettings || {}),
          speechRate,
        };
        draftChunk.error = null;
        draftChunk.updatedAt = new Date().toISOString();
        return draft;
      });

      writeJson(response, 200, serializeProject(nextProject, { pendingCharactersByChunk: {} }));
    } catch (error) {
      await store.updateProject(audioMatch[1], async (draft) => {
        const draftChunk = findChunk(draft, audioMatch[2]);
        draftChunk.status = "failed";
        draftChunk.error = error.message;
        draftChunk.audio = {
          mp3Path: error.context?.mp3Path ?? null,
          txtPath: error.context?.txtPath ?? null,
          logPath: error.context?.logPath ?? null,
          generatedAt: new Date().toISOString(),
        };
        draftChunk.audioSettings = {
          ...(draftChunk.audioSettings || {}),
          speechRate: requestedSpeechRate,
        };
        draftChunk.updatedAt = new Date().toISOString();
        return draft;
      });
      throw error;
    }
    return;
  }

  const chunkErrorMatch = pathname.match(/^\/api\/projects\/([^/]+)\/chunks\/([^/]+)\/error$/);
  if (request.method === "PATCH" && chunkErrorMatch) {
    const body = await readJsonBody(request);
    const project = await store.updateProject(chunkErrorMatch[1], async (draft) => {
      const chunk = findChunk(draft, chunkErrorMatch[2]);
      chunk.status = "failed";
      chunk.error = String(body.error ?? "Unknown error");
      chunk.updatedAt = new Date().toISOString();
      return draft;
    });
    writeJson(response, 200, serializeProject(project, { pendingCharactersByChunk: {} }));
    return;
  }

  writeJson(response, 404, { error: `Route not found: ${pathname}` });
}

function serializeProject(project, options = {}) {
  const orderedChunks = project.sessions
    .slice()
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    .flatMap((session) =>
      project.chunks
        .filter((chunk) => chunk.sessionId === session.id)
        .sort((left, right) => left.index - right.index)
        .map((chunk) => serializeChunk(chunk, session)),
    );

  return {
    ...project,
    summary: summarizeProject(project),
    pendingCharactersByChunk: options.pendingCharactersByChunk ?? {},
    orderedChunks,
    sessions: project.sessions.map((session) => ({
      ...session,
      chunks: project.chunks
        .filter((chunk) => chunk.sessionId === session.id)
        .sort((left, right) => left.index - right.index)
        .map((chunk) => serializeChunk(chunk, session)),
    })),
  };
}

function serializeChunk(chunk, session = null) {
  return {
    ...chunk,
    sessionTitle: session?.title ?? null,
    sessionLevel: session?.level ?? chunk.level,
    media: chunk.audio
      ? {
          mp3Url: toMediaUrl(chunk.audio.mp3Path),
          txtUrl: toMediaUrl(chunk.audio.txtPath),
          logUrl: toMediaUrl(chunk.audio.logPath),
        }
      : null,
  };
}

function toMediaUrl(filePath) {
  if (!filePath) {
    return null;
  }
  const normalized = filePath.replace(/\\/g, "/");
  return `/media/${encodeURIComponent(normalized)}`;
}

function findChunk(project, chunkId) {
  const chunk = project.chunks.find((entry) => entry.id === chunkId);
  if (!chunk) {
    throw new ValidationError(`Chunk "${chunkId}" was not found.`);
  }

  return chunk;
}

function ensureCharacter(project, name, voices) {
  const normalized = name.trim().toLowerCase();
  if (!normalized || normalized === "narrator") {
    return;
  }

  const existing = project.characters.find((character) => character.name.trim().toLowerCase() === normalized);
  if (!existing) {
    const plan = buildSpeakerVoicePlan(name, voices);
    project.characters.push(
      createCharacter({
        name,
        aliases: [],
        availableVoices: voices,
        preferredVoiceId: plan.recommendedVoiceId,
      }),
    );
  }
}

function buildPendingCharacters(translationResult, existingCharacters, voices) {
  const existingNames = new Set(
    existingCharacters.map((character) => character.name.trim().toLowerCase()),
  );

  return extractCharacterCandidates(translationResult)
    .filter((name) => !existingNames.has(name.trim().toLowerCase()))
    .filter((name) => name.trim().toLowerCase() !== "narrator")
    .map((name) => ({
      name,
      voiceId: buildSpeakerVoicePlan(name, voices).recommendedVoiceId,
    }));
}

function syncSegmentsWithCharacterRename(project, previousName, nextName) {
  for (const chunk of project.chunks) {
    chunk.segments = chunk.segments.map((segment) => {
      if (segment.speaker !== previousName) {
        return segment;
      }

      return {
        ...segment,
        speaker: nextName,
      };
    });
  }
}

function normalizeAliases(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }

  return String(value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeColor(value) {
  const normalized = String(value ?? "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(normalized) ? normalized.toLowerCase() : null;
}

function normalizeLevel(value) {
  const normalized = String(value ?? "").trim().toUpperCase();
  if (!["A2", "B1", "B2"].includes(normalized)) {
    throw new ValidationError("Level must be A2, B1, or B2.");
  }

  return normalized;
}

function normalizeSpeechRate(value) {
  const numeric = Number.parseFloat(String(value ?? "1"));
  if (!Number.isFinite(numeric)) {
    return 1.0;
  }

  return Number(Math.min(Math.max(numeric, 0.6), 1.6).toFixed(2));
}

async function readJsonBody(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }

  const body = Buffer.concat(chunks).toString("utf8");
  if (!body) {
    return {};
  }

  try {
    return JSON.parse(body);
  } catch (error) {
    throw new ValidationError(`Request body is not valid JSON: ${error.message}`);
  }
}

function writeJson(response, statusCode, data) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(data));
}

async function serveStatic({ response, pathname }) {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.join(process.cwd(), "public", safePath);
  const normalizedRoot = path.join(process.cwd(), "public");
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(path.resolve(normalizedRoot))) {
    writeJson(response, 403, { error: "Forbidden." });
    return;
  }

  try {
    const content = await fs.readFile(resolved);
    response.writeHead(200, {
      "Content-Type": getContentType(resolved),
    });
    response.end(content);
  } catch (error) {
    if (error && error.code === "ENOENT") {
      writeJson(response, 404, { error: "Not found." });
      return;
    }

    throw error;
  }
}

async function serveMedia({ response, pathname, config }) {
  const encoded = pathname.slice("/media/".length);
  const decoded = decodeURIComponent(encoded);
  const resolved = path.resolve(decoded);
  const root = path.resolve(config.projectsDir);
  if (!resolved.startsWith(root)) {
    writeJson(response, 403, { error: "Forbidden." });
    return;
  }

  try {
    const content = await fs.readFile(resolved);
    response.writeHead(200, {
      "Content-Type": getContentType(resolved),
    });
    response.end(content);
  } catch (error) {
    if (error && error.code === "ENOENT") {
      writeJson(response, 404, { error: "Not found." });
      return;
    }

    throw error;
  }
}

function getContentType(filePath) {
  if (filePath.endsWith(".html")) {
    return "text/html; charset=utf-8";
  }
  if (filePath.endsWith(".css")) {
    return "text/css; charset=utf-8";
  }
  if (filePath.endsWith(".js")) {
    return "application/javascript; charset=utf-8";
  }
  if (filePath.endsWith(".json")) {
    return "application/json; charset=utf-8";
  }
  if (filePath.endsWith(".mp3")) {
    return "audio/mpeg";
  }
  if (filePath.endsWith(".txt")) {
    return "text/plain; charset=utf-8";
  }

  return "application/octet-stream";
}

function getStatusCode(error) {
  if (error instanceof ValidationError) {
    return 400;
  }

  return 500;
}

function openBrowser(url) {
  const platform = process.platform;
  if (platform === "win32") {
    spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    return;
  }
  if (platform === "darwin") {
    spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    return;
  }

  spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
}

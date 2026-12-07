import fs from "node:fs/promises";
import path from "node:path";
import { ValidationError } from "../errors.js";
import { readJsonFile, writeJsonFileAtomic } from "../utils/json.js";
import { createId } from "../utils/id.js";

const PROJECT_FILE = "project.json";
const DEFAULT_CHARACTER_COLORS = [
  "#0f766e",
  "#1d4ed8",
  "#b45309",
  "#b42318",
  "#7c3aed",
  "#c2410c",
  "#047857",
  "#4338ca",
];

export class ProjectStore {
  constructor({ rootDir }) {
    this.rootDir = rootDir;
  }

  async ensureRoot() {
    await fs.mkdir(this.rootDir, { recursive: true });
  }

  async listProjects() {
    await this.ensureRoot();
    const entries = await fs.readdir(this.rootDir, { withFileTypes: true });
    const projects = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }

      const project = await this.loadProject(entry.name, { allowMissing: true });
      if (project) {
        projects.push(summarizeProject(project));
      }
    }

    return projects.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async createProject({ name, availableVoices }) {
    const normalizedName = String(name ?? "").trim();
    if (!normalizedName) {
      throw new ValidationError("Project name is required.");
    }

    const id = createId("project");
    const timestamp = new Date().toISOString();
    const narratorVoice = availableVoices[0] ?? null;

    const project = {
      id,
      name: normalizedName,
      createdAt: timestamp,
      updatedAt: timestamp,
      characters: [
        createCharacter({
          name: "Narrator",
          availableVoices,
          preferredVoiceId: narratorVoice?.id ?? null,
        }),
      ],
      sessions: [],
      chunks: [],
    };

    await this.saveProject(project);
    return project;
  }

  async loadProject(projectId, options = {}) {
    const filePath = path.join(this.rootDir, projectId, PROJECT_FILE);
    const project = await readJsonFile(filePath, null);
    if (!project) {
      if (options.allowMissing) {
        return null;
      }

      throw new ValidationError(`Project "${projectId}" was not found.`);
    }

    return normalizeProject(project);
  }

  async saveProject(project) {
    project.updatedAt = new Date().toISOString();
    const filePath = path.join(this.rootDir, project.id, PROJECT_FILE);
    await writeJsonFileAtomic(filePath, project);
  }

  getProjectDir(projectId) {
    return path.join(this.rootDir, projectId);
  }

  async updateProject(projectId, updater) {
    const project = await this.loadProject(projectId);
    const nextProject = await updater(structuredClone(project));
    await this.saveProject(nextProject);
    return nextProject;
  }
}

export function summarizeProject(project) {
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    characterCount: project.characters.length,
    sessionCount: project.sessions.length,
    chunkCount: project.chunks.length,
  };
}

export function createCharacter({
  name,
  availableVoices,
  preferredVoiceId = null,
  aliases = [],
  color = null,
}) {
  const normalizedName = String(name ?? "").trim();
  if (!normalizedName) {
    throw new ValidationError("Character name is required.");
  }

  const voice = pickVoice(availableVoices, preferredVoiceId);
  return {
    id: createId("character"),
    name: normalizedName,
    aliases,
    voiceId: voice?.id ?? null,
    voiceLabel: voice?.label ?? null,
    gender: voice?.gender ?? "unknown",
    color: normalizeColor(color) ?? pickCharacterColor(normalizedName),
    ttsProfileSeed: Math.floor(Math.random() * 1_000_000_000),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeProject(project) {
  return {
    ...project,
    characters: Array.isArray(project.characters)
      ? project.characters.map((character) => ({
          ...character,
          color: normalizeColor(character.color) ?? pickCharacterColor(character.name),
        }))
      : [],
    sessions: Array.isArray(project.sessions) ? project.sessions : [],
    chunks: Array.isArray(project.chunks) ? project.chunks : [],
  };
}

function pickVoice(availableVoices, preferredVoiceId) {
  if (!Array.isArray(availableVoices) || availableVoices.length === 0) {
    return null;
  }

  if (!preferredVoiceId) {
    return availableVoices[0];
  }

  return availableVoices.find((voice) => voice.id === preferredVoiceId) ?? availableVoices[0];
}

function normalizeColor(value) {
  const normalized = String(value ?? "").trim();
  if (!normalized) {
    return null;
  }

  return /^#[0-9a-fA-F]{6}$/.test(normalized) ? normalized.toLowerCase() : null;
}

function pickCharacterColor(name) {
  const normalized = String(name ?? "").trim();
  let hash = 0;
  for (const char of normalized) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }

  return DEFAULT_CHARACTER_COLORS[hash % DEFAULT_CHARACTER_COLORS.length];
}

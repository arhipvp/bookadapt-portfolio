import { ValidationError } from "../errors.js";

const LEVELS = new Set(["A2", "B1", "B2"]);

export function normalizeTranslationResponse({
  chunkId,
  level,
  payload,
  knownCharacters = [],
}) {
  const parsed = typeof payload === "string" ? safeParseJson(payload) : payload;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ValidationError("Translation payload must be a JSON object.");
  }

  const normalizedLevel = normalizeLevel(parsed.level ?? level);
  const translatedText = asNonEmptyString(parsed.translated_text, "translated_text");
  const segments = normalizeSegments(parsed.segments, knownCharacters);

  return {
    chunk_id: String(parsed.chunk_id ?? chunkId),
    level: normalizedLevel,
    translated_text: translatedText,
    segments,
  };
}

export function extractCharacterCandidates(translationResult) {
  const names = new Map();

  for (const segment of translationResult.segments) {
    if (segment.speaker === "Narrator") {
      continue;
    }

    const key = normalizeName(segment.speaker);
    if (!names.has(key)) {
      names.set(key, segment.speaker);
    }
  }

  return [...names.values()];
}

function normalizeSegments(value, knownCharacters) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError("Translation payload must include a non-empty segments array.");
  }

  const knownNames = new Map(
    knownCharacters.map((character) => [normalizeName(character.name), character.name]),
  );

  return value.map((segment, index) => {
    if (!segment || typeof segment !== "object" || Array.isArray(segment)) {
      throw new ValidationError(`Segment at index ${index} must be an object.`);
    }

    const type = segment.type === "dialogue" ? "dialogue" : "narration";
    const text = asNonEmptyString(segment.text, `segments[${index}].text`);
    const sourceExcerpt = String(segment.source_excerpt ?? "").trim();
    const requestedSpeaker = String(segment.speaker ?? "").trim();

    let speaker = "Narrator";
    if (type === "dialogue" && requestedSpeaker) {
      speaker = knownNames.get(normalizeName(requestedSpeaker)) ?? requestedSpeaker;
    }

    return {
      type,
      speaker,
      text,
      source_excerpt: sourceExcerpt,
    };
  });
}

function normalizeLevel(value) {
  const normalized = String(value ?? "").trim().toUpperCase();
  if (!LEVELS.has(normalized)) {
    throw new ValidationError(`Unsupported level "${value}". Use A2, B1, or B2.`);
  }

  return normalized;
}

function asNonEmptyString(value, fieldName) {
  const normalized = String(value ?? "").trim();
  if (!normalized) {
    throw new ValidationError(`Field "${fieldName}" must be a non-empty string.`);
  }

  return normalized;
}

function safeParseJson(raw) {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new ValidationError(`Model returned invalid JSON: ${error.message}`);
  }
}

function normalizeName(value) {
  return String(value ?? "").trim().toLowerCase();
}

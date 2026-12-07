import { ValidationError } from "./errors.js";

const DEFAULT_MAX_CHARS = 1800;
export function previewChunks(input, options = {}) {
  const text = String(input ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) {
    throw new ValidationError("Source text is empty.");
  }

  const maxChars = normalizeLimit(options.maxChars, DEFAULT_MAX_CHARS);
  const paragraphs = text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  if (paragraphs.length === 0) {
    throw new ValidationError("Source text does not contain readable paragraphs.");
  }

  const chunks = [];
  let current = "";

  for (const paragraph of paragraphs) {
    if (!current) {
      if (paragraph.length <= maxChars) {
        current = paragraph;
        continue;
      }

      pushSplitParagraphChunks(chunks, paragraph, maxChars);
      continue;
    }

    const candidate = `${current}\n\n${paragraph}`;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }

    chunks.push(current);
    current = "";

    if (paragraph.length <= maxChars) {
      current = paragraph;
      continue;
    }

    pushSplitParagraphChunks(chunks, paragraph, maxChars);
  }

  if (current) {
    chunks.push(current);
  }

  return chunks.map((chunkText, index) => ({
    index: index + 1,
    text: chunkText,
    charCount: chunkText.length,
  }));
}

function pushSplitParagraphChunks(chunks, paragraph, maxChars) {
  const sentences = splitIntoSentences(paragraph);
  if (sentences.length <= 1) {
    chunks.push(paragraph);
    return;
  }

  let current = "";

  for (const sentence of sentences) {
    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }

    if (current) {
      chunks.push(current);
    }

    if (sentence.length > maxChars) {
      chunks.push(sentence);
      current = "";
      continue;
    }

    current = sentence;
  }

  if (current) {
    chunks.push(current);
  }
}

function splitIntoSentences(paragraph) {
  return paragraph
    .split(/(?<=[.!?…])\s+/u)
    .map((part) => part.trim())
    .filter(Boolean);
}

function normalizeLimit(value, fallback) {
  if (value == null) {
    return fallback;
  }

  const numeric = Number.parseInt(value, 10);
  if (!Number.isInteger(numeric) || numeric < 50) {
    throw new ValidationError("Chunk size limit must be an integer of at least 50.");
  }

  return numeric;
}

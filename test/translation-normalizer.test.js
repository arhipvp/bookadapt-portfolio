import test from "node:test";
import assert from "node:assert/strict";
import { extractCharacterCandidates, normalizeTranslationResponse } from "../src/services/translation-normalizer.js";

test("normalizeTranslationResponse keeps known names and falls back to Narrator", () => {
  const result = normalizeTranslationResponse({
    chunkId: "chunk_1",
    level: "B1",
    knownCharacters: [{ name: "Анна" }],
    payload: {
      chunk_id: "chunk_1",
      level: "B1",
      translated_text: "Anna sagte hallo. Dann kam eine Beschreibung.",
      segments: [
        {
          type: "dialogue",
          speaker: "анна",
          text: "Hallo!",
          source_excerpt: "Анна сказала привет",
        },
        {
          type: "dialogue",
          speaker: "",
          text: "Beschreibung",
          source_excerpt: "далее авторский текст",
        },
      ],
    },
  });

  assert.equal(result.segments[0].speaker, "Анна");
  assert.equal(result.segments[1].speaker, "Narrator");
});

test("extractCharacterCandidates ignores Narrator", () => {
  const candidates = extractCharacterCandidates({
    segments: [
      { speaker: "Narrator" },
      { speaker: "Анна" },
      { speaker: "Пётр" },
      { speaker: "Анна" },
    ],
  });

  assert.deepEqual(candidates, ["Анна", "Пётр"]);
});

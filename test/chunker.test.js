import test from "node:test";
import assert from "node:assert/strict";
import { previewChunks } from "../src/chunker.js";

test("previewChunks groups paragraphs under the limit", () => {
  const result = previewChunks(
    `Первый абзац с небольшим описанием сцены.\n\nВторой абзац тоже не слишком длинный.\n\nТретий абзац уже должен перейти в новый чанк.`,
    { maxChars: 90 },
  );

  assert.equal(result.length, 2);
  assert.match(result[0].text, /Первый абзац/);
  assert.match(result[0].text, /Второй абзац/);
  assert.match(result[1].text, /Третий абзац/);
});

test("previewChunks splits long paragraphs by sentence boundaries", () => {
  const result = previewChunks(
    "Это первое длинное предложение. Это второе длинное предложение. Это третье длинное предложение.",
    { maxChars: 70 },
  );

  assert.equal(result.length, 2);
  assert.match(result[0].text, /первое/);
  assert.match(result[1].text, /третье/);
});

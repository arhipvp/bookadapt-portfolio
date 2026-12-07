import test from "node:test";
import assert from "node:assert/strict";
import { mergeVoiceMetadata, formatVoiceLabel } from "../src/voice-catalog.js";
import { createCharacterVoiceSettings } from "../src/character-profiles.js";

test("mergeVoiceMetadata keeps local metadata and adds unknown discovered voices", () => {
  const merged = mergeVoiceMetadata(
    [
      { id: "de_DE-mls-medium", label: "MLS Medium", gender: "female" },
      { id: "de_DE-thorsten-high", label: "Thorsten High", gender: "male" },
    ],
    ["de_DE-mls-medium", "de_DE-eva_k-x_low", "de_DE-thorsten-high"],
  );

  assert.deepEqual(
    merged.map((voice) => [voice.id, voice.label, voice.gender]),
    [
      ["de_DE-eva_k-x_low", "Eva K X Low", "unknown"],
      ["de_DE-mls-medium", "MLS Medium", "female"],
      ["de_DE-thorsten-high", "Thorsten High", "male"],
    ],
  );
});

test("formatVoiceLabel humanizes de_DE voice ids", () => {
  assert.equal(formatVoiceLabel("de_DE-thorsten_emotional-medium"), "Thorsten Emotional Medium");
});

test("createCharacterVoiceSettings keeps one stable profile per character", () => {
  const selections = new Map([
    ["Frau Lohmann", { id: "de_DE-ramona-low", label: "Ramona Low", gender: "female" }],
    ["Anita Li", { id: "de_DE-ramona-low", label: "Ramona Low", gender: "female" }],
  ]);

  const values = [
    0.1, 0.9, 0.3, 0.7, 0.2, 0.4, 0.6, 0.8, 0.15,
    0.55, 0.25, 0.65, 0.35, 0.75, 0.45, 0.85, 0.05, 0.95,
  ];
  let index = 0;
  const settings = createCharacterVoiceSettings(selections, () => values[index++]);

  const lohmann = settings.get("Frau Lohmann");
  const anita = settings.get("Anita Li");

  assert.equal(lohmann.voiceId, "de_DE-ramona-low");
  assert.equal(anita.voiceId, "de_DE-ramona-low");
  assert.notEqual(lohmann.lengthScale, anita.lengthScale);
  assert.notEqual(lohmann.noiseSeed, anita.noiseSeed);
  assert.equal(typeof lohmann.noiseProfile.color, "string");
  assert.ok(lohmann.lengthScale >= 0.95 && lohmann.lengthScale <= 1.05);
  assert.ok(anita.lengthScale >= 0.95 && anita.lengthScale <= 1.05);
  assert.ok(lohmann.noiseScale >= 0.72 && lohmann.noiseScale <= 0.88);
  assert.ok(anita.noiseScale >= 0.72 && anita.noiseScale <= 0.88);
  assert.ok(lohmann.noiseWScale >= 0.8 && lohmann.noiseWScale <= 0.92);
  assert.ok(anita.noiseWScale >= 0.8 && anita.noiseWScale <= 0.92);
  assert.ok(lohmann.volume >= 0.97 && lohmann.volume <= 1.03);
  assert.ok(anita.volume >= 0.97 && anita.volume <= 1.03);
});

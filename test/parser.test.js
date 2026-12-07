import test from "node:test";
import assert from "node:assert/strict";
import { parseDialog, toNormalizedText } from "../src/parser.js";
import {
  applyVoiceSelections,
  buildSpeakerVoicePlan,
  detectSpeakerGender,
} from "../src/voice-assigner.js";
import { ValidationError } from "../src/errors.js";

test("parseDialog parses valid lines and multiline continuations", () => {
  const parsed = parseDialog(`Alice: Hello
this is still Alice

Bob: Hi there`);

  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], {
    speaker: "Alice",
    text: "Hello this is still Alice",
    index: 1,
  });
  assert.deepEqual(parsed[1], {
    speaker: "Bob",
    text: "Hi there",
    index: 2,
  });
});

test("parseDialog rejects broken format", () => {
  assert.throws(() => parseDialog("Hello without speaker"), ValidationError);
});

test("toNormalizedText returns canonical dialog format", () => {
  const normalized = toNormalizedText([
    { speaker: "Alice", text: "Hello" },
    { speaker: "Bob", text: "Hi" },
  ]);

  assert.equal(normalized, "Alice: Hello\nBob: Hi");
});

test("detectSpeakerGender uses title and name hints", () => {
  assert.equal(detectSpeakerGender("Frau Lohmann"), "female");
  assert.equal(detectSpeakerGender("Herr Becker"), "male");
  assert.equal(detectSpeakerGender("Alex Kim"), "unknown");
});

test("buildSpeakerVoicePlan orders recommended voices first", () => {
  const voices = [
    { id: "male-1", label: "Male 1", gender: "male" },
    { id: "female-1", label: "Female 1", gender: "female" },
    { id: "female-2", label: "Female 2", gender: "female" },
  ];

  const plan = buildSpeakerVoicePlan("Frau Lohmann", voices);

  assert.equal(plan.recommendedVoiceId, "female-1");
  assert.deepEqual(
    plan.orderedVoices.map((voice) => voice.id),
    ["female-1", "female-2", "male-1"],
  );
});

test("buildSpeakerVoicePlan uses configured female priority for project voices", () => {
  const voices = [
    { id: "de_DE-ramona-low", label: "Ramona Low", gender: "female" },
    { id: "de_DE-pavoque-low", label: "Pavoque Low", gender: "male" },
    { id: "de_DE-eva_k-x_low", label: "Eva K X Low", gender: "female" },
    { id: "de_DE-mls-medium", label: "MLS Medium", gender: "female" },
  ];

  const plan = buildSpeakerVoicePlan("Anita Li", voices);

  assert.equal(plan.recommendedVoiceId, "de_DE-mls-medium");
  assert.deepEqual(
    plan.orderedVoices.map((voice) => voice.id),
    [
      "de_DE-mls-medium",
      "de_DE-eva_k-x_low",
      "de_DE-ramona-low",
      "de_DE-pavoque-low",
    ],
  );
});

test("applyVoiceSelections uses explicit selection map", () => {
  const dialog = [
    { speaker: "Alice", text: "A", index: 1 },
    { speaker: "Bob", text: "B", index: 2 },
  ];

  const selections = new Map([
    [
      "Alice",
      {
        voiceId: "voice-a",
        voiceLabel: "Voice A",
        gender: "female",
        lengthScale: 1.0,
        noiseScale: 0.8,
        noiseWScale: 0.9,
        volume: 1.0,
        variationSeed: 101,
        noiseSeed: 202,
        noiseProfile: { color: "pink", amplitude: 0.005, weight: 0.08 },
      },
    ],
    [
      "Bob",
      {
        voiceId: "voice-b",
        voiceLabel: "Voice B",
        gender: "male",
        lengthScale: 0.95,
        noiseScale: 0.9,
        noiseWScale: 0.95,
        volume: 1.02,
        variationSeed: 303,
        noiseSeed: 404,
        noiseProfile: { color: "brown", amplitude: 0.006, weight: 0.09 },
      },
    ],
  ]);

  const result = applyVoiceSelections(dialog, selections);

  assert.equal(result[0].voiceId, "voice-a");
  assert.equal(result[0].voiceLabel, "Voice A");
  assert.equal(result[1].voiceId, "voice-b");
});

import { ValidationError } from "./errors.js";

const FEMALE_VOICE_PRIORITY = [
  "de_DE-mls-medium",
  "de_DE-eva_k-x_low",
  "de_DE-ramona-low",
];

const MALE_VOICE_PRIORITY = [
  "de_DE-thorsten-high",
  "de_DE-pavoque-low",
];

const FEMALE_HINTS = [
  "frau",
  "mrs",
  "ms",
  "miss",
  "madam",
  "madame",
  "anita",
  "anna",
  "maria",
  "kerstin",
  "eva",
  "ramona",
];

const MALE_HINTS = [
  "herr",
  "mr",
  "sir",
  "mister",
  "thorsten",
  "karl",
  "karlsson",
  "thomas",
  "peter",
];

export function applyVoiceSelections(dialog, selections) {
  return dialog.map((entry) => {
    const setting = selections.get(entry.speaker);
    if (!setting) {
      throw new ValidationError(`No voice selected for speaker "${entry.speaker}".`);
    }

    return {
      ...entry,
      voiceId: setting.voiceId,
      voiceLabel: setting.voiceLabel,
      voiceGender: setting.gender,
      lengthScale: setting.lengthScale,
      noiseScale: setting.noiseScale,
      noiseWScale: setting.noiseWScale,
      volume: setting.volume,
      noiseSeed: setting.noiseSeed,
      variationSeed: setting.variationSeed,
      noiseProfile: setting.noiseProfile,
    };
  });
}

export function buildSpeakerVoicePlans(dialog, voices) {
  const speakers = [...new Set(dialog.map((entry) => entry.speaker))];
  return speakers.map((speaker) => buildSpeakerVoicePlan(speaker, voices));
}

export function buildSpeakerVoicePlan(speaker, voices) {
  const guessedGender = detectSpeakerGender(speaker);
  const recommendedVoices = sortVoicesByPriority(
    voices.filter((voice) => voice.gender === guessedGender),
    guessedGender,
  );
  const fallbackVoices = sortVoicesByPriority(
    voices.filter((voice) => voice.gender !== guessedGender),
    guessedGender === "unknown" ? "unknown" : "fallback",
  );
  const orderedVoices =
    guessedGender === "unknown" ? [...voices] : [...recommendedVoices, ...fallbackVoices];

  return {
    speaker,
    guessedGender,
    recommendedVoiceId: orderedVoices[0]?.id ?? null,
    orderedVoices,
  };
}

export function detectSpeakerGender(speaker) {
  const normalized = speaker.trim().toLowerCase();

  if (FEMALE_HINTS.some((hint) => normalized.includes(hint))) {
    return "female";
  }

  if (MALE_HINTS.some((hint) => normalized.includes(hint))) {
    return "male";
  }

  return "unknown";
}

function sortVoicesByPriority(voices, bucket) {
  const priority = getPriorityList(bucket);
  return [...voices].sort((left, right) => {
    const leftRank = getVoiceRank(left.id, priority);
    const rightRank = getVoiceRank(right.id, priority);

    if (leftRank !== rightRank) {
      return leftRank - rightRank;
    }

    return left.label.localeCompare(right.label, "en");
  });
}

function getPriorityList(bucket) {
  if (bucket === "female") {
    return FEMALE_VOICE_PRIORITY;
  }

  if (bucket === "male") {
    return MALE_VOICE_PRIORITY;
  }

  return [];
}

function getVoiceRank(voiceId, priority) {
  const index = priority.indexOf(voiceId);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

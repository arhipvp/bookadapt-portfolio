import { randomInt } from "node:crypto";

// Natural-safe ranges: enough variation to avoid identical runs, but not enough
// to distort diction or create caricatured pacing/timbre.
const VARIATION_RANGES = {
  lengthScale: [0.95, 1.05],
  noiseScale: [0.72, 0.88],
  noiseWScale: [0.8, 0.92],
  volume: [0.97, 1.03],
};

const NOISE_COLORS = ["pink", "brown", "white", "blue"];
const NOISE_AMPLITUDE = [0.0035, 0.0095];
const NOISE_WEIGHT = [0.045, 0.115];
const NOISE_HIGH_PASS = [80, 180];
const NOISE_LOW_PASS = [2800, 5200];

export function createCharacterVoiceSettings(selections, rng = Math.random) {
  const settings = new Map();

  for (const [speaker, voice] of selections.entries()) {
    settings.set(speaker, {
      ...voice,
      voiceId: voice.id,
      voiceLabel: voice.label,
      variationSeed: randomSeed(),
      noiseSeed: randomSeed(),
      lengthScale: randomInRange(VARIATION_RANGES.lengthScale, rng),
      noiseScale: randomInRange(VARIATION_RANGES.noiseScale, rng),
      noiseWScale: randomInRange(VARIATION_RANGES.noiseWScale, rng),
      volume: randomInRange(VARIATION_RANGES.volume, rng),
      noiseProfile: {
        color: pickFrom(NOISE_COLORS, rng),
        amplitude: randomInRange(NOISE_AMPLITUDE, rng),
        weight: randomInRange(NOISE_WEIGHT, rng),
        highPassHz: Math.round(randomInRange(NOISE_HIGH_PASS, rng)),
        lowPassHz: Math.round(randomInRange(NOISE_LOW_PASS, rng)),
      },
    });
  }

  return settings;
}

export function summarizeCharacterSettings(settings) {
  return [...settings.entries()].map(([speaker, setting]) => ({
    speaker,
    voiceId: setting.voiceId,
    label: setting.voiceLabel,
    gender: setting.gender,
    lengthScale: setting.lengthScale,
    noiseScale: setting.noiseScale,
    noiseWScale: setting.noiseWScale,
    volume: setting.volume,
    variationSeed: setting.variationSeed,
    noiseSeed: setting.noiseSeed,
    noiseProfile: setting.noiseProfile,
  }));
}

function randomInRange([min, max], rng) {
  const value = min + (max - min) * rng();
  return Number(value.toFixed(3));
}

function pickFrom(values, rng) {
  const index = Math.floor(rng() * values.length);
  return values[Math.min(index, values.length - 1)];
}

function randomSeed() {
  return randomInt(1, 2_147_483_647);
}

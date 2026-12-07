import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { ValidationError } from "./errors.js";

export async function promptForVoiceSelections(plans) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new ValidationError(
      "Interactive voice selection requires a terminal. Run the CLI in an interactive console.",
    );
  }

  const rl = readline.createInterface({ input, output });
  const selections = new Map();

  try {
    for (const plan of plans) {
      const ordered = dedupeVoices(plan.orderedVoices);
      const defaultIndex = ordered.findIndex((voice) => voice.id === plan.recommendedVoiceId);
      const fallbackIndex = defaultIndex >= 0 ? defaultIndex : 0;

      printPlan(plan, ordered, fallbackIndex);

      while (true) {
        const answer = await rl.question(
          `Choose voice for "${plan.speaker}" [${fallbackIndex + 1}]: `,
        );
        const trimmed = answer.trim();

        if (!trimmed) {
          selections.set(plan.speaker, ordered[fallbackIndex]);
          break;
        }

        const numericChoice = Number.parseInt(trimmed, 10);
        if (
          Number.isInteger(numericChoice) &&
          numericChoice >= 1 &&
          numericChoice <= ordered.length
        ) {
          selections.set(plan.speaker, ordered[numericChoice - 1]);
          break;
        }

        console.log(`Invalid selection "${trimmed}". Enter a number from 1 to ${ordered.length}.`);
      }

      console.log("");
    }
  } finally {
    rl.close();
  }

  return selections;
}

export function printSelectionSummary(selections) {
  console.log("Selected voices:");
  for (const [speaker, voice] of selections.entries()) {
    console.log(`- ${speaker} -> ${voice.label} (${voice.id})`);
  }
  console.log("");
}

export function printCharacterSettingsSummary(settings) {
  console.log("Character voice profiles:");
  for (const [speaker, setting] of settings.entries()) {
    console.log(
      `- ${speaker} -> ${setting.voiceLabel} (${setting.voiceId}), length=${setting.lengthScale}, noise=${setting.noiseScale}, noiseW=${setting.noiseWScale}, volume=${setting.volume}, variationSeed=${setting.variationSeed}, noiseSeed=${setting.noiseSeed}, roomTone=${setting.noiseProfile.color}/${setting.noiseProfile.amplitude}/${setting.noiseProfile.weight}`,
    );
  }
  console.log("");
}

function printPlan(plan, orderedVoices, defaultIndex) {
  const recommendationText = describeRecommendation(plan.guessedGender);
  console.log(`Speaker: ${plan.speaker}`);
  console.log(`Recommendation: ${recommendationText}`);
  console.log("Voices:");

  orderedVoices.forEach((voice, index) => {
    const marker = index === defaultIndex ? "*" : " ";
    const bucket = plan.guessedGender !== "unknown" && voice.gender === plan.guessedGender
      ? "recommended"
      : "fallback";
    console.log(
      ` ${marker} ${index + 1}. ${voice.label} (${voice.id}, ${voice.gender}, ${bucket})`,
    );
  });
}

function describeRecommendation(guessedGender) {
  if (guessedGender === "female") {
    return "female-coded voice recommended";
  }

  if (guessedGender === "male") {
    return "male-coded voice recommended";
  }

  return "no confident gender heuristic; using the first voice as default";
}

function dedupeVoices(voices) {
  const seen = new Set();
  const unique = [];
  for (const voice of voices) {
    if (seen.has(voice.id)) {
      continue;
    }

    seen.add(voice.id);
    unique.push(voice);
  }

  return unique;
}

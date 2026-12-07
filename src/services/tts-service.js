import fs from "node:fs/promises";
import path from "node:path";
import { assembleAudio } from "../audio-assembler.js";
import { createCharacterVoiceSettings } from "../character-profiles.js";
import { ensurePiperRuntime, ensureVoiceModelsAvailable, synthesizeDialogLine } from "../piper-client.js";
import { TtsGenerationError, ValidationError } from "../errors.js";
import { createAudioJobLogger } from "./audio-job-logger.js";

export async function synthesizeChunkAudio({
  project,
  chunk,
  config,
  outputDir,
  speechRate = 1.0,
}) {
  const segments = Array.isArray(chunk.segments) ? chunk.segments : [];
  if (segments.length === 0) {
    throw new ValidationError("Chunk does not have translated segments to voice.");
  }

  const selections = buildVoiceSelections(project, config.voices, segments);
  const settings = createCharacterVoiceSettings(selections);
  const voiceIds = [...new Set([...settings.values()].map((setting) => setting.voiceId))];
  const workDir = path.join(outputDir, `.tmp-${chunk.id}-${Date.now()}`);
  const txtPath = path.join(outputDir, `${chunk.id}.txt`);
  const mp3Path = path.join(outputDir, `${chunk.id}.mp3`);
  const logger = await createAudioJobLogger({
    outputDir,
    chunkId: chunk.id,
  });

  await fs.mkdir(outputDir, { recursive: true });
  await fs.mkdir(workDir, { recursive: true });
  const cleanupRuntime = await ensurePiperRuntime(config);

  try {
    await logger.info("Audio job started", {
      projectId: project.id,
      chunkId: chunk.id,
      segmentCount: segments.length,
      speechRate,
      workDir,
    });
    await logger.info("Resolved voice selections", {
      voices: [...settings.entries()].map(([speaker, setting]) => ({
        speaker,
        voiceId: setting.voiceId,
      })),
    });

    await logger.info("Ensuring Piper voice models", {
      voiceIds,
    });
    await ensureVoiceModelsAvailable(config, voiceIds);
    const audioSegments = [];

    for (const [index, segment] of segments.entries()) {
      const setting = settings.get(segment.speaker);
      const entry = {
        index: index + 1,
        speaker: segment.speaker,
        text: segment.text,
        voiceId: setting.voiceId,
        voiceLabel: setting.voiceLabel,
        voiceGender: setting.gender,
        lengthScale: applySpeechRate(setting.lengthScale, speechRate),
        noiseScale: setting.noiseScale,
        noiseWScale: setting.noiseWScale,
        volume: setting.volume,
        noiseSeed: setting.noiseSeed,
        variationSeed: setting.variationSeed,
        noiseProfile: setting.noiseProfile,
      };

      await logger.info("Synthesizing segment", {
        index: index + 1,
        speaker: segment.speaker,
        voiceId: setting.voiceId,
        effectiveLengthScale: entry.lengthScale,
      });
      const wavPath = await synthesizeDialogLine({
        entry,
        outputDir: workDir,
        config,
      });
      await logger.info("Segment synthesized", {
        index: index + 1,
        wavPath,
      });

      audioSegments.push({
        path: wavPath,
        speaker: segment.speaker,
        noiseProfile: {
          ...setting.noiseProfile,
          seed: setting.noiseSeed,
        },
      });
    }

    await fs.writeFile(
      txtPath,
      `${segments.map((segment) => `${segment.speaker}: ${segment.text}`).join("\n")}\n`,
      "utf8",
    );
    await logger.info("Chunk transcript written", {
      txtPath,
    });

    await logger.info("Assembling MP3 with ffmpeg", {
      outputFile: mp3Path,
    });
    await assembleAudio({
      segments: audioSegments,
      outputFile: mp3Path,
      workingDirectory: workDir,
    });
    await logger.info("Audio job finished successfully", {
      mp3Path,
    });
  } catch (error) {
    await logger.error("Audio job failed", {
      message: error.message,
      name: error.name,
    });
    error.context = {
      ...(error.context || {}),
      logPath: logger.logPath,
      mp3Path,
      txtPath,
    };
    throw error;
  } finally {
    await cleanupRuntime();
    await fs.rm(workDir, { recursive: true, force: true });
  }

  return {
    mp3Path,
    txtPath,
    logPath: logger.logPath,
    generatedAt: new Date().toISOString(),
  };
}

function buildVoiceSelections(project, availableVoices, segments) {
  const selections = new Map();
  const byName = new Map(project.characters.map((character) => [character.name, character]));

  for (const segment of segments) {
    if (selections.has(segment.speaker)) {
      continue;
    }

    const character = byName.get(segment.speaker);
    const voice = selectVoiceForCharacter(character, availableVoices);
    selections.set(segment.speaker, voice);
  }

  return selections;
}

function selectVoiceForCharacter(character, availableVoices) {
  if (!character) {
    return availableVoices[0];
  }

  return availableVoices.find((voice) => voice.id === character.voiceId) ?? availableVoices[0];
}

function applySpeechRate(lengthScale, speechRate) {
  const normalizedRate = Number.isFinite(speechRate) ? speechRate : 1.0;
  const base = Number.isFinite(lengthScale) ? lengthScale : 1.0;
  const effective = base / Math.min(Math.max(normalizedRate, 0.6), 1.6);
  return Number(effective.toFixed(3));
}

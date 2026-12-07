import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { TtsGenerationError } from "./errors.js";

const DEFAULT_PAUSE_SECONDS = 0.35;

export async function assembleAudio({
  segments,
  outputFile,
  workingDirectory,
  pauseSeconds = DEFAULT_PAUSE_SECONDS,
}) {
  if (!segments.length) {
    throw new TtsGenerationError("No audio segments were generated.");
  }

  const silenceFile = path.join(workingDirectory, "pause.mp3");
  const listFile = path.join(workingDirectory, "concat.txt");
  const normalizedSegments = [];

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const wavPath = segment.path;
    const mp3Path = path.join(
      workingDirectory,
      `${String(index + 1).padStart(4, "0")}-normalized.mp3`,
    );
    await renderSegmentWithNoise({
      wavPath,
      mp3Path,
      noiseProfile: segment.noiseProfile,
    });
    normalizedSegments.push(mp3Path);
  }

  await runFfmpeg([
    "-y",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=channel_layout=stereo:sample_rate=44100",
    "-t",
    String(pauseSeconds),
    "-q:a",
    "9",
    "-acodec",
    "libmp3lame",
    silenceFile,
  ]);

  const concatEntries = [];
  normalizedSegments.forEach((segmentPath, index) => {
    concatEntries.push(`file '${toConcatPath(segmentPath)}'`);
    if (index < normalizedSegments.length - 1) {
      concatEntries.push(`file '${toConcatPath(silenceFile)}'`);
    }
  });

  await fs.writeFile(listFile, `${concatEntries.join(os.EOL)}${os.EOL}`, "utf8");

  await runFfmpeg([
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listFile,
    "-acodec",
    "libmp3lame",
    "-b:a",
    "192k",
    outputFile,
  ]);
}

async function renderSegmentWithNoise({ wavPath, mp3Path, noiseProfile }) {
  const color = noiseProfile?.color || "pink";
  const amplitude = noiseProfile?.amplitude ?? 0.005;
  const weight = noiseProfile?.weight ?? 0.07;
  const highPassHz = noiseProfile?.highPassHz ?? 120;
  const lowPassHz = noiseProfile?.lowPassHz ?? 3600;
  const seed = noiseProfile?.seed ?? 0;

  await runFfmpeg([
    "-y",
    "-i",
    wavPath,
    "-f",
    "lavfi",
    "-i",
    `anoisesrc=color=${color}:amplitude=${amplitude}:sample_rate=44100:seed=${seed}`,
    "-filter_complex",
    `[0:a]aresample=44100,volume=1.0[a0];[1:a]highpass=f=${highPassHz},lowpass=f=${lowPassHz}[n0];[a0][n0]amix=inputs=2:weights='1 ${weight}':normalize=0:duration=first[aout]`,
    "-map",
    "[aout]",
    "-shortest",
    "-ac",
    "1",
    "-acodec",
    "libmp3lame",
    "-b:a",
    "192k",
    mp3Path,
  ]);
}

function toConcatPath(filePath) {
  return filePath.replace(/'/g, "'\\''").replace(/\\/g, "/");
}

function runFfmpeg(args) {
  if (!ffmpegPath) {
    throw new TtsGenerationError("ffmpeg-static did not provide a binary path.");
  }

  return new Promise((resolve, reject) => {
    const processRef = spawn(ffmpegPath, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    let stderr = "";
    processRef.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    processRef.on("error", (error) => {
      reject(new TtsGenerationError(`Failed to start ffmpeg: ${error.message}`));
    });

    processRef.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(
        new TtsGenerationError(
          `ffmpeg exited with code ${code}. ${stderr.trim()}`.trim(),
        ),
      );
    });
  });
}

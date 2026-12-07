import { ValidationError } from "./errors.js";

const SPEAKER_LINE_REGEX = /^([^:\r\n]+):\s*(.+)$/;

export function parseDialog(input) {
  if (!input || !input.trim()) {
    throw new ValidationError("Dialog input is empty.");
  }

  const lines = input
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim());

  const dialog = [];
  let current = null;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (!line) {
      continue;
    }

    const speakerMatch = line.match(SPEAKER_LINE_REGEX);
    if (speakerMatch) {
      const speaker = speakerMatch[1].trim();
      const text = speakerMatch[2].trim();

      if (!speaker || !text) {
        throw buildLineError(lineIndex, line);
      }

      current = {
        speaker,
        text,
        index: dialog.length + 1,
      };
      dialog.push(current);
      continue;
    }

    if (!current) {
      throw buildLineError(lineIndex, line);
    }

    current.text = `${current.text} ${line}`.trim();
  }

  if (dialog.length === 0) {
    throw new ValidationError("No dialog lines were found in the input.");
  }

  return dialog;
}

export function toNormalizedText(dialog) {
  return dialog.map((line) => `${line.speaker}: ${line.text}`).join("\n");
}

function buildLineError(lineIndex, line) {
  return new ValidationError(
    `Invalid dialog format at line ${lineIndex + 1}: "${line}". Expected "Speaker: text".`,
  );
}

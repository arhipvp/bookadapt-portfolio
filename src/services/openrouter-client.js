import { ValidationError } from "../errors.js";

export class OpenRouterClient {
  constructor({ apiKey, model, baseUrl = "https://openrouter.ai/api/v1", appName }) {
    this.apiKey = apiKey;
    this.model = model;
    this.baseUrl = baseUrl;
    this.appName = appName;
  }

  async translateChunk({ chunkId, level, sourceText, characters }) {
    if (!this.apiKey) {
      throw new ValidationError("OPENROUTER_API_KEY is not configured.");
    }

    const prompt = buildPrompt({ chunkId, level, sourceText, characters });
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "http://localhost",
        "X-Title": this.appName,
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.2,
        response_format: {
          type: "json_object",
        },
        messages: [
          {
            role: "system",
            content:
              "You translate Russian fiction into learner-friendly German. Always return strict JSON only.",
          },
          {
            role: "user",
            content: prompt,
          },
        ],
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new ValidationError(
        `OpenRouter request failed with ${response.status}: ${body}`.trim(),
      );
    }

    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new ValidationError("OpenRouter returned an empty completion.");
    }

    return content;
  }
}

function buildPrompt({ chunkId, level, sourceText, characters }) {
  const characterList = characters.length
    ? characters.map((character) => `- ${character.name}`).join("\n")
    : "- Narrator";

  return `Task:
Translate the following Russian prose chunk into German for CEFR level ${level}.
Keep the meaning but simplify vocabulary and syntax for the level.
Split the German result into ordered segments.
Use "Narrator" for narration and uncertain attribution.
Reuse known character names exactly when applicable.
Do not invent metadata outside the JSON contract.

Known characters:
${characterList}

Return JSON with this shape:
{
  "chunk_id": "${chunkId}",
  "level": "${level}",
  "translated_text": "full translated chunk",
  "segments": [
    {
      "type": "narration" | "dialogue",
      "speaker": "Narrator or exact character name",
      "text": "German segment text",
      "source_excerpt": "short matching excerpt from Russian source"
    }
  ]
}

Russian source:
${sourceText}`;
}

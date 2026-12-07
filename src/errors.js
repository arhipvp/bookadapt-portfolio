export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
  }
}

export class TtsGenerationError extends Error {
  constructor(message, context = {}) {
    super(message);
    this.name = "TtsGenerationError";
    this.context = context;
  }
}

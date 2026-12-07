import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ProjectStore, createCharacter } from "../src/services/project-store.js";

test("ProjectStore creates, saves, and reloads projects", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "dialog-project-store-"));
  const store = new ProjectStore({ rootDir });
  const voices = [{ id: "de_DE-mls-medium", label: "MLS Medium", gender: "female" }];

  const project = await store.createProject({ name: "Book A", availableVoices: voices });

  assert.equal(project.name, "Book A");
  assert.equal(project.characters[0].name, "Narrator");

  const loaded = await store.loadProject(project.id);
  loaded.characters.push(
    createCharacter({
      name: "Анна",
      aliases: ["Аня"],
      availableVoices: voices,
      preferredVoiceId: voices[0].id,
    }),
  );
  await store.saveProject(loaded);

  const reloaded = await store.loadProject(project.id);
  assert.equal(reloaded.characters.length, 2);
  assert.equal(reloaded.characters[1].name, "Анна");
});

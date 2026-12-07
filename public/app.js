const state = {
  config: null,
  projects: [],
  currentProject: null,
  activeChunkId: null,
  previewChunks: [],
  pendingCharactersByChunk: {},
};

const projectsList = document.querySelector("#projects-list");
const statusBanner = document.querySelector("#status-banner");
const projectTitle = document.querySelector("#project-title");
const projectMeta = document.querySelector("#project-meta");
const appName = document.querySelector("#app-name");
const emptyState = document.querySelector("#empty-state");
const triLayout = document.querySelector("#tri-layout");
const sourceColumn = document.querySelector("#source-column");
const translationColumn = document.querySelector("#translation-column");
const audioColumn = document.querySelector("#audio-column");
const previewList = document.querySelector("#preview-list");
const levelSelect = document.querySelector("#level-select");
const ingestModal = document.querySelector("#ingest-modal");
const pendingModal = document.querySelector("#pending-characters-modal");
const pendingCharactersList = document.querySelector("#pending-characters-list");
const previewTemplate = document.querySelector("#preview-item-template");

document.querySelector("#create-project-form").addEventListener("submit", onCreateProject);
document.querySelector("#chunk-form").addEventListener("submit", onCreateSession);
document.querySelector("#preview-button").addEventListener("click", onPreviewChunks);
document.querySelector("#open-ingest-button").addEventListener("click", () => setIngestOpen(true));
document.querySelector("#bottom-add-button").addEventListener("click", () => setIngestOpen(true));
document.querySelector("#confirm-pending-button").addEventListener("click", onConfirmPendingCharacters);
document.querySelector("#cancel-pending-button").addEventListener("click", () => closePendingModal());
document.body.addEventListener("click", onBodyClick);

boot().catch(showError);

async function boot() {
  state.config = await api("/api/config");
  syncBranding();
  fillLevels();
  await loadProjects();
  setStatus(
    state.config.openRouterConfigured
      ? "OpenRouter настроен. Активный чанк можно переводить сразу."
      : "OPENROUTER_API_KEY не настроен. Интерфейс доступен, но перевод пока не сработает.",
    !state.config.openRouterConfigured,
  );
}

function syncBranding() {
  const title = state.config?.appName?.trim() || "BookAdapt";
  document.title = title;
  appName.textContent = title;
}

async function loadProjects(selectedId = null) {
  const response = await api("/api/projects");
  state.projects = response.projects;
  renderProjects();

  const nextId = selectedId ?? state.currentProject?.id ?? response.projects[0]?.id ?? null;
  if (nextId) {
    await selectProject(nextId);
  } else {
    state.currentProject = null;
    state.activeChunkId = null;
    state.pendingCharactersByChunk = {};
    renderWorkspace();
  }
}

async function selectProject(projectId, preferredChunkId = null) {
  state.currentProject = await api(`/api/projects/${projectId}`);
  state.pendingCharactersByChunk = state.currentProject.pendingCharactersByChunk ?? {};
  const orderedChunks = getOrderedChunks();
  state.activeChunkId =
    preferredChunkId && orderedChunks.some((chunk) => chunk.id === preferredChunkId)
      ? preferredChunkId
      : orderedChunks[0]?.id ?? null;
  renderProjects();
  renderWorkspace();
  centerActiveCards();
}

async function onCreateProject(event) {
  event.preventDefault();
  const input = document.querySelector("#project-name");
  const project = await api("/api/projects", {
    method: "POST",
    body: JSON.stringify({ name: input.value }),
  });
  input.value = "";
  await loadProjects(project.id);
  setStatus("Проект создан.");
}

async function onPreviewChunks() {
  ensureProject();
  const sourceText = document.querySelector("#source-text").value;
  const maxChars = Number.parseInt(document.querySelector("#chunk-limit").value, 10);
  const response = await api(`/api/projects/${state.currentProject.id}/chunk-preview`, {
    method: "POST",
    body: JSON.stringify({ sourceText, maxChars }),
  });
  state.previewChunks = response.chunks;
  renderPreview();
  setStatus(`Построено чанков: ${response.chunks.length}.`);
}

async function onCreateSession(event) {
  event.preventDefault();
  ensureProject();
  if (state.previewChunks.length === 0) {
    await onPreviewChunks();
  }

  const title = document.querySelector("#session-title").value;
  const level = levelSelect.value;
  const sourceText = document.querySelector("#source-text").value;
  const chunks = [...document.querySelectorAll(".preview-text")]
    .map((textarea) => textarea.value.trim())
    .filter(Boolean)
    .map((text) => ({ text }));

  const project = await api(`/api/projects/${state.currentProject.id}/sessions`, {
    method: "POST",
    body: JSON.stringify({ title, level, sourceText, chunks }),
  });

  state.currentProject = project;
  state.pendingCharactersByChunk = project.pendingCharactersByChunk ?? {};
  const orderedChunks = project.orderedChunks ?? [];
  state.activeChunkId = orderedChunks.at(-chunks.length)?.id ?? orderedChunks.at(-1)?.id ?? null;
  state.previewChunks = [];
  document.querySelector("#chunk-form").reset();
  fillLevels();
  renderWorkspace();
  setIngestOpen(false);
  setStatus("Новые чанки добавлены в конец списка.");
  centerActiveCards();
}

async function onConfirmPendingCharacters() {
  const chunk = getActiveChunk();
  if (!chunk) {
    return;
  }

  const accepted = [...pendingCharactersList.querySelectorAll("[data-pending-name]:checked")].map((input) => ({
    name: input.dataset.pendingName,
    voiceId: input.dataset.pendingVoiceId || "",
  }));

  state.currentProject = await api(`/api/projects/${state.currentProject.id}/characters/confirm`, {
    method: "POST",
    body: JSON.stringify({
      chunkId: chunk.id,
      accepted,
    }),
  });
  state.pendingCharactersByChunk = state.currentProject.pendingCharactersByChunk ?? {};
  closePendingModal();
  renderWorkspace();
  setStatus("Список персонажей обновлен.");
}

async function onBodyClick(event) {
  const activateButton = event.target.closest("[data-activate-chunk]");
  if (activateButton) {
    state.activeChunkId = activateButton.dataset.activateChunk;
    renderWorkspace();
    centerActiveCards();
    return;
  }

  if (event.target.closest("[data-close-modal]")) {
    setIngestOpen(false);
    return;
  }

  if (event.target.closest("[data-close-pending]")) {
    closePendingModal();
    return;
  }

  const projectButton = event.target.closest("[data-project-id]");
  if (projectButton) {
    await selectProject(projectButton.dataset.projectId);
    return;
  }

  const translateButton = event.target.closest("[data-translate-chunk]");
  if (translateButton) {
    await translateChunk(translateButton.dataset.translateChunk);
    return;
  }

  const saveChunkButton = event.target.closest("[data-save-chunk]");
  if (saveChunkButton) {
    await saveChunk(saveChunkButton.dataset.saveChunk);
    return;
  }

  const audioButton = event.target.closest("[data-audio-chunk]");
  if (audioButton) {
    await generateAudio(audioButton.dataset.audioChunk);
    return;
  }

  const deleteButton = event.target.closest("[data-delete-chunk]");
  if (deleteButton) {
    await deleteChunk(deleteButton.dataset.deleteChunk);
    return;
  }

  const saveCharacterButton = event.target.closest("[data-save-character]");
  if (saveCharacterButton) {
    await saveCharacter(saveCharacterButton.dataset.saveCharacter);
    return;
  }

  const addCharacterButton = event.target.closest("[data-add-character-button]");
  if (addCharacterButton) {
    await addCharacterFromRail();
  }
}

function renderProjects() {
  projectsList.innerHTML = state.projects.length
    ? state.projects.map(renderProjectCard).join("")
    : `<p class="muted">Пока нет проектов.</p>`;
}

function renderWorkspace() {
  if (!state.currentProject) {
    projectTitle.textContent = "Откройте проект";
    projectMeta.innerHTML = "";
    emptyState.classList.remove("hidden");
    triLayout.classList.add("hidden");
    setIngestOpen(false);
    closePendingModal();
    return;
  }

  const orderedChunks = getOrderedChunks();
  if (orderedChunks.length > 0 && !orderedChunks.some((chunk) => chunk.id === state.activeChunkId)) {
    state.activeChunkId = orderedChunks[0].id;
  }

  emptyState.classList.add("hidden");
  triLayout.classList.remove("hidden");
  projectTitle.textContent = state.currentProject.name;
  projectMeta.innerHTML = [
    `<span class="tag">${state.currentProject.summary.chunkCount} chunks</span>`,
    `<span class="tag">${state.currentProject.summary.sessionCount} sessions</span>`,
    `<span class="tag">${state.currentProject.summary.characterCount} roles</span>`,
  ].join("");

  renderSourceColumn(orderedChunks);
  renderTranslationColumn(orderedChunks);
  renderAudioColumn();
  renderPreview();
  renderPendingCharacters();
}

function renderSourceColumn(chunks) {
  if (chunks.length === 0) {
    sourceColumn.innerHTML = `<p class="muted">Чанков пока нет. Добавьте первую часть книги кнопкой ниже.</p>`;
    return;
  }

  sourceColumn.innerHTML = chunks.map((chunk, index) => renderSourceChunk(chunk, index)).join("");
}

function renderTranslationColumn(chunks) {
  if (chunks.length === 0) {
    translationColumn.innerHTML = `<p class="muted">Перевод появится после создания чанков.</p>`;
    return;
  }

  translationColumn.innerHTML = chunks.map((chunk, index) => renderTranslationChunk(chunk, index)).join("");
}

function renderAudioColumn() {
  const chunk = getActiveChunk();
  if (!chunk) {
    audioColumn.innerHTML = `<div class="audio-card"><p class="muted">Выберите чанк, чтобы увидеть аудио.</p></div>`;
    return;
  }

  const speechRate = chunk.audioSettings?.speechRate ?? 1.0;
  const hasReadyAudio = chunk.status === "voiced" && Boolean(chunk.media?.mp3Url);

  audioColumn.innerHTML = `
    <article class="audio-card active-card" data-active-card="audio">
      <div class="chunk-meta">
        <div>
          <p class="eyebrow">Активный чанк</p>
          <strong>${escapeHtml(chunk.sessionTitle || "Session")} · Chunk ${getActiveChunkIndex() + 1}</strong>
        </div>
        <span class="tag ${hasReadyAudio ? "" : "warn"}">${hasReadyAudio ? "ready" : escapeHtml(chunk.status)}</span>
      </div>
      <p class="muted">Аудио генерируется из внутренней speaker-разметки этого перевода.</p>
      <div class="stack compact">
        <label for="speech-rate-input">Скорость речи</label>
        <input
          id="speech-rate-input"
          type="range"
          min="0.6"
          max="1.6"
          step="0.05"
          value="${escapeHtmlAttribute(String(speechRate))}"
        >
        <div class="audio-meta">
          <span class="tag">x${escapeHtml(speechRate.toFixed(2))}</span>
        </div>
      </div>
      <div class="actions">
        <button type="button" class="warn" data-audio-chunk="${chunk.id}">
          ${hasReadyAudio ? "Перегенерировать MP3" : "Сгенерировать MP3"}
        </button>
      </div>
      ${renderAudioBody(chunk)}
    </article>
  `;
}

function renderPreview() {
  if (state.previewChunks.length === 0) {
    previewList.innerHTML = `<p class="muted">Сделайте предпросмотр, чтобы проверить будущие чанки.</p>`;
    return;
  }

  previewList.innerHTML = "";
  state.previewChunks.forEach((chunk) => {
    const fragment = previewTemplate.content.cloneNode(true);
    fragment.querySelector(".chunk-index").textContent = chunk.index;
    fragment.querySelector(".chunk-meta").textContent = `${chunk.charCount} chars`;
    fragment.querySelector(".preview-text").value = chunk.text;
    previewList.append(fragment);
  });
}

function renderPendingCharacters() {
  const chunk = getActiveChunk();
  const pending = chunk ? state.pendingCharactersByChunk[chunk.id] ?? [] : [];
  pendingCharactersList.innerHTML = pending.length
    ? pending.map((item, index) => `
        <label class="pending-card">
          <div class="card-head">
            <strong>${escapeHtml(item.name)}</strong>
            <span class="tag">${escapeHtml(item.voiceId || "auto")}</span>
          </div>
          <input
            type="checkbox"
            checked
            data-pending-name="${escapeHtmlAttribute(item.name)}"
            data-pending-voice-id="${escapeHtmlAttribute(item.voiceId || "")}"
          >
          <span class="muted">Добавить этого персонажа в общий список проекта.</span>
        </label>
      `).join("")
    : `<p class="muted">Новых персонажей нет.</p>`;

  pendingModal.classList.toggle("hidden", pending.length === 0);
  pendingModal.setAttribute("aria-hidden", String(pending.length === 0));
}

function renderProjectCard(project) {
  const isActive = project.id === state.currentProject?.id;
  return `
    <article class="project-item ${isActive ? "active" : ""}">
      <div class="card-head">
        <strong>${escapeHtml(project.name)}</strong>
        <span class="tag">${project.chunkCount} chunks</span>
      </div>
      <p class="muted">Персонажей: ${project.characterCount}. Сессий: ${project.sessionCount}.</p>
      <button data-project-id="${project.id}" type="button">Открыть</button>
      ${isActive ? renderActiveProjectCharacters() : ""}
    </article>
  `;
}

function renderSourceChunk(chunk, index) {
  const active = chunk.id === state.activeChunkId;
  if (!active) {
    return `
      <article class="chunk-card">
        <button class="chunk-toggle" type="button" data-activate-chunk="${chunk.id}">
          <div class="chunk-summary">
            <strong>${escapeHtml(chunk.sessionTitle || "Session")} · Chunk ${index + 1}</strong>
            <span class="tag">${escapeHtml(chunk.status)}</span>
          </div>
          <p class="excerpt">${escapeHtml(compactText(chunk.sourceText))}</p>
        </button>
      </article>
    `;
  }

  return `
    <article class="chunk-card active active-card" data-active-card="source">
      <div class="chunk-card-body">
        <div class="chunk-meta">
          <div>
            <p class="eyebrow">Активный чанк</p>
            <strong>${escapeHtml(chunk.sessionTitle || "Session")} · Chunk ${index + 1}</strong>
          </div>
          <div class="meta">
            <span class="tag">${escapeHtml(chunk.level)}</span>
            <span class="tag">${escapeHtml(chunk.status)}</span>
          </div>
        </div>
        ${chunk.error ? `<p class="error-text">${escapeHtml(chunk.error)}</p>` : ""}
        <pre class="source-text">${escapeHtml(chunk.sourceText)}</pre>
        <div class="actions">
          <button type="button" data-translate-chunk="${chunk.id}">Перевести</button>
          <button type="button" class="danger" data-delete-chunk="${chunk.id}">Удалить чанк</button>
        </div>
      </div>
    </article>
  `;
}

function renderTranslationChunk(chunk, index) {
  const active = chunk.id === state.activeChunkId;
  if (!active) {
    return `
      <article class="chunk-card">
        <button class="chunk-toggle" type="button" data-activate-chunk="${chunk.id}">
          <div class="chunk-summary">
            <strong>${escapeHtml(chunk.sessionTitle || "Session")} · Chunk ${index + 1}</strong>
            <span class="tag ${chunk.media ? "" : "warn"}">${chunk.media ? "audio" : "no audio"}</span>
          </div>
          <p class="excerpt">${escapeHtml(compactText(chunk.translatedText || "Перевод ещё не создан."))}</p>
        </button>
      </article>
    `;
  }

  return `
    <article class="chunk-card active active-card" data-active-card="translation">
      <div class="chunk-card-body">
        <div class="chunk-meta">
          <div>
            <p class="eyebrow">Немецкий перевод</p>
            <strong>${escapeHtml(chunk.sessionTitle || "Session")} · Chunk ${index + 1}</strong>
          </div>
          <span class="tag">${escapeHtml(chunk.status)}</span>
        </div>
        <textarea rows="7" data-translated-text="${chunk.id}" placeholder="Немецкий текст чанка">${escapeHtml(chunk.translatedText || "")}</textarea>
        ${chunk.markupDirty ? `<div class="notice">Подсветка персонажей устарела после ручной правки текста. Чтобы обновить разметку, переведите чанк заново.</div>` : ""}
        <div class="translation-rich-text">${renderHighlightedTranslation(chunk)}</div>
        <div class="actions">
          <button type="button" data-translate-chunk="${chunk.id}">Перевести заново</button>
          <button type="button" class="secondary" data-save-chunk="${chunk.id}">Сохранить правки</button>
        </div>
        <section class="center-roles">
          <div class="card-head">
            <strong>Роли в этом чанке</strong>
            <span class="tag">${getRolesInChunk(chunk).length}</span>
          </div>
          <div class="chunk-roles-list">
            ${getRolesInChunk(chunk).map((role) => `
              <span class="tag" style="background:${escapeHtmlAttribute(mixRoleBackground(role))}; color:${escapeHtmlAttribute(getSpeakerColor(role))}">
                ${escapeHtml(role)}
              </span>
            `).join("")}
          </div>
        </section>
      </div>
    </article>
  `;
}

function renderHighlightedTranslation(chunk) {
  if (!chunk.translatedText) {
    return `<span class="muted">Перевод ещё не создан.</span>`;
  }

  let output = escapeHtml(chunk.translatedText);
  if (chunk.markupDirty) {
    return output;
  }

  for (const segment of chunk.segments || []) {
    const text = String(segment.text ?? "").trim();
    if (!text) {
      continue;
    }

    const escaped = escapeHtml(text);
    const color = escapeHtmlAttribute(getSpeakerColor(segment.speaker));
    const speaker = escapeHtmlAttribute(segment.speaker || "Narrator");
    output = replaceFirst(
      output,
      escaped,
      `<span class="speaker-highlight" style="--speaker-color:${color}" title="${speaker}">${escaped}</span>`,
    );
  }

  return output;
}

function renderAudioBody(chunk) {
  const hasReadyAudio = chunk.status === "voiced" && Boolean(chunk.media?.mp3Url);
  if (!hasReadyAudio) {
    return `
      <p class="muted">Для этого чанка MP3 сейчас не готов.</p>
      ${chunk.media?.logUrl ? `<a class="download-link" href="${chunk.media.logUrl}" target="_blank" rel="noreferrer">Открыть лог генерации</a>` : ""}
    `;
  }

  return `
    <div class="audio-meta">
      <span class="tag">generated</span>
      <span class="muted">${escapeHtml(formatDate(chunk.audio?.generatedAt || chunk.updatedAt))}</span>
    </div>
    <audio class="audio-player" controls src="${chunk.media.mp3Url}"></audio>
    <a class="download-link" href="${chunk.media.mp3Url}" download>Скачать MP3</a>
    ${chunk.media.logUrl ? `<a class="download-link" href="${chunk.media.logUrl}" target="_blank" rel="noreferrer">Открыть лог генерации</a>` : ""}
  `;
}

function renderActiveProjectCharacters() {
  const activeProject = state.currentProject;
  if (!activeProject) {
    return "";
  }

  return `
    <details class="project-characters" open>
      <summary>Персонажи проекта</summary>
      <div class="project-character-list">
        ${activeProject.characters.map(renderRoleCard).join("")}
        <article class="project-character-item">
          <div class="stack compact">
            <input id="rail-character-name" type="text" placeholder="Новый персонаж">
            <div class="role-grid">
              <select id="rail-character-voice">
                ${state.config.voices.map((voice) => `<option value="${voice.id}">${escapeHtml(voice.label)} (${escapeHtml(voice.gender)})</option>`).join("")}
              </select>
              <input id="rail-character-color" type="color" value="#0f766e" aria-label="Цвет персонажа">
            </div>
            <button type="button" class="ghost" data-add-character-button="true">Добавить персонажа</button>
          </div>
        </article>
      </div>
    </details>
  `;
}

function renderRoleCard(character) {
  const voiceOptions = state.config.voices.map((voice) =>
    `<option value="${voice.id}" ${voice.id === character.voiceId ? "selected" : ""}>${escapeHtml(voice.label)} (${escapeHtml(voice.gender)})</option>`
  ).join("");

  return `
    <article class="project-character-item">
      <div class="card-head">
        <strong>${escapeHtml(character.name)}</strong>
        <span class="tag">${escapeHtml(character.voiceLabel || "No voice")}</span>
      </div>
      <div class="stack compact">
        <div class="role-grid">
          <select data-character-field="voiceId" data-character-id="${character.id}">${voiceOptions}</select>
          <input type="color" data-character-field="color" data-character-id="${character.id}" value="${escapeHtmlAttribute(character.color || "#0f766e")}" aria-label="Цвет персонажа">
        </div>
        <button type="button" class="ghost" data-save-character="${character.id}">Сохранить роль</button>
      </div>
    </article>
  `;
}

async function addCharacterFromRail() {
  ensureProject();
  const nameInput = document.querySelector("#rail-character-name");
  const voiceSelect = document.querySelector("#rail-character-voice");
  const colorInput = document.querySelector("#rail-character-color");
  const name = nameInput?.value.trim();
  if (!name) {
    throw new Error("Введите имя персонажа.");
  }

  state.currentProject = await api(`/api/projects/${state.currentProject.id}/characters`, {
    method: "POST",
    body: JSON.stringify({
      name,
      voiceId: voiceSelect?.value || "",
      color: colorInput?.value || "#0f766e",
    }),
  });
  state.pendingCharactersByChunk = state.currentProject.pendingCharactersByChunk ?? {};
  renderWorkspace();
  setStatus("Персонаж добавлен в проект.");
}

async function saveCharacter(characterId) {
  const voiceId = document.querySelector(`[data-character-field="voiceId"][data-character-id="${characterId}"]`).value;
  const color = document.querySelector(`[data-character-field="color"][data-character-id="${characterId}"]`).value;

  state.currentProject = await api(`/api/projects/${state.currentProject.id}/characters/${characterId}`, {
    method: "PATCH",
    body: JSON.stringify({ voiceId, color }),
  });
  state.pendingCharactersByChunk = state.currentProject.pendingCharactersByChunk ?? {};
  renderWorkspace();
  setStatus("Настройки роли сохранены.");
}

async function translateChunk(chunkId) {
  ensureProject();
  setStatus("Отправляю активный чанк в OpenRouter…");
  state.currentProject = await api(`/api/projects/${state.currentProject.id}/chunks/${chunkId}/translate`, {
    method: "POST",
  });
  state.pendingCharactersByChunk = state.currentProject.pendingCharactersByChunk ?? {};
  state.activeChunkId = chunkId;
  renderWorkspace();
  centerActiveCards();
  setStatus("Перевод получен.");
}

async function saveChunk(chunkId) {
  ensureProject();
  const translatedText = document.querySelector(`[data-translated-text="${chunkId}"]`).value;
  state.currentProject = await api(`/api/projects/${state.currentProject.id}/chunks/${chunkId}`, {
    method: "PATCH",
    body: JSON.stringify({ translatedText, status: "reviewed" }),
  });
  state.pendingCharactersByChunk = state.currentProject.pendingCharactersByChunk ?? {};
  state.activeChunkId = chunkId;
  renderWorkspace();
  centerActiveCards();
  setStatus("Правки активного чанка сохранены.");
}

async function generateAudio(chunkId) {
  ensureProject();
  setStatus("Генерирую MP3 для активного чанка…");
  const speechRateInput = document.querySelector("#speech-rate-input");
  const speechRate = speechRateInput ? Number.parseFloat(speechRateInput.value) : 1.0;
  state.currentProject = await api(`/api/projects/${state.currentProject.id}/chunks/${chunkId}/audio`, {
    method: "POST",
    body: JSON.stringify({ speechRate }),
  });
  state.pendingCharactersByChunk = state.currentProject.pendingCharactersByChunk ?? {};
  state.activeChunkId = chunkId;
  renderWorkspace();
  centerActiveCards();
  setStatus("MP3 готов и доступен для скачивания.");
}

async function deleteChunk(chunkId) {
  ensureProject();
  const orderedChunks = getOrderedChunks();
  const currentIndex = orderedChunks.findIndex((chunk) => chunk.id === chunkId);
  state.currentProject = await api(`/api/projects/${state.currentProject.id}/chunks/${chunkId}`, {
    method: "DELETE",
  });
  state.pendingCharactersByChunk = state.currentProject.pendingCharactersByChunk ?? {};

  const nextOrdered = state.currentProject.orderedChunks ?? [];
  const fallbackChunk = nextOrdered[currentIndex] ?? nextOrdered[currentIndex - 1] ?? nextOrdered[0] ?? null;
  state.activeChunkId = fallbackChunk?.id ?? null;
  renderWorkspace();
  centerActiveCards();
  setStatus("Чанк удалён.");
}

function setIngestOpen(nextValue) {
  const open = Boolean(nextValue) && Boolean(state.currentProject);
  ingestModal.classList.toggle("hidden", !open);
  ingestModal.setAttribute("aria-hidden", String(!open));
  if (!open) {
    state.previewChunks = [];
    renderPreview();
  }
}

function closePendingModal() {
  pendingModal.classList.add("hidden");
  pendingModal.setAttribute("aria-hidden", "true");
}

function fillLevels() {
  levelSelect.innerHTML = state.config.levels.map((level) => `<option value="${level}">${level}</option>`).join("");
}

function getOrderedChunks() {
  return state.currentProject?.orderedChunks ?? [];
}

function getActiveChunk() {
  return getOrderedChunks().find((chunk) => chunk.id === state.activeChunkId) ?? null;
}

function getActiveChunkIndex() {
  return getOrderedChunks().findIndex((chunk) => chunk.id === state.activeChunkId);
}

function getSpeakerColor(speaker) {
  const character = state.currentProject?.characters.find((entry) => entry.name === speaker);
  return character?.color || (speaker === "Narrator" ? "#8b7355" : "#cbd5e1");
}

function getRolesInChunk(chunk) {
  const roles = [];
  for (const segment of chunk.segments || []) {
    if (!segment.speaker || roles.includes(segment.speaker)) {
      continue;
    }
    roles.push(segment.speaker);
  }
  return roles;
}

function mixRoleBackground(role) {
  const color = getSpeakerColor(role);
  return `${color}22`;
}

function centerActiveCards() {
  requestAnimationFrame(() => {
    document.querySelectorAll(".active-card").forEach((element) => {
      element.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
    });
  });
}

function ensureProject() {
  if (!state.currentProject) {
    throw new Error("Сначала создайте или откройте проект.");
  }
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });

  const contentType = response.headers.get("content-type") || "";
  const body = contentType.includes("application/json") ? await response.json() : await response.text();
  if (!response.ok) {
    throw new Error(body.error || body || `HTTP ${response.status}`);
  }

  return body;
}

function setStatus(message, isError = false) {
  statusBanner.textContent = message;
  statusBanner.className = isError ? "status-banner error" : "status-banner";
}

function showError(error) {
  console.error(error);
  setStatus(error.message, true);
}

function compactText(value, limit = 120) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length <= limit ? text : `${text.slice(0, limit).trim()}…`;
}

function formatDate(value) {
  if (!value) {
    return "unknown";
  }

  try {
    return new Date(value).toLocaleString("ru-RU");
  } catch {
    return value;
  }
}

function replaceFirst(haystack, needle, replacement) {
  const index = haystack.indexOf(needle);
  if (index === -1) {
    return haystack;
  }

  return `${haystack.slice(0, index)}${replacement}${haystack.slice(index + needle.length)}`;
}

function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeHtmlAttribute(value) {
  return escapeHtml(value).replaceAll('"', "&quot;");
}

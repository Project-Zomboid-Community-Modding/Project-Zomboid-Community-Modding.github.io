let LANGUAGES = {};
let currentSource = null;
let currentSourceData = {};

document.addEventListener("DOMContentLoaded", async () => {
  initTabs();
  initSourceActions();
  initEditorActions();
  await loadLanguages();

  const wasGithubOAuthCallback = await checkGithubOAuthCallback();
  if (!wasGithubOAuthCallback) {
    await restoreAndVerifyGithubAuth();
    await loadRepoFromUrlParam();
  } else {
    updateAuthUI();
  }
});

async function loadRepoFromUrlParam() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("url") || params.get("repo");
  if (!raw) return;

  const parsed = parseRepoInput(raw);
  if (!parsed) {
    setSourceStatus(`Could not parse a repo from the URL parameter: "${raw}"`, "error");
    return;
  }

  document.querySelector('.source-tab[data-tab="repo"]').click();
  document.getElementById("repoInput").value = `${parsed.owner}/${parsed.repo}`;
  await handleLoadRepo(parsed.owner, parsed.repo, params.get("branch"));
}

async function loadLanguages() {
  try {
    const resp = await fetch(CONFIG.languagesJsonPath);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    LANGUAGES = await resp.json();
  } catch (err) {
    const isNetworkError = err instanceof TypeError;
    setSourceStatus(
      isNetworkError
        ? `Could not load languages.json - "Failed to fetch" usually means this page was opened ` +
          `directly from disk (a file:// URL). Serve it with a local web server instead, e.g. run ` +
          `"python3 -m http.server" and open http://localhost:8000/tools/mod-translator/.`
        : `Could not load languages.json: ${err.message}`,
      "error"
    );
  }
}

function initTabs() {
  document.querySelectorAll(".source-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".source-tab").forEach(t => t.classList.remove("active"));
      document.querySelectorAll(".source-panel").forEach(p => p.classList.remove("active"));
      tab.classList.add("active");
      document.querySelector(`.source-panel[data-panel="${tab.dataset.tab}"]`).classList.add("active");
    });
  });
}

function setSourceStatus(message, kind) {
  const el = document.getElementById("sourceStatus");
  el.textContent = message;
  el.className = "source-status" + (kind ? ` status-${kind}` : "");
}

function initSourceActions() {
  document.getElementById("loadRepoBtn").addEventListener("click", async () => {
    const parsed = parseRepoInput(document.getElementById("repoInput").value);
    if (!parsed) { setSourceStatus("Enter a repo as owner/name or a full GitHub URL.", "error"); return; }
    const branch = document.getElementById("branchInput").value.trim() || null;
    await handleLoadRepo(parsed.owner, parsed.repo, branch);
  });

  document.getElementById("pickLocalBtn").addEventListener("click", () => {
    document.getElementById("localFolderInput").click();
  });

  document.getElementById("localFolderInput").addEventListener("change", async (e) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    document.getElementById("localFolderName").textContent = `${files.length} file(s) selected`;
    setSourceStatus("Scanning folder…", "loading");
    try {
      currentSource = await loadLocalSource(files);
      onSourceLoaded();
    } catch (err) {
      setSourceStatus(err.message, "error");
    }
  });
}

async function handleLoadRepo(owner, repo, branch) {
  setSourceStatus(`Fetching ${owner}/${repo}…`, "loading");
  try {
    currentSource = await loadGithubSource(owner, repo, branch, getGithubToken());
    onSourceLoaded();
  } catch (err) {
    const isNetworkError = err instanceof TypeError;
    setSourceStatus(
      isNetworkError
        ? `Could not reach the GitHub API ("Failed to fetch"). Check your connection, or that this ` +
          `page is being served over http(s):// rather than opened as a file.`
        : err.message,
      "error"
    );
  }
}

function onSourceLoaded() {
  const modPickerRow = document.getElementById("modPickerRow");
  const modSelect = document.getElementById("modSelect");

  if (currentSource.mods && currentSource.mods.length > 1) {
    modPickerRow.classList.remove("hidden");
    modSelect.innerHTML = currentSource.mods
      .map((m, i) => `<option value="${i}">${escapeHtml(m.label)} (${Object.keys(m.languages).length} language(s))</option>`)
      .join("");
    modSelect.value = currentSource.selectedModIndex;
  } else {
    modPickerRow.classList.add("hidden");
  }

  const availableLangs = Object.keys(currentSource.languages).sort();
  if (availableLangs.length === 0) {
    setSourceStatus("Found a Translate folder, but no recognizable language subfolders.", "error");
    return;
  }

  const modNote = currentSource.mods && currentSource.mods.length > 1
    ? ` - "${currentSource.mods[currentSource.selectedModIndex].label}"`
    : "";
  setSourceStatus(`Loaded ${currentSource.label}${modNote} - found ${availableLangs.length} language folder(s).`, "ok");
  document.getElementById("editorMeta").innerHTML = `<span class="meta-name">${escapeHtml(currentSource.label)}</span>`;

  populateLangSelects(availableLangs);
  document.getElementById("view-editor").classList.remove("hidden");
  document.getElementById("fieldsSection").classList.add("hidden");
  updatePrButtonVisibility();
  document.getElementById("view-editor").scrollIntoView({ behavior: "smooth", block: "start" });
}

function langOptionLabel(code) {
  const name = LANGUAGES[code];
  return name ? `${code} (${name})` : code;
}

function populateLangSelects(availableLangs) {
  const sourceSelect = document.getElementById("sourceLangSelect");
  const targetSelect = document.getElementById("targetLangSelect");

  sourceSelect.innerHTML = availableLangs.map(l => `<option value="${l}">${escapeHtml(langOptionLabel(l))}</option>`).join("");
  sourceSelect.value = availableLangs.includes(CONFIG.defaultSourceLang) ? CONFIG.defaultSourceLang : availableLangs[0];

  const renderTargets = () => {
    const source = sourceSelect.value;
    const allCodes = Object.keys(LANGUAGES).filter(l => l !== source).sort();
    targetSelect.innerHTML = allCodes.map(l => {
      const has = availableLangs.includes(l);
      const label = langOptionLabel(l) + (has ? " - has existing translation" : "");
      return `<option value="${l}">${escapeHtml(label)}</option>`;
    }).join("");
  };
  sourceSelect.addEventListener("change", renderTargets);
  renderTargets();
}

function initEditorActions() {
  document.getElementById("loadFieldsBtn").addEventListener("click", handleLoadFields);
  document.getElementById("downloadZipBtn").addEventListener("click", handleDownload);
  document.getElementById("createPrBtn").addEventListener("click", handleCreatePR);

  document.getElementById("modSelect").addEventListener("change", (e) => {
    currentSource.selectedModIndex = Number(e.target.value);
    onSourceLoaded();
  });

  document.getElementById("uploadFolderBtn").addEventListener("click", () => {
    document.getElementById("uploadFolderInput").click();
  });
  document.getElementById("uploadFolderInput").addEventListener("change", async (e) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    await applyUploadedTranslationFolder(files);
    e.target.value = ""; // allow re-selecting the same folder later
  });

  document.getElementById("clearDraftBtn").addEventListener("click", clearCurrentDraft);
  document.getElementById("useAllUploadedBtn").addEventListener("click", useAllUploadedConflicts);
  document.getElementById("discardAllBtn").addEventListener("click", discardAllConflicts);
}

async function handleLoadFields() {
  if (!currentSource) return;
  flushDraftSave();
  const sourceLang = document.getElementById("sourceLangSelect").value;
  const targetLang = document.getElementById("targetLangSelect").value;

  setSourceStatus(`Loading ${sourceLang} → ${targetLang} fields…`, "loading");
  try {
    currentSourceData = await currentSource.readLanguageFiles(sourceLang);
    const targetData = currentSource.languages[targetLang]
      ? await currentSource.readLanguageFiles(targetLang)
      : {};

    renderFields(currentSourceData, targetData, sourceLang, targetLang);
    document.getElementById("fieldsSection").classList.remove("hidden");
    document.getElementById("fieldsSection").scrollIntoView({ behavior: "smooth", block: "start" });
    setSourceStatus(`Loaded ${Object.keys(currentSourceData).length} file(s) for ${sourceLang} → ${targetLang}.`, "ok");
  } catch (err) {
    setSourceStatus(`Could not load fields: ${err.message}`, "error");
  }
}

async function handleDownload() {
  const targetLang = document.getElementById("targetLangSelect").value;
  await downloadTranslationZip(currentSource.label, targetLang);
}

/** Called by githubAuth.js right before redirecting to GitHub, so the
 *  in-progress repo/language selection survives the round-trip. */
function buildRedirectState() {
  if (!currentSource || currentSource.type !== "repo") return null;
  return {
    owner: currentSource.owner,
    repo: currentSource.repo,
    branch: currentSource.branch,
    selectedModIndex: currentSource.selectedModIndex,
    sourceLang: document.getElementById("sourceLangSelect").value,
    targetLang: document.getElementById("targetLangSelect").value,
    fieldsLoaded: !document.getElementById("fieldsSection").classList.contains("hidden"),
  };
}

/** Called by githubAuth.js after returning from a GitHub sign-in. */
async function restoreAppStateAfterOAuth(state) {
  document.getElementById("repoInput").value = `${state.owner}/${state.repo}`;
  await handleLoadRepo(state.owner, state.repo, state.branch);
  if (!currentSource) return;
  if (typeof state.selectedModIndex === "number" && currentSource.mods && state.selectedModIndex < currentSource.mods.length) {
    currentSource.selectedModIndex = state.selectedModIndex;
    onSourceLoaded();
  }
  if (state.sourceLang) {
    const sourceSelect = document.getElementById("sourceLangSelect");
    sourceSelect.value = state.sourceLang;
    sourceSelect.dispatchEvent(new Event("change"));
  }
  if (state.targetLang) document.getElementById("targetLangSelect").value = state.targetLang;
  if (state.fieldsLoaded) await handleLoadFields();
}

function updatePrButtonVisibility() {
  const btn = document.getElementById("createPrBtn");
  const canOfferPr = currentSource && currentSource.type === "repo" && isGithubSignedIn();
  btn.classList.toggle("hidden", !canOfferPr);
}

/** Called by githubAuth.js whenever sign-in state changes. */
function onGithubAuthChanged() {
  updatePrButtonVisibility();
}

async function handleCreatePR() {
  const btn = document.getElementById("createPrBtn");
  const resultEl = document.getElementById("prResult");
  btn.disabled = true;
  resultEl.innerHTML = "";

  try {
    const sourceLang = document.getElementById("sourceLangSelect").value;
    const targetLang = document.getElementById("targetLangSelect").value;
    const exportData = getExportData();
    const files = Object.entries(exportData).map(([path, data]) => ({
      path: currentSource.translateRoot ? `${currentSource.translateRoot}/${targetLang}/${path}` : path,
      content: JSON.stringify(data, null, 4),
    }));

    const result = await submitTranslationPR({
      owner: currentSource.owner,
      repo: currentSource.repo,
      sourceLang,
      targetLang,
      files,
      token: getGithubToken(),
    });

    const viaNote = result.via_fork ? " (via a fork, since this token doesn't have push access to the repo)" : "";
    const verb = result.updated ? "Updated existing pull request" : "Pull request opened";
    resultEl.innerHTML = `<span class="pr-success">${verb}${viaNote}:</span> <a href="${result.pr_url}" target="_blank" rel="noopener">${escapeHtml(result.pr_url)}</a>`;
  } catch (err) {
    resultEl.innerHTML = `<span class="pr-error">${escapeHtml(err.message)}</span>`;
  } finally {
    btn.disabled = false;
  }
}

const B = self.BookmarkAI;
const $ = (s) => document.querySelector(s);
let settings, currentProvider = "openrouter", keyStash = { openrouter: "", openai: "" }, fetchedModels = { openrouter: [], openai: [] };

function setStatus(msg, err) { const s = $("#status"); s.textContent = msg; s.className = err ? "err" : "ok"; }

function buildModelOptions(sel, provider, current, override) {
  const list = override || (fetchedModels[provider] && fetchedModels[provider].length
    ? fetchedModels[provider]
    : (provider === "openai" ? B.OPENAI_MODELS : B.MODELS));
  const def = provider === "openai" ? B.DEFAULT_OPENAI_MODEL : B.DEFAULT_MODEL;
  sel.textContent = "";
  [...new Set([current, ...list].filter(Boolean))].forEach(m => {
    const o = document.createElement("option");
    o.value = m;
    o.textContent = m === def ? m + " — Default" : m;
    if (m === current) o.selected = true;
    sel.appendChild(o);
  });
  if (!sel.value) sel.value = def;
}
function applyProviderUI(provider, keyValue) {
  $("#provider").value = provider;
  $("#key").value = keyValue || "";
  $("#keyLabel").textContent = provider === "openai" ? "OpenAI API key" : "OpenRouter API key";
  $("#key").placeholder = provider === "openai" ? "sk-…" : "sk-or-v1-…";
  $("#keyHint").innerHTML = provider === "openai"
    ? 'Get one at <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">platform.openai.com/api-keys</a>. Leave blank to use offline rules only.'
    : 'Get one free at <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>. Leave blank to use offline rules only.';
}
$("#provider").onchange = () => {
  keyStash[currentProvider] = $("#key").value;
  currentProvider = $("#provider").value;
  applyProviderUI(currentProvider, keyStash[currentProvider]);
  buildModelOptions($("#model"), currentProvider,
    currentProvider === "openai" ? (settings.openaiModel || B.DEFAULT_OPENAI_MODEL) : (settings.model || B.DEFAULT_MODEL));
};

function renderThemeSwatches() {
  const box = $("#themes");
  if (!box) return;
  box.textContent = "";
  const current = B.themeOf(settings);
  Object.entries(B.THEMES).forEach(([id, t]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "theme-swatch" + (id === current ? " active" : "");
    b.setAttribute("aria-pressed", id === current ? "true" : "false");
    const dot = document.createElement("span");
    dot.className = "theme-dot";
    dot.style.background = t.accent;
    const label = document.createElement("span");
    label.textContent = t.label;
    b.append(dot, label);
    b.onclick = async () => {
      settings.theme = id;
      B.applyTheme(settings);
      renderThemeSwatches();
      try { await B.saveSettings(settings); }
      catch (e) { B.toast("Couldn't save theme.", "err"); }
    };
    box.appendChild(b);
  });
}

async function init() {
  ({ settings } = await B.getSettings());
  B.applyTheme(settings);
  renderThemeSwatches();
  keyStash = { openrouter: settings.apiKey || "", openai: settings.openaiApiKey || "" };
  fetchedModels = { openrouter: settings.orModels || [], openai: settings.openaiModels || [] };
  currentProvider = settings.provider === "openai" ? "openai" : "openrouter";
  applyProviderUI(currentProvider, B.apiKeyOf(settings));
  $("#shareAi").checked = settings.allowProviderSharing === true;
  $("#excludedDomains").value = (settings.excludedDomains || []).join("\n");
  $("#auto").checked = settings.autoClassify !== false;
  $("#widget").checked = settings.showWidget !== false;
  $("#sound").checked = settings.soundFx !== false;
  $("#cats").value = settings.customCategories || "";
  buildModelOptions($("#model"), currentProvider, B.effectiveModel(settings));
}
function read() {
  const provider = $("#provider").value;
  const keyVal = $("#key").value.trim();
  const modelVal = $("#model").value;
  return {
    provider,
    apiKey: provider === "openrouter" ? keyVal : (settings.apiKey || ""),
    openaiApiKey: provider === "openai" ? keyVal : (settings.openaiApiKey || ""),
    model: provider === "openrouter" ? (modelVal || B.DEFAULT_MODEL) : (settings.model || B.DEFAULT_MODEL),
    openaiModel: provider === "openai" ? (modelVal || B.DEFAULT_OPENAI_MODEL) : (settings.openaiModel || B.DEFAULT_OPENAI_MODEL),
    orModels: fetchedModels.openrouter.length ? fetchedModels.openrouter : (settings.orModels || []),
    openaiModels: fetchedModels.openai.length ? fetchedModels.openai : (settings.openaiModels || []),
    allowProviderSharing: $("#shareAi").checked,
    excludedDomains: $("#excludedDomains").value.split(/[\n,]/).map(x => x.trim()).filter(Boolean),
    autoClassify: $("#auto").checked,
    showWidget: $("#widget").checked,
    soundFx: $("#sound").checked,
    customCategories: $("#cats").value
  };
}
$("#fetchModels").onclick = async () => {
  const provider = $("#provider").value;
  const keyVal = $("#key").value.trim();
  const pseudo = { provider, apiKey: provider === "openrouter" ? keyVal : "", openaiApiKey: provider === "openai" ? keyVal : "" };
  const btn = $("#fetchModels");
  btn.disabled = true;
  const old = btn.textContent;
  btn.textContent = "Fetching…";
  try {
    const models = await B.fetchModels(pseudo);
    fetchedModels[provider] = models;
    buildModelOptions($("#model"), provider, $("#model").value, models);
    const name = provider === "openai" ? "OpenAI" : "OpenRouter";
    setStatus("Fetched " + models.length + " models from " + name + ".");
    B.toast("Fetched " + models.length + " models from " + name + ".");
  } catch (e) {
    setStatus("Failed: " + e.message, true);
    B.toast("Couldn't fetch models: " + e.message, "err");
  }
  btn.disabled = false;
  btn.textContent = old;
};
$("#toggleKey").onclick = () => {
  const k = $("#key");
  k.type = k.type === "password" ? "text" : "password";
  $("#toggleKey").textContent = k.type === "password" ? "Show key" : "Hide key";
};
$("#saveBtn").onclick = async () => {
  settings = { ...settings, ...read() };   // preserve pinnedCategories etc.
  await B.saveSettings(settings);
  setStatus("Saved.");
  B.toast(B.apiKeyOf(settings) ? "Settings saved. API key saved on this device." : "Settings saved (rules mode, no key).");
};
$("#testBtn").onclick = async () => {
  settings = { ...settings, ...read() };
  setStatus("Testing…");
  try {
    const r = await B.aiClassify(settings, { title: "Figma — UI design tool", url: "https://www.figma.com/" });
    setStatus("Works — test page filed under “" + r.category + "”.");
    B.toast("API key works — test page filed under “" + r.category + "”.");
  } catch (e) { setStatus("Failed: " + e.message, true); B.toast("API key test failed: " + e.message, "err"); }
};
init();

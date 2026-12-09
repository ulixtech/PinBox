"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadLibrary(fetchImpl) {
  const local = { get: async () => ({}), set: async () => {} };
  const context = {
    URL, Date, Map, Set, Promise, AbortController, console,
    setTimeout, clearTimeout,
    fetch: fetchImpl,
    chrome: { storage: { local, onChanged: { addListener() {} } } }
  };
  context.self = context;
  const source = fs.readFileSync(path.join(__dirname, "..", "lib", "lib.js"), "utf8");
  vm.runInNewContext(source, context, { filename: "lib/lib.js" });
  return context.BookmarkAI;
}

const validAiResponse = {
  ok: true,
  json: async () => ({ choices: [{ message: { content: JSON.stringify({ category: "Development", tags: ["code"], summary: "A code hosting service." }) } }] })
};

test("domain exclusions match exact hosts and subdomains, not lookalikes", () => {
  const B = loadLibrary(async () => { throw new Error("unexpected network"); });
  assert.equal(B.isExcludedDomain("https://private.example/path", ["private.example"]), true);
  assert.equal(B.isExcludedDomain("https://sub.private.example/path", ["*.private.example"]), true);
  assert.equal(B.isExcludedDomain("https://notprivate.example/path", ["private.example"]), false);
  assert.equal(B.isExcludedDomain("https://elsewhere.example/", ["private.example"]), false);
});

test("provider sharing defaults off", async () => {
  const B = loadLibrary(async () => { throw new Error("provider must not be called"); });
  const { settings } = await B.getSettings();
  assert.equal(settings.allowProviderSharing, false);
  assert.equal(settings.excludedDomains.length, 0);
});

test("ordinary classification does not probe bookmark destinations", async () => {
  let calls = 0;
  const B = loadLibrary(async () => { calls++; throw new Error("classification must not probe URLs"); });
  const result = await B.classifyEntry(
    { title: "Private bookmark", url: "https://intranet.example/", livePage: false },
    { provider: "openrouter", apiKey: "", allowProviderSharing: false }, true
  );
  assert.equal(result.source, "rules");
  assert.equal(calls, 0);
});

test("AI opt-out uses local rules without a provider request", async () => {
  let calls = 0;
  const B = loadLibrary(async () => { calls++; throw new Error("unexpected provider request"); });
  const result = await B.classifyEntry(
    { title: "GitHub", url: "https://github.com/", livePage: true },
    { provider: "openrouter", apiKey: "test-only", allowProviderSharing: false }, true
  );
  assert.equal(result.source, "rules");
  assert.equal(calls, 0);
});

test("excluded domains use local rules even when sharing is enabled", async () => {
  let calls = 0;
  const B = loadLibrary(async () => { calls++; throw new Error("excluded domain must not be sent"); });
  const result = await B.classifyEntry(
    { title: "Private code", url: "https://git.private.example/project", livePage: true },
    { provider: "openrouter", apiKey: "test-only", allowProviderSharing: true, excludedDomains: ["private.example"] }, true
  );
  assert.equal(result.source, "rules");
  assert.equal(calls, 0);
});

test("only explicit 404/410 responses count as dead", async () => {
  const B = loadLibrary(async () => ({ status: 404, body: null }));
  const result = await B.probeUrl("https://gone.example/");
  assert.equal(result.alive, false);
  assert.equal(result.status, 404);
  assert.equal(result.uncertain, undefined);
});

test("network errors are uncertain, not confirmed dead", async () => {
  const B = loadLibrary(async () => { throw new Error("offline"); });
  const result = await B.probeUrl("https://maybe-up.example/");
  assert.equal(result.alive, false);
  assert.equal(result.uncertain, true);
  assert.equal(result.status, 0);
});

test("explicit opt-in and non-excluded domain permit classification", async () => {
  let calls = 0;
  const B = loadLibrary(async () => { calls++; return validAiResponse; });
  const result = await B.classifyEntry(
    { title: "GitHub", url: "https://github.com/", livePage: true },
    { provider: "openrouter", apiKey: "test-only", allowProviderSharing: true, excludedDomains: [] }, true
  );
  assert.equal(calls, 1);
  assert.equal(result.source, "ai");
  assert.equal(result.category, "Development");
});

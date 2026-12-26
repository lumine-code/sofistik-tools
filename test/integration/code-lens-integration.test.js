const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { SofistikContextResolver } = require("@lumine-code/sofistik-context");

const PACKAGE_ROOT = path.resolve(__dirname, "../..");
const SOURCE = [
  "$ Programs",
  "+PROG ASE",
  "HEAD 'First'",
  "GRP NO 1 VAL FULL",
  "END",
  "",
  "+PROG AQUA",
  "HEAD 'Second'",
  "MAT NO 1 TYPE C",
  "END",
  "",
].join("\n");

async function waitFor(check, description) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${description}`);
}

describe("SOFiSTiK Run links in the code-lens frontend", () => {
  const fixtureRoot = fs.realpathSync.native(os.tmpdir());
  const prefix = "sofistik-run-links-";
  let tools, frontend, editor, directory, filePath, processSpy, runSpy, editors, otherPane;

  const companionPath = (name) =>
    lumine.packages.resolvePackagePath(name) || path.resolve(PACKAGE_ROOT, "..", name);
  const state = () => frontend.manager.states.get(editor);
  const rows = () => [...(state()?.rows.keys() || [])].sort((left, right) => left - right);
  const link = (row) => state()?.rows.get(row)?.item.querySelector("a");
  const click = (anchor) =>
    anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

  function stubNativeLaunch(t) {
    t.mock.method(tools, "getApplicationPath", (name) =>
      path.join(directory, "installation", name),
    );
    const processStub = { kill() {} };
    processSpy = t.mock.method(tools, "createCalculationProcess", () => processStub);
    runSpy = t.mock.method(tools, "runProgramAt");
  }

  beforeEach(async (t) => {
    directory = fs.mkdtempSync(path.join(fixtureRoot, prefix));
    editors = [];
    otherPane = null;
    for (const name of ["sofistik-tools", "code-lens"])
      if (lumine.packages.isPackageLoaded(name)) await lumine.packages.unloadPackage(name);

    const workspace = lumine.views.getView(lumine.workspace);
    workspace.style.width = "1000px";
    workspace.style.height = "500px";
    globalThis.attachToDOM(workspace);
    await lumine.packages.activatePackage(companionPath("language-sofistik"));
    frontend = (await lumine.packages.activatePackage(companionPath("code-lens"))).mainModule;
    lumine.config.set("code-lens.enabled", true);
    tools = await (await lumine.packages.activatePackage(PACKAGE_ROOT)).mainModule.ensureRuntime();
    lumine.config.unset("sofistik-tools.inlineActions");
    lumine.config.unset("sofistik-tools.inlineActions", { scopeSelector: ".source.sofistik" });
    stubNativeLaunch(t);

    filePath = path.join(directory, "model.dat");
    fs.writeFileSync(filePath, SOURCE);
    editor = await lumine.workspace.open(filePath);
    editors.push(editor);
    editor.setGrammar(lumine.grammars.grammarForScopeName("source.sofistik"));
    const languageMode = editor.getBuffer().getLanguageMode();
    await languageMode.ready;
    await languageMode.atTransactionEnd();
    await waitFor(() => rows().join(",") === "1,6", "Run links for both programs");
  });

  afterEach(
    async () => {
      for (const open of editors) if (!open.isDestroyed()) open.destroy();
      if (otherPane && !otherPane.isDestroyed()) otherPane.destroy();
      for (const name of ["sofistik-tools", "code-lens"])
        if (lumine.packages.isPackageLoaded(name)) await lumine.packages.unloadPackage(name);
      lumine.config.unset("code-lens.enabled");
      lumine.config.unset("sofistik-tools.inlineActions");
      lumine.config.unset("sofistik-tools.inlineActions", { scopeSelector: ".source.sofistik" });
      const owned = fs.realpathSync.native(directory);
      if (path.dirname(owned) !== fixtureRoot || !path.basename(owned).startsWith(prefix))
        throw new Error("Unexpected fixture directory");
      await fs.promises.rm(owned, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 50,
      });
    },
    { timeout: 20000 },
  );

  it(
    "registers the real provider and renders an actionable Run link above each +PROG",
    { timeout: 20000 },
    () => {
      const provider = tools.owner.provideCodeLens();
      assert.ok(frontend.manager.registry.providers.includes(provider));
      assert.deepEqual(rows(), [1, 6]);
      for (const row of rows()) {
        const entry = state().rows.get(row);
        assert.equal(entry.marker.getStartBufferPosition().row, row);
        assert.equal(entry.decoration.getProperties().type, "block");
        assert.equal(entry.decoration.getProperties().position, "before");
        assert.equal(link(row).textContent, "Run");
        assert.equal(link(row).classList.contains("code-lens-inert"), false);
        assert.equal(editor.getElement().contains(link(row)), true);
      }
      assert.equal(processSpy.mock.callCount(), 0);
    },
  );

  it(
    "removes and restores Run links when the package setting changes without editing the source",
    { timeout: 20000 },
    async () => {
      const staleLink = link(1);
      lumine.config.set("sofistik-tools.inlineActions", false);
      click(staleLink);
      await waitFor(() => rows().length === 0, "disabled Run links to disappear");
      assert.equal(editor.getElement().querySelectorAll(".code-lens").length, 0);
      assert.equal(runSpy.mock.callCount(), 0);
      assert.equal(processSpy.mock.callCount(), 0);

      lumine.config.set("sofistik-tools.inlineActions", true);
      await waitFor(() => rows().join(",") === "1,6", "Run links to return after enabling");
      assert.equal(editor.getText(), SOURCE);
      assert.equal(processSpy.mock.callCount(), 0);
    },
  );

  it(
    "refreshes Run links for scoped-only settings and gives them precedence over the global value",
    { timeout: 20000 },
    async () => {
      lumine.config.set("sofistik-tools.inlineActions", false);
      await waitFor(() => rows().length === 0, "globally disabled Run links");
      lumine.config.set("sofistik-tools.inlineActions", true, {
        scopeSelector: ".source.sofistik",
      });
      await waitFor(() => rows().join(",") === "1,6", "scoped enabled Run links");
      assert.equal(lumine.config.get("sofistik-tools.inlineActions"), false);

      lumine.config.set("sofistik-tools.inlineActions", false, {
        scopeSelector: ".source.sofistik",
      });
      await waitFor(() => rows().length === 0, "scoped disabled Run links");
      lumine.config.set("sofistik-tools.inlineActions", true);
      await waitFor(() => rows().length === 0, "Run links still disabled by the scoped setting");
      lumine.config.unset("sofistik-tools.inlineActions", { scopeSelector: ".source.sofistik" });
      await waitFor(
        () => rows().join(",") === "1,6",
        "Run links inheriting the global value again",
      );
      assert.equal(editor.getText(), SOURCE);
      assert.equal(processSpy.mock.callCount(), 0);
    },
  );

  it(
    "refreshes program rows after edits without starting calculations or running a stale link",
    { timeout: 20000 },
    async () => {
      const staleLink = link(1);
      editor.getBuffer().insert([0, 0], "$ Inserted\n");
      click(staleLink);
      await waitFor(() => runSpy.mock.callCount() === 1, "the guarded stale Run action");
      await runSpy.mock.calls.at(-1).result;
      await waitFor(() => rows().join(",") === "2,7", "refreshed program rows");
      assert.equal(processSpy.mock.callCount(), 0);
      assert.equal(link(2).textContent, "Run");

      click(link(2));
      await waitFor(() => runSpy.mock.callCount() === 2, "the refreshed Run action");
      await runSpy.mock.calls.at(-1).result;
      assert.equal(processSpy.mock.callCount(), 1);
      assert.equal(fs.readFileSync(filePath, "utf8"), editor.getText());
      if (processSpy.mock.callCount())
        assert.deepEqual(processSpy.mock.calls.at(-1).arguments[0].args, [
          filePath,
          "-run:3",
          "-e",
        ]);
    },
  );

  it(
    "runs the clicked program in its captured editor while another pane and program have focus",
    { timeout: 20000 },
    async () => {
      editor.setCursorBufferPosition([7, 4]);
      const cursor = editor.getCursorBufferPosition().toArray();
      const sourcePane = lumine.workspace.paneForItem(editor);
      otherPane = sourcePane.splitRight();
      otherPane.activate();
      const otherPath = path.join(directory, "other.dat");
      fs.writeFileSync(otherPath, "+PROG ASE\nEND\n");
      const other = await lumine.workspace.open(otherPath);
      editors.push(other);
      assert.equal(lumine.workspace.getActiveTextEditor(), other);
      assert.equal(editor.getElement().contains(link(1)), true);
      click(link(1));

      await waitFor(() => runSpy.mock.callCount() === 1, "Run from the clicked link");
      await runSpy.mock.calls.at(-1).result;
      assert.equal(processSpy.mock.callCount(), 1);
      if (!processSpy.mock.callCount()) return;
      const launch = processSpy.mock.calls.at(-1).arguments[0];
      assert.equal(launch.command, path.join(directory, "installation", "wps.exe"));
      assert.deepEqual(launch.args, [filePath, "-run:2", "-e"]);
      assert.equal(launch.options.cwd, directory);
      assert.deepEqual(editor.getCursorBufferPosition().toArray(), cursor);
      assert.equal(lumine.workspace.getActiveTextEditor(), other);
    },
  );

  it(
    "removes links when the provider unloads and reacquires a fresh package generation",
    { timeout: 20000 },
    async (t) => {
      const previousMain = tools;
      const previousProvider = tools.owner.provideCodeLens();
      await lumine.packages.unloadPackage("sofistik-tools");
      await waitFor(() => rows().length === 0, "provider links to be removed");
      assert.ok(!frontend.manager.registry.providers.includes(previousProvider));
      assert.equal(editor.getElement().querySelectorAll(".code-lens").length, 0);

      tools = await (
        await lumine.packages.activatePackage(PACKAGE_ROOT)
      ).mainModule.ensureRuntime();
      stubNativeLaunch(t);
      assert.notEqual(tools, previousMain);
      assert.notEqual(tools.owner.provideCodeLens(), previousProvider);
      await waitFor(() => rows().join(",") === "1,6", "the fresh provider's links");
      assert.ok(frontend.manager.registry.providers.includes(tools.owner.provideCodeLens()));
      assert.equal(processSpy.mock.callCount(), 0);
    },
  );

  it(
    "launches the clicked source's adjacent release while another directory has focus",
    { timeout: 20000 },
    async () => {
      const projectPath = path.join(directory, "project");
      const sourceDirectory = path.join(projectPath, "models");
      const otherDirectory = path.join(projectPath, "other");
      const installationRoot = path.join(directory, "installed");
      fs.mkdirSync(sourceDirectory, { recursive: true });
      fs.mkdirSync(otherDirectory);
      fs.writeFileSync(path.join(projectPath, "sofistik.def"), "SOF_VERSION=2024\n");
      fs.writeFileSync(path.join(sourceDirectory, "sofistik.def"), "SOF_VERSION=2026\n");
      fs.writeFileSync(path.join(otherDirectory, "sofistik.def"), "SOF_VERSION=2024\n");
      for (const version of ["2024", "2026"]) {
        const installPath = path.join(installationRoot, version, `SOFiSTiK ${version}`);
        fs.mkdirSync(installPath, { recursive: true });
        fs.writeFileSync(path.join(installPath, "wps.exe"), "");
      }
      tools.getApplicationPath.mock.restore();
      tools.environmentProvider = new SofistikContextResolver({ root: installationRoot });
      const previousPaths = lumine.project.getPaths();
      lumine.project.setPaths([projectPath]);
      try {
        filePath = path.join(sourceDirectory, "model.dat");
        fs.writeFileSync(filePath, SOURCE);
        editor = await lumine.workspace.open(filePath);
        editors.push(editor);
        await waitFor(() => rows().join(",") === "1,6", "nested source Run links");
        const otherPath = path.join(otherDirectory, "other.dat");
        fs.writeFileSync(otherPath, "+PROG AQUA\nEND\n");
        const other = await lumine.workspace.open(otherPath);
        editors.push(other);
        click(link(1));
        await waitFor(() => runSpy.mock.callCount() === 1, "nested source Run action");
        await runSpy.mock.calls.at(-1).result;
        assert.equal(
          processSpy.mock.calls.at(-1).arguments[0].command,
          path.join(installationRoot, "2026", "SOFiSTiK 2026", "wps.exe"),
        );
        assert.equal(lumine.workspace.getActiveTextEditor(), other);
      } finally {
        lumine.project.setPaths(previousPaths);
      }
    },
  );
});

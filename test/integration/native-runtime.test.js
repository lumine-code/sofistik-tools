const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("SOFiSTiK native runtime loading", () => {
  let main, editor;

  beforeEach(async () => {
    if (lumine.packages.isPackageLoaded("sofistik-tools"))
      await lumine.packages.unloadPackage("sofistik-tools");
    globalThis.attachToDOM(lumine.workspace.getElement());
    main = (await lumine.packages.activatePackage(path.join(__dirname, "../.."))).mainModule;
    editor = await lumine.workspace.open();
  });

  afterEach(async () => {
    editor?.destroy();
    lumine.config.unset("sofistik-tools.inlineActions");
    await lumine.packages.unloadPackage("sofistik-tools");
  });

  function holdImport(t) {
    let release;
    const importRequest = new Promise((resolve) => {
      release = resolve;
    });
    t.mock.method(main, "importRuntime", () => importRequest);
    return release;
  }

  function fakeRuntime(t) {
    const run = t.mock.fn();
    const loadedRuntime = { helpList: { toggle: run } };
    const operation = t.mock.fn(() => loadedRuntime);
    class Runtime {
      constructor() {
        this.operation = operation;
        this.openExternal = run;
        this.runProgramAt = run;
      }
      dispose() {}
    }
    return { Runtime, operation, run };
  }

  it("shares the first import and keeps the current CommonJS runtime constructor", async (t) => {
    t.mock.method(main, "importRuntime");
    const [first, second] = await Promise.all([main.ensureRuntime(), main.ensureRuntime()]);
    assert.equal(first, second);
    assert.equal(main.importRuntime.mock.callCount(), 1);
    assert.equal(first instanceof require("../../lib/runtime"), true);
  });

  it("retries a failed import", async (t) => {
    const originalImportRuntime = main.importRuntime;
    t.mock.method(main, "importRuntime", async () => {
      throw new Error("Runtime unavailable");
    });
    await assert.rejects(
      main.ensureRuntime(),
      (error) => error instanceof Error && error.message === "Runtime unavailable",
    );
    assert.equal(main.runtime, null);
    main.importRuntime.mock.mockImplementation(originalImportRuntime);
    assert.equal(await main.ensureRuntime(), main.runtime);
    assert.equal(main.importRuntime.mock.callCount(), 2);
  });

  it("does not construct the old runtime after unloading and activating a new generation", async (t) => {
    const previous = main;
    const { Runtime } = fakeRuntime(t);
    const construct = t.mock.fn(() => new Runtime());
    const release = holdImport(t);
    const pending = main.ensureRuntime();
    await lumine.packages.unloadPackage("sofistik-tools");
    main = (await lumine.packages.activatePackage(path.join(__dirname, "../.."))).mainModule;
    release(construct);
    assert.equal(await pending, null);
    assert.equal(construct.mock.callCount(), 0);
    assert.equal(previous.runtime, null);
    assert.equal(await main.ensureRuntime(), main.runtime);
  });

  it("applies consecutive source edits without importing the optional runtime", async (t) => {
    await lumine.packages.activatePackage("language-sofistik");
    editor.setText("+PROG AQUA\nEND\n");
    lumine.grammars.assignLanguageMode(editor.getBuffer(), "source.sofistik");
    await editor.getBuffer().getLanguageMode().ready;
    t.mock.method(main, "importRuntime");
    const toggle = () =>
      lumine.commands.dispatch(editor.getElement(), "sofistik-tools:program-all-toggle");
    await toggle();
    assert.equal(editor.lineTextForBufferRow(0), "-PROG AQUA");
    await toggle();
    assert.equal(editor.lineTextForBufferRow(0), "+PROG AQUA");
    assert.equal(main.importRuntime.mock.callCount(), 0);
    assert.equal(main.runtime, null);
  });

  for (const reason of ["text changes", "path changes", "editor destruction"]) {
    it(`does not run a captured command after ${reason} during the import`, async (t) => {
      const { Runtime, operation, run } = fakeRuntime(t);
      const release = holdImport(t);
      const pending = lumine.commands.dispatch(editor.getElement(), "sofistik-tools:toggle-help");
      if (reason === "text changes") editor.setText("changed");
      else if (reason === "path changes") editor.getBuffer().setPath(path.resolve("changed.dat"));
      else editor.destroy();
      release(Runtime);
      await pending;
      assert.equal(operation.mock.callCount(), 0);
      assert.equal(run.mock.callCount(), 0);
    });
  }

  it("does not launch an external action after its provider lease retires during import", async (t) => {
    const { Runtime, run } = fakeRuntime(t);
    const release = holdImport(t);
    let handler;
    const lease = main.consumeOpenExternal({
      registerHandler(value) {
        handler = value;
        return { dispose() {} };
      },
    });
    const pending = handler.openExternal(path.resolve("model.dat"));
    lease.dispose();
    release(Runtime);
    await pending;
    assert.equal(run.mock.callCount(), 0);
  });

  it("does not run a code lens disabled while its runtime imports", async (t) => {
    await lumine.packages.activatePackage("language-sofistik");
    editor.setText("+PROG AQUA\nEND\n");
    lumine.grammars.assignLanguageMode(editor.getBuffer(), "source.sofistik");
    await editor.getBuffer().getLanguageMode().ready;
    const provider = main.provideCodeLens();
    const [lens] = await provider.codeLenses(editor);
    const { Runtime, run } = fakeRuntime(t);
    const release = holdImport(t);
    const pending = lens.execute();
    lumine.config.set("sofistik-tools.inlineActions", false);
    release(Runtime);
    await pending;
    assert.equal(run.mock.callCount(), 0);
  });
});

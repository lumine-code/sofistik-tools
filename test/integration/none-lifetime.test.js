const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("SOFiSTiK source lifetimes across None", () => {
  let editor, main, grammar;
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    const language = await lumine.packages.activatePackage(
      path.join(__dirname, "../..", "..", "language-sofistik"),
    );
    await language.resourceLoadPromise;
    main = (await lumine.packages.activatePackage(path.join(__dirname, "../.."))).mainModule;
    editor = await lumine.workspace.open();
    editor.setText("+PROG AQUA\nEND\n");
    editor.getBuffer().setPath(path.join(lumine.getConfigDirPath(), "none-source-context.dat"));
    grammar = lumine.grammars.grammarForScopeName("source.sofistik");
    editor.setGrammar(grammar);
    await editor.whenGrammarSettled();
  });
  afterEach(async () => {
    editor?.destroy();
    await lumine.packages.deactivatePackage("sofistik-tools");
  });

  it("does not read None source from context capture or direct structure helpers", async (t) => {
    editor.setGrammar(lumine.grammars.nullGrammar);
    const read = t.mock.method(editor, "getText", () => {
      throw new Error("None source must not be copied");
    });
    const analyze = t.mock.method(editor, "analyzeSyntax");
    const context = require("../../lib/command-context").captureContext({ target: editor.element });
    assert.equal(context.snapshot, null);
    assert.equal(context.isCurrent(), false);
    const structure = require("../../lib/document-structure");
    assert.equal(await structure.documentStructure(editor), null);
    assert.equal(await structure.programHeaders(editor), null);
    assert.equal(
      lumine.commands.canDispatch(editor.element, "sofistik-tools:calculation-wps"),
      false,
    );
    await lumine.commands.dispatch(editor.element, "sofistik-tools:calculation-wps");
    assert.equal(read.mock.callCount(), 0);
    assert.equal(analyze.mock.callCount(), 0);
  });

  it("keeps independent workspace choices available without a source snapshot", async (t) => {
    editor.setGrammar(lumine.grammars.nullGrammar);
    const read = t.mock.method(editor, "getText", () => {
      throw new Error("Independent operation must not copy source");
    });
    const toggle = t.mock.fn();
    const operation = t.mock.fn((context) => {
      assert.equal(context.snapshot, null);
      assert.equal(context.sourceBound, false);
      return { versionList: { toggle } };
    });
    const runtimeStub = { operation };
    t.mock.method(main, "ensureRuntime", async () => runtimeStub);
    await lumine.commands.dispatch(editor.element, "sofistik-tools:change-version");
    assert.equal(operation.mock.callCount(), 1);
    assert.equal(toggle.mock.callCount(), 1);
    assert.equal(read.mock.callCount(), 0);
  });

  it("starts fresh source commands without waiting for an obsolete runtime import", async (t) => {
    const old = deferred();
    const run = t.mock.fn();
    const operationsStub = { runCalc: run };
    const operation = t.mock.fn(() => operationsStub);
    const runtime = { operation };
    const runtimeRequests = [old.promise, Promise.resolve(runtime)];
    t.mock.method(main, "ensureRuntime", () => runtimeRequests.shift());
    const pending = lumine.commands.dispatch(editor.element, "sofistik-tools:calculation-wps");
    editor.setGrammar(lumine.grammars.nullGrammar);
    editor.setGrammar(grammar);
    await lumine.commands.dispatch(editor.element, "sofistik-tools:calculation-wps");
    assert.equal(run.mock.callCount(), 1);
    const read = t.mock.method(editor, "getText");
    old.resolve(runtime);
    await pending;
    assert.equal(operation.mock.callCount(), 1);
    assert.equal(run.mock.callCount(), 1);
    assert.equal(read.mock.callCount(), 0);
  });

  for (const transition of ["None cycle", "aborted request"])
    it(`retires a held lens readiness request after ${transition}`, async (t) => {
      const old = deferred();
      const mode = editor.getBuffer().getLanguageMode();
      const ready = mode.ready;
      mode.ready = old.promise;
      const controller = new AbortController();
      const provider = main.provideCodeLens();
      const pending = provider.codeLenses(editor, { signal: controller.signal });
      if (transition === "None cycle") {
        editor.setGrammar(lumine.grammars.nullGrammar);
        editor.setGrammar(grammar);
      } else {
        controller.abort();
        mode.ready = ready;
      }
      try {
        assert.equal((await provider.codeLenses(editor)).length, 1);
        const read = t.mock.method(editor, "getText");
        const analyze = t.mock.method(editor, "analyzeSyntax");
        old.resolve();
        assert.equal(await pending, null);
        assert.equal(read.mock.callCount(), 0);
        assert.equal(analyze.mock.callCount(), 0);
      } finally {
        mode.ready = ready;
        old.resolve();
      }
    });

  it("keeps an old lens action inert after None while its runtime load is pending", async (t) => {
    const provider = main.provideCodeLens();
    const lens = (await provider.codeLenses(editor))[0];
    const old = deferred();
    const run = t.mock.fn();
    t.mock.method(main, "ensureRuntime", () => old.promise);
    const pending = lens.execute();
    editor.setGrammar(lumine.grammars.nullGrammar);
    editor.setGrammar(grammar);
    old.resolve({ runProgramAt: run });
    await pending;
    assert.equal(run.mock.callCount(), 0);
    await (await provider.codeLenses(editor))[0].execute();
    assert.equal(run.mock.callCount(), 1);
  });

  it("honors cancellation of a returned lens action while runtime loading is pending", async (t) => {
    const provider = main.provideCodeLens();
    const controller = new AbortController();
    const lens = (await provider.codeLenses(editor, { signal: controller.signal }))[0];
    const old = deferred();
    const run = t.mock.fn();
    t.mock.method(main, "ensureRuntime", () => old.promise);
    const pending = lens.execute();
    controller.abort();
    old.resolve({ runProgramAt: run });
    await pending;
    assert.equal(run.mock.callCount(), 0);
    await (await provider.codeLenses(editor))[0].execute();
    assert.equal(run.mock.callCount(), 1);
  });

  it("retires a calculation readiness wait before transaction work and allows fresh execution", async (t) => {
    const old = deferred();
    const mode = editor.getBuffer().getLanguageMode();
    const ready = mode.ready;
    mode.ready = old.promise;
    const context = require("../../lib/command-context").editorContext(editor);
    const transaction = t.mock.method(mode, "atTransactionEnd");
    const save = t.mock.fn(async () => null);
    const operation = (current) => ({
      context: current,
      isActive: () => current.isSourceCurrent(),
      resolveEnvironment: () => ({}),
      saveProgramSource: save,
    });
    const run = require("../../lib/calculations").runCalcCurrentNow;
    const pending = run.call(operation(context), "wps");
    editor.setGrammar(lumine.grammars.nullGrammar);
    editor.setGrammar(grammar);
    await run.call(operation(require("../../lib/command-context").editorContext(editor)), "wps");
    assert.equal(save.mock.callCount(), 1);
    const read = t.mock.method(editor, "getText");
    old.resolve();
    await pending;
    mode.ready = ready;
    assert.equal(transaction.mock.callCount(), 0);
    assert.equal(read.mock.callCount(), 0);
    assert.equal(save.mock.callCount(), 1);
  });
});

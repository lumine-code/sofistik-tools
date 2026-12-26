const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("fs");
const os = require("os");
const path = require("path");

describe("SOFiSTiK program code lenses", () => {
  let main, provider, directory, editors, launch;

  async function openEditor(text, saved = true) {
    const filePath = saved ? path.join(directory, `input-${editors.length}.dat`) : null;
    if (filePath) fs.writeFileSync(filePath, text);
    const editor = await lumine.workspace.open(filePath || undefined);
    editors.push(editor);
    editor.setText(text);
    lumine.grammars.assignLanguageMode(editor.getBuffer(), "source.sofistik");
    const mode = editor.getBuffer().getLanguageMode();
    await mode.ready;
    await mode.atTransactionEnd();
    return editor;
  }

  function warningText() {
    return lumine.notifications
      .getNotifications()
      .map((notification) => notification.getMessage())
      .join("\n");
  }

  beforeEach(async (t) => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-program-lens-"));
    editors = [];
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage(path.join(__dirname, "../..", "..", "language-sofistik"));
    main = await (
      await lumine.packages.activatePackage("sofistik-tools")
    ).mainModule.ensureRuntime();
    lumine.config.unset("sofistik-tools.inlineActions");
    lumine.config.unset("sofistik-tools.inlineActions", { scopeSelector: ".source.sofistik" });
    provider = main.owner.provideCodeLens();
    launch = t.mock.method(main, "createCalculationProcess", () => {});
    t.mock.method(main, "getApplicationPath", (name) => path.join(directory, name));
    lumine.notifications.clear();
  });

  afterEach(async () => {
    for (const editor of editors) editor.destroy();
    await lumine.packages.deactivatePackage("sofistik-tools");
    lumine.config.unset("sofistik-tools.inlineActions");
    lumine.config.unset("sofistik-tools.inlineActions", { scopeSelector: ".source.sofistik" });
    await fs.promises.rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    });
  });

  it("finds only complete active headers outside comments, strings, text and macro definitions", async () => {
    const text = [
      "+PROG AQUA",
      "-PROG ASE",
      "$PROG AQB",
      "! +PROG ASE",
      "HEAD '+PROG ASE'",
      "+PROG",
      "+PROG $(module)",
      "#DEFINE block",
      "+PROG ASE",
      "#ENDDEF",
      "#DEFINE inline=+PROG ASE; +PROG AQB",
      "<TEXT>",
      "+PROG ASE",
      "</TEXT>",
      "TXAB title",
      "+PROG ASE",
      "TXEN",
      "HEAD title $$ continued",
      "+PROG ASE",
      "END",
      "+PROG ASE; END; +PROG AQB",
      "<PICT>",
      "+PROG SOFIMSHA",
      "</PICT>",
      "END",
    ].join("\n");
    const editor = await openEditor(text);
    const lenses = await provider.codeLenses(editor);
    assert.deepEqual(
      lenses.map((lens) => lens.range[0][0]),
      [0, 22],
    );
    assert.equal(
      lenses.every((lens) => lens.title === "Run"),
      true,
    );
    assert.equal(launch.mock.callCount(), 0);
    assert.equal(main.getApplicationPath.mock.callCount(), 0);
  });

  it("declines mini editors and other grammars", async (t) => {
    const editor = await openEditor("+PROG AQUA\nEND\n");
    t.mock.method(editor, "isMini", () => true);
    assert.equal(await provider.codeLenses(editor), null);
    editor.isMini.mock.mockImplementation(() => false);
    const plainGrammar = { scopeName: "text.plain" };
    t.mock.method(editor, "getGrammar", () => plainGrammar);
    assert.equal(await provider.codeLenses(editor), null);
  });

  it("continues budgeted scans while the renderer UI clock is controlled", async (t) => {
    const source = require("lumine").TextBuffer.createTextSnapshot("+PROG AQUA\n+PROG ASE");
    let time = 0;
    t.mock.method(performance, "now", () => (time += 5));
    const { collect } = require("../../lib/source-traversal");
    const { scanSourceDirectives } = require("../../lib/source-structure");
    const result = await collect(
      scanSourceDirectives({ scopeDescriptorForBufferPosition: () => ({ scopes: [] }) }, source),
      source,
    );
    assert.deepEqual(
      result.map((record) => record.module),
      ["AQUA", "ASE"],
    );
  });

  it("honours global and scoped settings and refuses previously displayed actions when disabled", async (t) => {
    const editor = await openEditor("+PROG AQUA\nEND\n");
    const lens = (await provider.codeLenses(editor))[0];
    const save = t.mock.method(editor, "save");
    lumine.config.set("sofistik-tools.inlineActions", false);
    assert.equal(await provider.codeLenses(editor), null);
    await lens.execute();
    assert.equal(save.mock.callCount(), 0);
    assert.equal(launch.mock.callCount(), 0);

    lumine.config.set("sofistik-tools.inlineActions", true, { scopeSelector: ".source.sofistik" });
    assert.equal((await provider.codeLenses(editor)).length, 1);
    lumine.config.set("sofistik-tools.inlineActions", false, { scopeSelector: ".source.sofistik" });
    lumine.config.set("sofistik-tools.inlineActions", true);
    assert.equal(await provider.codeLenses(editor), null);
  });

  it("drops a pending lens fetch if the setting is disabled while the parser settles", async (t) => {
    const editor = await openEditor("+PROG AQUA\nEND\n");
    let finishParsing;
    const parsing = new Promise((resolve) => {
      finishParsing = resolve;
    });
    t.mock.method(editor.getBuffer().getLanguageMode(), "atTransactionEnd", () => parsing);
    const fetching = provider.codeLenses(editor);
    await Promise.resolve();
    lumine.config.set("sofistik-tools.inlineActions", false);
    finishParsing();
    assert.equal(await fetching, null);
    assert.equal(launch.mock.callCount(), 0);
  });

  it("keeps old actions invalid after toggling off and on and allows newly fetched actions", async (t) => {
    const editor = await openEditor("+PROG AQUA\nEND\n");
    const lens = (await provider.codeLenses(editor))[0];
    const save = t.mock.method(editor, "save");
    lumine.config.set("sofistik-tools.inlineActions", false);
    lumine.config.set("sofistik-tools.inlineActions", true);
    await lens.execute();
    assert.equal(save.mock.callCount(), 0);
    assert.equal(launch.mock.callCount(), 0);
    await (await provider.codeLenses(editor))[0].execute();
    assert.equal(save.mock.callCount(), 1);
    assert.equal(launch.mock.callCount(), 1);
  });

  it("invalidates for scoped configuration changes and stops notifying after deactivation", async (t) => {
    const invalidated = t.mock.fn();
    const subscription = provider.onDidInvalidate(invalidated);
    lumine.config.set("sofistik-tools.inlineActions", false, { scopeSelector: ".source.sofistik" });
    assert.equal(invalidated.mock.callCount(), 1);
    await lumine.packages.deactivatePackage("sofistik-tools");
    lumine.config.set("sofistik-tools.inlineActions", true, { scopeSelector: ".source.sofistik" });
    assert.equal(invalidated.mock.callCount(), 1);
    assert.equal(await provider.codeLenses(await openEditor("+PROG AQUA\nEND\n")), null);
    subscription.dispose();
  });

  it("tracks macro markers after semicolons and closes inline and prose text boundaries", async () => {
    const text = [
      "+PROG TEMPLATE",
      "HEAD before; #DEFINE block",
      "+PROG ASE",
      "END",
      "HEAD content; #ENDDEF",
      "<TEXT>Title</TEXT>",
      "+PROG AQUA",
      "END",
      "<TEXT>",
      "Prose </TEXT>",
      "+PROG AQB",
      "END",
      "TXAB Title; TXEN",
      "+PROG SOFIMSHA",
      "END",
    ].join("\n");
    const editor = await openEditor(text);
    const lenses = await provider.codeLenses(editor);
    assert.deepEqual(
      lenses.map((lens) => lens.range[0][0]),
      [0, 6, 10, 13],
    );
    assert.equal(launch.mock.callCount(), 0);
  });

  it("keeps quoted/comment control markers and inline DEFINE semicolons literal", async () => {
    const text = [
      "+PROG AQUA",
      "HEAD 'data; #DEFINE fake'",
      "+PROG ASE",
      "HEAD comment ! ; #DEFINE fake",
      "+PROG AQB",
      "HEAD title; #DEFINE inline=value; #DEFINE fake",
      "+PROG SOFILOAD",
      "END",
    ].join("\n");
    const editor = await openEditor(text);
    assert.deepEqual(
      (await provider.codeLenses(editor)).map((lens) => lens.range[0][0]),
      [0, 2, 4, 6],
    );
  });

  it("treats $$ after a closing quote as continuation with or without a separating space", async () => {
    const text = [
      "+PROG TEMPLATE",
      "HEAD 'title'$$ comment",
      "+PROG ASE",
      "END",
      "HEAD 'title' $$ comment",
      "+PROG AQB",
      "END",
    ].join("\n");
    const editor = await openEditor(text);
    assert.deepEqual(
      (await provider.codeLenses(editor)).map((lens) => lens.range[0][0]),
      [0],
    );
  });

  it("keeps a quoted TEXT close and prose DEFINE inside the text block", async () => {
    const text = [
      "+PROG TEMPLATE",
      "<TEXT>",
      "'</TEXT>'",
      "#DEFINE fake",
      "</TEXT>",
      "+PROG ASE",
      "END",
    ].join("\n");
    const editor = await openEditor(text);
    assert.deepEqual(
      (await provider.codeLenses(editor)).map((lens) => lens.range[0][0]),
      [0, 5],
    );
  });

  it("awaits save and runs the clicked editor and row without moving its cursor", async (t) => {
    fs.writeFileSync(path.join(directory, "sofistik.def"), "SOF_VERSION=2026\n");
    const editor = await openEditor("! title\n+PROG AQUA\nEND\n+PROG ASE\nEND\n");
    editor.setCursorBufferPosition([3, 5]);
    const position = editor.getCursorBufferPosition().copy();
    const lens = (await provider.codeLenses(editor))[0];
    const other = await openEditor("+PROG SOFILOAD\nEND\n");
    assert.equal(lumine.workspace.getActiveTextEditor(), other);
    let finishSave, savingStarted;
    const saving = new Promise((resolve) => (savingStarted = resolve));
    const pendingSave = new Promise((resolve) => (finishSave = resolve));
    const save = t.mock.method(editor, "save", () => {
      savingStarted();
      return pendingSave;
    });
    const running = lens.execute();
    await saving;
    assert.equal(save.mock.callCount(), 1);
    assert.equal(launch.mock.callCount(), 0);
    finishSave();
    await running;
    assert.ok(
      launch.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, [
          {
            command: path.join(directory, "wps.exe"),
            args: [editor.getPath(), "-run:2", "-e"],
            options: { cwd: path.dirname(editor.getPath()) },
          },
        ]),
      ),
    );
    const lookup = main.getApplicationPath.mock.calls.at(-1).arguments;
    assert.equal(lookup[0], "wps.exe");
    assert.equal(lookup[1].version, "2026");
    assert.deepEqual(editor.getCursorBufferPosition(), position);
    assert.equal(lumine.workspace.getActiveTextEditor(), other);
  });

  it("refuses an old lens after any text change instead of running a different program", async () => {
    const editor = await openEditor("+PROG AQUA\nEND\n+PROG ASE\nEND\n");
    const lens = (await provider.codeLenses(editor))[0];
    editor.getBuffer().insert([0, 0], "+PROG SOFILOAD\nEND\n");
    await lens.execute();
    assert.equal(launch.mock.callCount(), 0);
    assert.ok(warningText().includes("Wait for Code Lens to refresh"));
  });

  it("awaits save hooks and runs normalized text from disk without a warning", async (t) => {
    const original = "! title  \n+PROG AQUA  \nEND";
    const normalized = "! title\n+PROG AQUA\nEND\n";
    const editor = await openEditor(original);
    const lens = (await provider.codeLenses(editor))[0];
    let finishSave, savingStarted;
    const saving = new Promise((resolve) => {
      savingStarted = resolve;
    });
    editor.getBuffer().onWillSave(() => {
      editor.getBuffer().setTextViaDiff(normalized);
      savingStarted();
      return new Promise((resolve) => {
        finishSave = resolve;
      });
    });
    const save = t.mock.method(editor, "save");
    launch.mock.mockImplementation(() => {
      assert.equal(fs.readFileSync(editor.getPath(), "utf8"), normalized);
      assert.equal(editor.getBuffer().getFileState(), "unmodified");
    });
    const running = lens.execute();
    await saving;
    assert.equal(save.mock.callCount(), 1);
    assert.equal(launch.mock.callCount(), 0);
    assert.equal(fs.readFileSync(editor.getPath(), "utf8"), original);
    finishSave();
    await running;
    assert.deepEqual(
      launch.mock.calls.map((call) => call.arguments),
      [
        [
          {
            command: path.join(directory, "wps.exe"),
            args: [editor.getPath(), "-run:2", "-e"],
            options: { cwd: path.dirname(editor.getPath()) },
          },
        ],
      ],
    );
    assert.equal(warningText(), "");
  });

  it("follows the clicked program when a save hook inserts a header above it", async () => {
    const original = "+PROG AQUA\nEND\n+PROG ASE\nEND\n";
    const editor = await openEditor(original);
    const lens = (await provider.codeLenses(editor))[0];
    editor.getBuffer().onWillSave(() => editor.getBuffer().insert([0, 0], "! saved header\n"));
    launch.mock.mockImplementation(() => {
      assert.equal(fs.readFileSync(editor.getPath(), "utf8"), `! saved header\n${original}`);
    });
    await lens.execute();
    assert.deepEqual(
      launch.mock.calls.map((call) => call.arguments),
      [
        [
          {
            command: path.join(directory, "wps.exe"),
            args: [editor.getPath(), "-run:2", "-e"],
            options: { cwd: path.dirname(editor.getPath()) },
          },
        ],
      ],
    );
    assert.equal(warningText(), "");
  });

  it("never launches after the Tools activation ends during save", async (t) => {
    const editor = await openEditor("+PROG AQUA\nEND\n");
    const lens = (await provider.codeLenses(editor))[0];
    let finishSave;
    const saveRequest = new Promise((resolve) => {
      finishSave = resolve;
    });
    t.mock.method(editor, "save", () => saveRequest);
    const running = lens.execute();
    await lumine.packages.deactivatePackage("sofistik-tools");
    finishSave();
    await running;
    assert.equal(launch.mock.callCount(), 0);
    await lens.execute();
    assert.equal(launch.mock.callCount(), 0);
  });

  it("never launches if inline actions are disabled for this grammar during save", async (t) => {
    const editor = await openEditor("+PROG AQUA\nEND\n");
    const lens = (await provider.codeLenses(editor))[0];
    let finishSave;
    const saveRequest = new Promise((resolve) => {
      finishSave = resolve;
    });
    t.mock.method(editor, "save", () => saveRequest);
    const running = lens.execute();
    lumine.config.set("sofistik-tools.inlineActions", false, { scopeSelector: ".source.sofistik" });
    finishSave();
    await running;
    assert.equal(launch.mock.callCount(), 0);
    assert.equal(main.getApplicationPath.mock.callCount(), 0);
  });

  it("keeps a pending Run cancelled after toggling off and back on during save", async (t) => {
    const editor = await openEditor("+PROG AQUA\nEND\n");
    const lens = (await provider.codeLenses(editor))[0];
    let finishSave;
    const saveRequest = new Promise((resolve) => {
      finishSave = resolve;
    });
    t.mock.method(editor, "save", () => saveRequest);
    const running = lens.execute();
    lumine.config.set("sofistik-tools.inlineActions", false);
    lumine.config.set("sofistik-tools.inlineActions", true);
    finishSave();
    await running;
    assert.equal(launch.mock.callCount(), 0);
    assert.equal(main.getApplicationPath.mock.callCount(), 0);
  });

  it("propagates a failed save without launching", async (t) => {
    const editor = await openEditor("+PROG AQUA\nEND\n");
    const lens = (await provider.codeLenses(editor))[0];
    t.mock.method(editor, "save", async () => {
      throw new Error("Save refused");
    });
    await assert.rejects(
      lens.execute(),
      (error) => error instanceof Error && error.message === "Save refused",
    );
    assert.equal(launch.mock.callCount(), 0);
  });

  it("explains why an untitled buffer cannot run", async () => {
    const editor = await openEditor("+PROG AQUA\nEND\n", false);
    await (await provider.codeLenses(editor))[0].execute();
    assert.equal(launch.mock.callCount(), 0);
    assert.ok(warningText().includes("Save this file before running"));
  });

  it("refuses the only-children directive", async () => {
    const editor = await openEditor("@ only-children\n+PROG AQUA\nEND\n");
    await (await provider.codeLenses(editor))[0].execute();
    assert.equal(launch.mock.callCount(), 0);
    assert.ok(warningText().includes("@ only-children"));
  });

  it("uses the existing missing-installation notification without attempting a process", async () => {
    const editor = await openEditor("+PROG AQUA\nEND\n");
    main.getApplicationPath.mock.mockImplementation(() => {
      lumine.notifications.addError("SOFiSTiK 2026 is not installed.");
      return undefined;
    });
    await (await provider.codeLenses(editor))[0].execute();
    assert.equal(launch.mock.callCount(), 0);
    assert.ok(warningText().includes("is not installed"));
  });
});

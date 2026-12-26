const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MODULES = {
  AQUA: ["CONC", "MAT"],
  AQB: ["COMB", "NSTR"],
  SOFIMSHC: ["SPTP"],
  SOFILOAD: ["LC"],
  DECREATOR: ["DSID"],
  TENDON: ["AXES"],
};
const INCLUDES = [
  ["aqa.include", "AQUA"],
  ["msh.include", "SOFIMSHC"],
  ["lfd.include", "SOFILOAD"],
  ["dsn.include", "DECREATOR"],
  ["spt.include", "TENDON"],
  ["tnd.include", "TENDON"],
];

describe("SOFiSTiK include help", () => {
  let runtime, directory, workspaceElement, editors;

  async function settle(editor) {
    const mode = editor.getBuffer().getLanguageMode();
    await mode.ready;
    await mode.atTransactionEnd();
  }

  async function openSource(name, text) {
    const editor = await lumine.workspace.open(path.join(directory, name));
    editors.push(editor);
    editor.setText(text);
    await settle(editor);
    return editor;
  }

  function calls() {
    return runtime.getViewer.mock.calls
      .map((call) => call.arguments)
      .map(([filePath, destination, reuse]) => ({
        manual: path.basename(filePath),
        destination,
        reuse,
      }));
  }

  beforeEach(async (t) => {
    editors = [];
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-include-help-"));
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    await lumine.packages.activatePackage(path.join(__dirname, "../..", "..", "language-sofistik"));
    const pack = await lumine.packages.activatePackage("sofistik-tools");
    runtime = await pack.mainModule.ensureRuntime();
    runtime.environmentProvider = {
      resolve: () => ({ version: "2026", language: "en" }),
    };
    runtime.dataProvider = {
      forRelease: () => ({ getModuleCommands: (module) => MODULES[module] || [] }),
    };
    for (const module of Object.keys(MODULES)) {
      fs.writeFileSync(path.join(directory, `${module.toLowerCase()}_1.pdf`), "manual");
    }
    t.mock.method(runtime, "getSofPath", () => directory);
    t.mock.method(runtime, "getViewer", () => {});
  });

  afterEach(async () => {
    for (const editor of editors) editor.destroy();
    runtime.environmentProvider = null;
    runtime.dataProvider = null;
    await fs.promises.rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    });
  });

  for (const [filename, module] of INCLUDES) {
    const [command] = MODULES[module];

    it(`dispatches both help commands for ${filename} without a PROG header`, async () => {
      const editor = await openSource(filename, `${command} 1\n`);
      assert.equal(
        editor.getGrammar().scopeName,
        `source.sofistik.include.${module.toLowerCase()}`,
      );
      editor.setCursorBufferPosition([0, Infinity]);
      const element = lumine.views.getView(editor);

      await lumine.commands.dispatch(element, "sofistik-tools:current-help");
      await lumine.commands.dispatch(element, "sofistik-tools:separately-help");

      assert.deepEqual(calls(), [
        { manual: `${module.toLowerCase()}_1.pdf`, destination: command, reuse: true },
        { manual: `${module.toLowerCase()}_1.pdf`, destination: command, reuse: false },
      ]);
    });

    it(`resolves F6 and Alt-F6 in ${filename} without calculation bindings`, async (t) => {
      const editor = await openSource(filename, `${command} 1\n`);
      editor.setCursorBufferPosition([0, Infinity]);
      const target = lumine.views.getView(editor);
      const help = t.mock.method(runtime, "currentHelp");
      for (const [index, altKey] of [false, true].entries()) {
        const event = new KeyboardEvent("keydown", {
          key: "F6",
          code: "F6",
          altKey,
          bubbles: true,
          cancelable: true,
        });
        Object.defineProperty(event, "target", { value: target });
        lumine.keymaps.handleKeyboardEvent(event);
        assert.equal(help.mock.callCount(), index + 1);
        const call = help.mock.calls.at(-1);
        assert.deepEqual(call.arguments, [index + 1]);
        assert.ok(call.result instanceof Promise);
        await call.result;
      }
      assert.equal(help.mock.callCount(), 2);

      assert.deepEqual(calls(), [
        { manual: `${module.toLowerCase()}_1.pdf`, destination: command, reuse: true },
        { manual: `${module.toLowerCase()}_1.pdf`, destination: command, reuse: false },
      ]);
      assert.deepEqual(
        lumine.keymaps.findKeyBindings({ target, command: "sofistik-tools:calculation-wps" }),
        [],
      );
    });
  }

  for (const header of ["+PROG SOFILOAD", "$PROG SOFILOAD", "-PROG SOFILOAD"]) {
    it(`uses ${header} over the initial include module`, async () => {
      const editor = await openSource("aqa.include", `CONC 1\nEND\n${header}\nLC 1\nEND\n`);
      editor.setCursorBufferPosition([3, Infinity]);

      await runtime.currentHelp(1);

      assert.deepEqual(calls(), [{ manual: "sofiload_1.pdf", destination: "LC", reuse: true }]);
    });
  }

  it("does not borrow a command from before an overriding module header", async () => {
    const editor = await openSource("aqa.include", "CONC 1\nEND\n$PROG SOFILOAD\n\n");
    editor.setCursorBufferPosition([3, 0]);

    await runtime.currentHelp(1);

    assert.deepEqual(calls(), [{ manual: "sofiload_1.pdf", destination: null, reuse: true }]);
  });

  for (const directive of ["SYS echo test", "APPLY other.dat", "+PROG", "$PROG $(module)"]) {
    it(`does not reuse the include module after ${directive}`, async (t) => {
      const editor = await openSource("aqa.include", `CONC 1\nEND\n${directive}\nCONC 2\n`);
      editor.setCursorBufferPosition([3, Infinity]);
      const warning = t.mock.method(lumine.notifications, "addWarning", () => {});

      await runtime.currentHelp(1);

      assert.equal(runtime.getViewer.mock.callCount(), 0);
      assert.ok(
        warning.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, ["No applicable SOFiSTiK module above the cursor"]),
        ),
      );
    });
  }

  it("does not replace an unknown explicit module with the include module", async (t) => {
    const editor = await openSource("aqa.include", "+PROG UNKNOWN\nEND\nCONC 1\n");
    editor.setCursorBufferPosition([2, Infinity]);
    const warning = t.mock.method(lumine.notifications, "addWarning", () => {});

    await runtime.currentHelp(1);

    assert.equal(runtime.getViewer.mock.callCount(), 0);
    assert.ok(
      warning.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ['Cannot find the manual for program "UNKNOWN"']),
      ),
    );
  });

  it("keeps the initial module across repeated END records and CHAPTER headings", async () => {
    const editor = await openSource("aqa.include", "CONC 1\nEND\nEND\nCHAPTER Heading\n\n");
    editor.setCursorBufferPosition([4, 0]);

    await runtime.currentHelp(1);

    assert.deepEqual(calls(), [{ manual: "aqua_1.pdf", destination: "CONC", reuse: true }]);
  });

  it("ignores directives and commands in comments and quoted prose", async () => {
    const editor = await openSource(
      "aqa.include",
      "CONC 1\n$ +PROG SOFILOAD\nHEAD '; MAT 2; +PROG SOFILOAD'\n! ignored; MAT 3\n",
    );
    editor.setCursorBufferPosition([4, 0]);

    await runtime.currentHelp(1);

    assert.deepEqual(calls(), [{ manual: "aqua_1.pdf", destination: "CONC", reuse: true }]);
  });

  it("uses the macro's PROG and recognizes the command across the whole cursor line", async () => {
    const editor = await openSource(
      "main.dat",
      "$PROG AQUA\nCONC 1\n#DEFINE design\n+PROG AQB\nCOMB GMAX LCST 9111\n" +
        "  NSTR SERV CHKC -0.66 CHKR 0.80\nEND\n#ENDDEF\n",
    );
    const element = lumine.views.getView(editor);
    const positions = [
      [5, 0],
      [5, 2],
      [5, 4],
      [5, Infinity],
      [8, 0],
    ];
    for (const position of positions) {
      editor.setCursorBufferPosition(position);
      await lumine.commands.dispatch(element, "sofistik-tools:current-help");
    }

    assert.deepEqual(
      calls(),
      positions.map(() => ({ manual: "aqb_1.pdf", destination: "NSTR", reuse: true })),
    );
  });

  it("checks the cursor statement without looking past the next semicolon", async () => {
    const line = "  COMB GMAX;  NSTRX 1;\tNSTR SERV";
    const editor = await openSource("main.dat", `+PROG AQB\n${line}\n`);
    const positions = [0, line.indexOf(";"), line.indexOf("NSTRX") + 4, line.lastIndexOf(";") + 1];
    for (const column of positions) {
      editor.setCursorBufferPosition([1, column]);
      await runtime.currentHelp(1);
    }

    assert.deepEqual(
      calls(),
      ["COMB", "COMB", "COMB", "NSTR"].map((destination) => ({
        manual: "aqb_1.pdf",
        destination,
        reuse: true,
      })),
    );
  });

  it("uses the clicked source editor when another editor has focus", async (t) => {
    const source = await openSource("aqa.include", "CONC 1\n");
    source.setCursorBufferPosition([0, Infinity]);
    const other = await openSource("lfd.include", "LC 1\n");
    other.setCursorBufferPosition([0, Infinity]);
    const lookup = t.mock.method(runtime, "resolveEnvironment");

    await lumine.commands.dispatch(lumine.views.getView(source), "sofistik-tools:current-help");

    assert.deepEqual(calls(), [{ manual: "aqua_1.pdf", destination: "CONC", reuse: true }]);
    assert.deepEqual(lookup.mock.calls.at(-1).arguments, [undefined, source.getPath(), source]);
  });

  it("follows grammar selection after a file rename and subsequent source edit", async () => {
    const editor = await openSource("aqa.include", "CONC 1\n");
    editor.getBuffer().setPath(path.join(directory, "lfd.include"));
    editor.setText("LC 1\n");
    await settle(editor);
    assert.equal(editor.getGrammar().scopeName, "source.sofistik.include.sofiload");
    editor.setCursorBufferPosition([0, Infinity]);

    await runtime.currentHelp(1);

    assert.deepEqual(calls(), [{ manual: "sofiload_1.pdf", destination: "LC", reuse: true }]);
  });

  it("keeps calculation and program editing commands guarded on include grammars", async (t) => {
    const editor = await openSource("aqa.include", "+PROG AQUA\nEND\n");
    const calculate = t.mock.method(runtime, "runCalc", () => {});
    const changePrograms = t.mock.method(runtime, "changeProgs", () => {});
    const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
    const element = lumine.views.getView(editor);

    assert.equal(lumine.commands.canDispatch(element, "sofistik-tools:calculation-wps"), false);
    assert.equal(lumine.commands.canDispatch(element, "sofistik-tools:program-all-toggle"), false);
    await lumine.commands.dispatch(element, "sofistik-tools:calculation-wps");
    await lumine.commands.dispatch(element, "sofistik-tools:program-all-toggle");

    assert.equal(calculate.mock.callCount(), 0);
    assert.equal(changePrograms.mock.callCount(), 0);
    assert.equal(editor.getText(), "+PROG AQUA\nEND\n");
    assert.equal(warning.mock.callCount(), 0);
  });

  it("refuses a generic include file with no declared module", async (t) => {
    const editor = await openSource("other.include", "CONC 1\n");
    assert.equal(editor.getGrammar().scopeName, "source.sofistik");
    editor.setCursorBufferPosition([0, Infinity]);
    const warning = t.mock.method(lumine.notifications, "addWarning", () => {});

    await lumine.commands.dispatch(lumine.views.getView(editor), "sofistik-tools:current-help");

    assert.equal(runtime.getViewer.mock.callCount(), 0);
    assert.ok(
      warning.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["No applicable SOFiSTiK module above the cursor"]),
      ),
    );
  });
});

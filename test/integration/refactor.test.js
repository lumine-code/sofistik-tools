const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const corpus = require("@lumine-code/sofistik-schema/fixtures/cadinp-structure.json");

describe("SOFiSTiK operation boundaries", () => {
  let main, runtime, directory, editors, resolverClass;

  async function openSource(name, text) {
    const filePath = path.join(directory, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text);
    const editor = await lumine.workspace.open(filePath);
    editors.push(editor);
    editor.setGrammar(lumine.grammars.grammarForScopeName("source.sofistik"));
    const mode = editor.getBuffer().getLanguageMode();
    await mode.ready;
    await mode.atTransactionEnd();
    return editor;
  }

  function install(version, names = ["wps.exe"]) {
    const installPath = path.join(directory, "installed", version, `SOFiSTiK ${version}`);
    fs.mkdirSync(installPath, { recursive: true });
    for (const name of names) {
      const filePath = path.join(installPath, name);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, "");
    }
    return installPath;
  }

  function warnings() {
    return lumine.notifications
      .getNotifications()
      .map((notification) => notification.getMessage())
      .join("\n");
  }

  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-operation-"));
    editors = [];
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage(path.join(__dirname, "../..", "..", "language-sofistik"));
    main = (await lumine.packages.activatePackage("sofistik-tools")).mainModule;
    runtime = await main.ensureRuntime();
    resolverClass = require("@lumine-code/sofistik-context").SofistikContextResolver;
    runtime.environmentProvider = new resolverClass({ root: path.join(directory, "installed") });
    lumine.notifications.clear();
  });

  afterEach(async () => {
    for (const editor of editors) if (!editor.isDestroyed()) editor.destroy();
    await lumine.packages.deactivatePackage("sofistik-tools");
    await fs.promises.rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    });
  });

  for (const fixture of corpus.cases) {
    it(`shares active program boundaries with the language server: ${fixture.name}`, async () => {
      const editor = await openSource("model.dat", fixture.source);
      const { programHeaders } = require("../../lib/document-structure");
      assert.deepEqual(
        (await programHeaders(editor)).map((directive) => [
          directive.module.toUpperCase(),
          directive.row,
        ]),
        fixture.programs.map((program) => [program.name, program.line]),
      );
    });
  }

  it("captures roots and removes only the current PROG header URS without reading the full source", async (t) => {
    const editor = await openSource(
      "model.dat",
      "+PROG AQUA URS:1; +SYS echo URS:9\r\n+PROG ASE\r\nEND\r\n",
    );
    const reading = t.mock.method(editor, "getText", () => {
      throw new Error("Whole source read");
    });
    t.mock.method(editor, "lineTextForBufferRow", () => {
      throw new Error("Whole header read");
    });
    const { editorContext } = require("../../lib/command-context");
    const context = editorContext(editor);
    assert.equal(context.snapshot.equals(editor.getBuffer().getTextSnapshot()), true);
    await runtime.operation(context).cleanUrsTags();
    assert.equal(
      editor.getBuffer().getTextSnapshot().toString(),
      "+PROG AQUA; +SYS echo URS:9\r\n+PROG ASE\r\nEND\r\n",
    );
    assert.equal(reading.mock.callCount(), 0);
  });

  it("runs the dispatch editor and frozen release after save changes focus and definitions", async (t) => {
    const originalInstall = install("2024");
    install("2026");
    const editor = await openSource("source/model.dat", "+PROG AQUA\nEND\n");
    const definitionPath = path.join(path.dirname(editor.getPath()), "sofistik.def");
    fs.writeFileSync(definitionPath, "SOF_VERSION=2024\n");
    const other = await openSource("other/model.dat", "+PROG ASE\nEND\n");
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {});
    let finishSave;
    const saveRequest = new Promise((resolve) => {
      finishSave = resolve;
    });
    t.mock.method(editor, "save", () => saveRequest);
    const running = lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps");
    assert.equal(launch.mock.callCount(), 0);
    fs.writeFileSync(definitionPath, "SOF_VERSION=2026\n");
    other.setCursorBufferPosition([1, 0]);
    finishSave();
    await running;
    assert.deepEqual(launch.mock.calls.at(-1).arguments[0], {
      command: path.join(originalInstall, "wps.exe"),
      args: [editor.getPath()],
      options: { cwd: path.dirname(editor.getPath()) },
    });
    assert.equal(lumine.workspace.getActiveTextEditor(), other);
  });

  it("uses the same lexical boundaries for cursor calculation and program editing", async (t) => {
    install("2026");
    const text =
      "+PROG AQUA\nHEAD '+PROG ASE'\n! +SYS echo\n#DEFINE block\n+PROG SOFILOAD\n#ENDDEF\nEND\n";
    const editor = await openSource("model.dat", text);
    editor.setCursorBufferPosition([6, 0]);
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {});
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps-current");
    assert.deepEqual(launch.mock.calls.at(-1).arguments[0].args, [
      editor.getPath(),
      "-run:1",
      "-e",
    ]);
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:program-all-off");
    assert.equal(editor.getText(), text.replace("+PROG AQUA", "-PROG AQUA"));
  });

  it("keeps inactive SYS and APPLY switchable without running an inactive block", async (t) => {
    install("2026");
    const editor = await openSource("model.dat", "-SYS echo\n-APPLY other.dat\n");
    editor.setCursorBufferPosition([1, 5]);
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {});
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps-current");
    assert.equal(launch.mock.callCount(), 0);
    assert.ok(warnings().includes("Enable this SOFiSTiK directive"));
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:program-all-on");
    assert.equal(editor.getText(), "+SYS echo\n+APPLY other.dat\n");
  });

  it("runs the containing program when the cursor follows a CHAPTER heading", async (t) => {
    install("2026");
    const editor = await openSource("model.dat", "+PROG AQUA\nCHAPTER materials\nMAT NO 1\nEND\n");
    editor.setCursorBufferPosition([2, 5]);
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {});
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps-current");
    assert.deepEqual(launch.mock.calls.at(-1).arguments[0].args, [
      editor.getPath(),
      "-run:1",
      "-e",
    ]);
  });

  it("cancels a full-file calculation when its activation ends during save", async (t) => {
    install("2026");
    const editor = await openSource("model.dat", "+PROG AQUA\nEND\n");
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {});
    let finishSave;
    const saveRequest = new Promise((resolve) => {
      finishSave = resolve;
    });
    t.mock.method(editor, "save", () => saveRequest);
    const running = lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps");
    await lumine.packages.deactivatePackage("sofistik-tools");
    finishSave();
    await running;
    assert.equal(launch.mock.callCount(), 0);
  });

  it("runs a full-file calculation after save hooks normalize the source on disk", async (t) => {
    const installPath = install("2026");
    const normalized = "+PROG AQUA\nEND\n";
    const editor = await openSource("model.dat", "+PROG AQUA  \nEND");
    editor.getBuffer().onWillSave(() => editor.getBuffer().setTextViaDiff(normalized));
    const save = t.mock.method(editor, "save");
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {
      assert.equal(fs.readFileSync(editor.getPath(), "utf8"), normalized);
      assert.equal(editor.getBuffer().getFileState(), "unmodified");
    });
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps");
    assert.equal(save.mock.callCount(), 1);
    assert.deepEqual(
      launch.mock.calls.map((call) => call.arguments),
      [
        [
          {
            command: path.join(installPath, "wps.exe"),
            args: [editor.getPath()],
            options: { cwd: path.dirname(editor.getPath()) },
          },
        ],
      ],
    );
    assert.equal(warnings(), "");
  });

  it("runs the current program from disk after save hooks normalize the source", async (t) => {
    const installPath = install("2026");
    const normalized = "! title\n+PROG AQUA\nEND\n";
    const editor = await openSource("model.dat", "! title  \n+PROG AQUA  \nEND");
    editor.setCursorBufferPosition([2, 0]);
    editor.getBuffer().onWillSave(() => editor.getBuffer().setTextViaDiff(normalized));
    const save = t.mock.method(editor, "save");
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {
      assert.equal(fs.readFileSync(editor.getPath(), "utf8"), normalized);
      assert.equal(editor.getBuffer().getFileState(), "unmodified");
    });
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps-current");
    assert.equal(save.mock.callCount(), 1);
    assert.deepEqual(
      launch.mock.calls.map((call) => call.arguments),
      [
        [
          {
            command: path.join(installPath, "wps.exe"),
            args: [editor.getPath(), "-run:2", "-e"],
            options: { cwd: path.dirname(editor.getPath()) },
          },
        ],
      ],
    );
    assert.equal(warnings(), "");
  });

  it("follows the current program when a save hook inserts a comment above it", async (t) => {
    const installPath = install("2026");
    const original = "+PROG AQUA\nEND\n+PROG ASE\nEND\n";
    const editor = await openSource("model.dat", original);
    editor.setCursorBufferPosition([1, 0]);
    editor.getBuffer().onWillSave(() => editor.getBuffer().insert([0, 0], "! saved header\n"));
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {
      assert.equal(fs.readFileSync(editor.getPath(), "utf8"), `! saved header\n${original}`);
    });
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps-current");
    assert.deepEqual(
      launch.mock.calls.map((call) => call.arguments),
      [
        [
          {
            command: path.join(installPath, "wps.exe"),
            args: [editor.getPath(), "-run:2", "-e"],
            options: { cwd: path.dirname(editor.getPath()) },
          },
        ],
      ],
    );
    assert.equal(warnings(), "");
  });

  it("does not launch when an after-save edit leaves the source unsaved", async (t) => {
    install("2026");
    const saved = "+PROG AQUA\nEND\n";
    const editor = await openSource("model.dat", saved);
    editor.getBuffer().onDidSave(() => editor.setText("+PROG AQUA\nHEAD unsaved\nEND\n"));
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {});
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps");
    assert.equal(launch.mock.callCount(), 0);
    assert.equal(fs.readFileSync(editor.getPath(), "utf8"), saved);
    assert.equal(editor.getBuffer().getFileState(), "modified");
    assert.equal(warnings(), "");
  });

  it("normalizes parent and open child saves and retains each child's chosen environment", async (t) => {
    const parentInstall = install("2024");
    const childInstall = install("2026");
    const normalizedChild = "+PROG ASE\nHEAD edited\nEND\n";
    const normalizedParent = "@ child:children/child.dat\n+PROG AQUA\nEND\n";
    const child = await openSource("children/child.dat", "+PROG ASE\nEND\n");
    fs.writeFileSync(path.join(directory, "children", "sofistik.def"), "SOF_VERSION=2026\n");
    child.setText("+PROG ASE  \nHEAD edited  \nEND");
    child.getBuffer().onWillSave(() => child.getBuffer().setTextViaDiff(normalizedChild));
    const parent = await openSource("parent.dat", "@ child:children/child.dat\n+PROG AQUA  \nEND");
    parent.getBuffer().onWillSave(() => parent.getBuffer().setTextViaDiff(normalizedParent));
    fs.writeFileSync(path.join(directory, "sofistik.def"), "SOF_VERSION=2024\n");
    const save = t.mock.method(child, "save");
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {
      assert.equal(fs.readFileSync(parent.getPath(), "utf8"), normalizedParent);
      assert.equal(fs.readFileSync(child.getPath(), "utf8"), normalizedChild);
    });
    await lumine.commands.dispatch(parent.getElement(), "sofistik-tools:calculation-wps");
    assert.equal(save.mock.callCount(), 1);
    assert.deepEqual(
      launch.mock.calls.map((call) => call.arguments).map(([task]) => [task.command, task.args[0]]),
      [
        [path.join(parentInstall, "wps.exe"), parent.getPath()],
        [path.join(childInstall, "wps.exe"), child.getPath()],
      ],
    );
    assert.equal(warnings(), "");
  });

  it("does not infer a calculation executable from a CDB-only installation", async (t) => {
    const interfaceName = "interfaces/64bit/sof_cdb_w-2026.dll";
    install("2026", [interfaceName]);
    const editor = await openSource("model.dat", "+PROG AQUA\nEND\n");
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {});
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps");
    assert.equal(runtime.resolveEnvironment(null, editor.getPath()).installed, true);
    assert.equal(launch.mock.callCount(), 0);
    assert.ok(warnings().includes("does not provide wps.exe"));
  });

  it("does not start the parent when saving an open child fails", async (t) => {
    install("2026");
    const child = await openSource("child.dat", "+PROG ASE\nEND\n");
    const parent = await openSource("parent.dat", "@ child:child.dat\n+PROG AQUA\nEND\n");
    child.setText("+PROG ASE\nHEAD unsaved\nEND\n");
    t.mock.method(child, "save", async () => {
      throw new Error("Child save refused");
    });
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {});
    await assert.rejects(
      lumine.commands.dispatch(parent.getElement(), "sofistik-tools:calculation-wps"),
      (error) => error instanceof Error && error.message === "Child save refused",
    );
    assert.equal(launch.mock.callCount(), 0);
  });

  it("guards an unsupported editor before resolving its project environment", async (t) => {
    const editor = await openSource("model.dat", "+PROG AQUA\nEND\n");
    const plainGrammar = { scopeName: "text.plain" };
    t.mock.method(editor, "getGrammar", () => plainGrammar);
    const resolve = t.mock.method(runtime.ensureEnvironment(), "resolve", () => {
      throw new Error("Unexpected environment lookup");
    });
    assert.equal(
      lumine.commands.canDispatch(editor.getElement(), "sofistik-tools:calculation-wps"),
      false,
    );
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps");
    assert.equal(resolve.mock.callCount(), 0);
    assert.equal(warnings(), "");
  });

  it("ignores an invalid definition beside an unrelated tree selection when calculating", async (t) => {
    install("2026");
    const editor = await openSource("good/model.dat", "+PROG AQUA\nEND\n");
    const unrelated = await openSource("bad/model.dat", "+PROG ASE\nEND\n");
    fs.writeFileSync(path.join(directory, "bad", "sofistik.def"), "SOF_EDITION=invalid\n");
    const edge = main.consumeTreeViewSelection({ selectedPaths: () => [unrelated.getPath()] });
    const launch = t.mock.method(runtime, "createCalculationProcess", () => {});
    try {
      await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:calculation-wps");
      assert.deepEqual(launch.mock.calls.at(-1).arguments[0].args, [editor.getPath()]);
    } finally {
      edge.dispose();
    }
  });

  it("ignores a background editor's invalid definition when launching a tree output", async (t) => {
    const installPath = install("2026", ["wps.exe", "wingraf.exe"]);
    const editor = await openSource("selected/model.dat", "+PROG AQUA\nEND\n");
    await openSource("background/model.dat", "+PROG ASE\nEND\n");
    fs.writeFileSync(path.join(directory, "background", "sofistik.def"), "SOF_EDITION=invalid\n");
    const edge = main.consumeTreeViewSelection({ selectedPaths: () => [editor.getPath()] });
    const tree = document.createElement("div");
    tree.className = "tree-view";
    lumine.workspace.getElement().appendChild(tree);
    const launch = t.mock.method(lumine.shell, "openApplication", async () => 42);
    try {
      await lumine.commands.dispatch(tree, "sofistik-tools:open-wingraf");
      assert.deepEqual(launch.mock.calls.at(-1).arguments, [
        path.join(installPath, "wingraf.exe"),
        [path.join(directory, "selected", "model.gra")],
        { cwd: path.join(directory, "selected") },
      ]);
    } finally {
      tree.remove();
      edge.dispose();
    }
  });

  it("edits programs and cleans selected folders without resolving any environment", async (t) => {
    await lumine.packages.activatePackage("tasks");
    const editor = await openSource("model.dat", "+PROG AQUA\nEND\n");
    fs.writeFileSync(path.join(directory, "sofistik.def"), "SOF_EDITION=invalid\n");
    const generated = path.join(directory, "model.erg");
    fs.writeFileSync(generated, "");
    const edge = main.consumeTreeViewSelection({ selectedPaths: () => [directory] });
    const resolve = t.mock.method(runtime.ensureEnvironment(), "resolve", () => {
      throw new Error("Unexpected environment lookup");
    });
    try {
      await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:program-all-off");
      assert.equal(editor.getText(), "-PROG AQUA\nEND\n");
      const tree = document.createElement("div");
      tree.className = "tree-view";
      lumine.workspace.getElement().appendChild(tree);
      try {
        await lumine.commands.dispatch(tree, "sofistik-tools:clean-1");
      } finally {
        tree.remove();
      }
      assert.equal(fs.existsSync(generated), false);
      assert.equal(resolve.mock.callCount(), 0);
    } finally {
      edge.dispose();
    }
  });

  it("passes Teddy cursor arguments as strings through the GUI launcher", async (t) => {
    const installPath = install("2026", ["wps.exe", "ted.exe"]);
    const editor = await openSource("model.dat", "+PROG AQUA\nEND\n");
    editor.setCursorBufferPosition([1, 0]);
    const launch = t.mock.method(lumine.shell, "openApplication", async () => 42);
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:open-teddy");
    assert.deepEqual(launch.mock.calls.at(-1).arguments, [
      path.join(installPath, "ted.exe"),
      [editor.getPath(), "-0", "2"],
      { cwd: directory },
    ]);
  });

  it("offers the 2027 and 2026 datasets without any installed applications", () => {
    const releases = runtime.versionList.loadItems().map((item) => item.version);
    assert.ok(releases.includes("2027"));
    assert.ok(releases.includes("2026"));
  });

  it("uses the 2027 SLAB and 2026 COMPOSITE command indexes for manual navigation", async (t) => {
    const latest = install("2027", ["wps.exe", "slab.pdf"]);
    const previous = install("2026", ["wps.exe", "composite.pdf"]);
    const editor = await openSource(
      "model.dat",
      "+PROG SLAB\nCHKL NO 1\nEND\n+PROG COMPOSITE\nMLAW MODE AUTO\nEND\n",
    );
    const viewer = t.mock.method(runtime, "getViewer", () => {});
    editor.setCursorBufferPosition([1, 5]);
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:current-help");
    assert.ok(
      viewer.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, [path.join(latest, "slab.pdf"), "CHKL", true]),
      ),
    );

    runtime.setVersion("2026", editor.getPath());
    editor.setCursorBufferPosition([4, 5]);
    await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:current-help");
    assert.ok(
      viewer.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, [path.join(previous, "composite.pdf"), "MLAW", true]),
      ),
    );
  });

  it("loads German examples for the canonical language code and snapshots item paths", async () => {
    const installPath = install("2026", [
      "wps.exe",
      "ase.dat/deutsch/stab.dat",
      "ase.dat/english/beam.dat",
    ]);
    const editor = await openSource("model.dat", "+PROG ASE\nEND\n");
    fs.writeFileSync(path.join(directory, "sofistik.def"), "SOF_VERSION=2026\nSOF_LANGUAGE=DE\n");
    const list = runtime.exampleList;
    list.operation = runtime.operation(require("../../lib/command-context").editorContext(editor));
    await list.update();
    assert.deepEqual(
      list.items.map((item) => item.title),
      ["stab.dat"],
    );
    assert.equal(list.items[0].filePath, path.join(installPath, "ase.dat", "deutsch", "stab.dat"));
  });

  it("does not let an obsolete service edge clear a replacement provider", () => {
    const first = { selectedPaths: () => [] };
    const second = { selectedPaths: () => [] };
    const old = main.consumeTreeViewSelection(first);
    const current = main.consumeTreeViewSelection(second);
    old.dispose();
    assert.equal(main.treeView, second);
    current.dispose();
    assert.equal(main.treeView, null);
    const previousPdf = main.consumePdfView(first);
    const currentPdf = main.consumePdfView(second);
    previousPdf.dispose();
    assert.equal(main.pdfViewService, second);
    currentPdf.dispose();
    assert.equal(main.pdfViewService, null);
  });

  it("cancels pending installation indexing and coalesces concurrent reads", async (t) => {
    const InstallationIndex = require("../../lib/installation-index");
    let finish;
    const scanRequest = new Promise((resolve) => {
      finish = resolve;
    });
    const scan = t.mock.fn(() => scanRequest);
    const index = new InstallationIndex(() => true, scan);
    const build = t.mock.fn((files) => files);
    const first = index.read(directory, "de", "*.pdf", build);
    const second = index.read(directory, "de", "*.pdf", build);
    assert.equal(scan.mock.callCount(), 1);
    const signal = scan.mock.calls.at(-1).arguments[2].signal;
    index.dispose();
    assert.equal(signal.aborted, true);
    finish(["aqua_0.pdf"]);
    assert.equal(await first, undefined);
    assert.equal(await second, undefined);
    assert.equal(build.mock.callCount(), 0);
  });

  it("captures custom-clean selection and closes the dialog with its package", async () => {
    await lumine.packages.activatePackage("tasks");
    const first = path.join(directory, "first");
    const second = path.join(directory, "second");
    fs.mkdirSync(first);
    fs.mkdirSync(second);
    fs.writeFileSync(path.join(first, "one.tmp"), "");
    fs.writeFileSync(path.join(second, "two.tmp"), "");
    let selected = [first];
    const edge = main.consumeTreeViewSelection({ selectedPaths: () => selected });
    const dialog = runtime.cleanCustomFilters();
    assert.equal(dialog.miniEditor.getPlaceholderText(), "Example: *.tmp");
    assert.equal(dialog.inputDialog.getQuery(), "");
    selected = [second];
    const cleaned = await dialog.onSelected("*.tmp");
    assert.deepEqual(cleaned.changed, [path.join(first, "one.tmp")]);
    assert.equal(fs.existsSync(path.join(second, "two.tmp")), true);
    await lumine.packages.deactivatePackage("sofistik-tools");
    assert.equal(dialog.closed, true);
    edge.dispose();
  });
});

const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { SofistikContextResolver } = require("@lumine-code/sofistik-context");

const LANGUAGE_SOFISTIK_PATH = path.join(__dirname, "../..", "..", "language-sofistik");

describe("sofistik-tools", () => {
  let workspaceElement, mainModule, tempDirs;

  function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-tools-spec-"));
    tempDirs.push(dir);
    return dir;
  }

  // Stand-in for the direct library resolver used by native launch tests.
  function useEnvironment(root, version = "2026", language = "en") {
    mainModule.environmentProvider = {
      applicationPath: (environment, name) =>
        environment.installed ? path.join(environment.installPath, name) : null,
      getInstalledVersions: () => [version],
      resolve: ({ version: asked } = {}) => {
        const release = asked && asked !== "Auto" ? String(asked) : version;
        const installPath = root ? path.join(root, release, `SOFiSTiK ${release}`) : "";
        return {
          version: release,
          language,
          edition: "professional",
          root,
          installPath,
          installed: Boolean(installPath) && fs.existsSync(installPath),
        };
      },
    };
  }

  // Layer a language over the resolver selected by this test.
  function useLanguage(language) {
    if (!mainModule.environmentProvider) useEnvironment("");
    const provider = mainModule.environmentProvider;
    mainModule.environmentProvider = {
      ...provider,
      resolve: (context) => ({ ...provider.resolve(context), language }),
    };
  }

  async function openSofistikEditor(text = "") {
    const editor = await lumine.workspace.open("model.dat");
    const editorElement = lumine.views.getView(editor);
    editor.setText(text);
    return { editor, editorElement };
  }

  beforeEach(async () => {
    tempDirs = [];
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    await lumine.packages.activatePackage(LANGUAGE_SOFISTIK_PATH);
    const pack = await lumine.packages.activatePackage("sofistik-tools");
    mainModule = await pack.mainModule.ensureRuntime();
  });

  afterEach(async () => {
    // The package is activated once and cached, so stand-in providers outlive
    // the spec that set them unless cleared.
    mainModule.environmentProvider = null;
    mainModule.dataProvider = null;
    for (const editor of lumine.workspace.getTextEditors()) {
      const filePath = editor.getPath();
      if (
        filePath &&
        tempDirs.some((directory) => {
          const relative = path.relative(directory, filePath);
          return (
            relative !== "" &&
            relative !== ".." &&
            !relative.startsWith(`..${path.sep}`) &&
            !path.isAbsolute(relative)
          );
        })
      ) {
        editor.destroy();
      }
    }
    for (const dir of tempDirs) {
      await fs.promises.rm(dir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 50,
      });
    }
  });

  describe("command registration", () => {
    it("registers editor commands on sofistik grammar editors", async () => {
      const { editorElement } = await openSofistikEditor();
      const commands = lumine.commands
        .findCommands({ target: editorElement })
        .map((command) => command.name);
      for (const name of [
        "sofistik-tools:current-help",
        "sofistik-tools:calculation-wps",
        "sofistik-tools:program-all-toggle",
        "sofistik-tools:clear-urs-tags",
        "sofistik-tools:open-animator",
        "sofistik-tools:open-wingraf",
        "sofistik-tools:check-version",
      ]) {
        assert.ok(commands.includes(name));
      }
    });

    it("registers workspace commands", () => {
      const commands = lumine.commands
        .findCommands({ target: workspaceElement })
        .map((command) => command.name);
      for (const name of [
        "sofistik-tools:ifc-export",
        "sofistik-tools:ifc-import",
        "sofistik-tools:open-cdbase",
        "sofistik-tools:open-daten",
        "sofistik-tools:toggle-help",
        "sofistik-tools:toggle-examples",
        "sofistik-tools:change-version",
      ]) {
        assert.ok(commands.includes(name));
      }
    });

    it("registers tree-view commands", () => {
      const treeElement = document.createElement("div");
      treeElement.classList.add("tree-view");
      workspaceElement.appendChild(treeElement);
      const commands = lumine.commands
        .findCommands({ target: treeElement })
        .map((command) => command.name);
      for (const name of [
        "sofistik-tools:clean-glob",
        "sofistik-tools:clean-1",
        "sofistik-tools:clean-4-recursively",
        "sofistik-tools:wing-fix",
        "sofistik-tools:open-teddy",
      ]) {
        assert.ok(commands.includes(name));
      }
      treeElement.remove();
    });
  });

  describe("program toggling", () => {
    it("toggles all programs", async () => {
      const { editorElement, editor } = await openSofistikEditor("+prog aqua\n-prog ase\ntext\n");
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-all-toggle");
      assert.equal(editor.getText(), "-prog aqua\n+prog ase\ntext\n");
    });

    it("turns all programs on and off", async () => {
      const { editorElement, editor } = await openSofistikEditor("+prog aqua\n-prog ase\n");
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-all-on");
      assert.equal(editor.getText(), "+prog aqua\n+prog ase\n");
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-all-off");
      assert.equal(editor.getText(), "-prog aqua\n-prog ase\n");
    });

    it("toggles programs above and below the cursor", async () => {
      const { editorElement, editor } = await openSofistikEditor("+prog aqua\n\n+prog ase\n");
      editor.setCursorBufferPosition([1, 0]);
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-above-off");
      assert.equal(editor.getText(), "-prog aqua\n\n+prog ase\n");
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-below-off");
      assert.equal(editor.getText(), "-prog aqua\n\n-prog ase\n");
    });

    it("toggles the current program backwards from the cursor", async () => {
      const { editorElement, editor } = await openSofistikEditor("+prog aqua\nhead 1\n");
      editor.setCursorBufferPosition([1, 5]);
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-current-toggle");
      assert.equal(editor.getText(), "-prog aqua\nhead 1\n");
    });

    it("clears urs tags", async () => {
      const { editorElement, editor } = await openSofistikEditor(
        "+prog aqua urs:12.3\n-prog ase urs:4\n",
      );
      await lumine.commands.dispatch(editorElement, "sofistik-tools:clear-urs-tags");
      assert.equal(editor.getText(), "+prog aqua\n-prog ase\n");
    });
  });

  describe("version resolution", () => {
    it("creates its own resolver without requesting an environment service", (t) => {
      const request = t.mock.method(lumine.packages, "requestService", () => {});
      mainModule.environmentProvider = null;
      const resolver = mainModule.ensureEnvironment();
      assert.equal(typeof resolver.resolve, "function");
      assert.equal(mainModule.ensureEnvironment(), resolver);
      assert.equal(request.mock.callCount(), 0);
      assert.equal(mainModule.owner.consumeSofistikEnvironment, undefined);
    });

    it("passes the requested file and any chosen release without a workspace root", () => {
      const asked = [];
      mainModule.environmentProvider = {
        resolve(context) {
          asked.push(context);
          return { version: context.version || "2024" };
        },
      };
      assert.equal(mainModule.getVersion(null, "C:/proj/file.dat", null), "2024");
      assert.equal(asked[0].filePath, path.resolve("C:/proj/file.dat"));
      assert.equal(asked[0].projectPath, undefined);
      assert.equal(asked[0].editor, undefined);

      mainModule.getVersion("2018", "C:/proj/file.dat", null);
      assert.equal(asked[1].version, "2018");
    });

    it("ignores file headers and preserves an unavailable adjacent year", async () => {
      const projectPath = makeTempDir();
      const filePath = path.join(projectPath, "model.dat");
      fs.writeFileSync(filePath, "@ SOFiSTiK 2022 DE\n+prog aqua\n");
      const editor = await lumine.workspace.open(filePath);
      fs.writeFileSync(
        path.join(projectPath, "sofistik.def"),
        "SOF_VERSION = 2026\nSOF_LANGUAGE = EN\n",
      );
      mainModule.environmentProvider = new SofistikContextResolver({ root: makeTempDir() });
      assert.equal(mainModule.getVersion("Auto", editor.getPath(), editor), "2026");
      assert.equal(mainModule.getLanguage(editor.getPath(), editor), "en");
      assert.equal(mainModule.getSofPath(null, editor.getPath(), editor), undefined);
    });

    it("uses the shared installation scan and ignores empty newer folders", () => {
      const root = makeTempDir();
      const projectPath = makeTempDir();
      const installed = path.join(root, "2024", "SOFiSTiK 2024");
      fs.mkdirSync(installed, { recursive: true });
      fs.writeFileSync(path.join(installed, "sps.exe"), "fixture");
      fs.mkdirSync(path.join(root, "2027", "SOFiSTiK 2027"), { recursive: true });
      fs.writeFileSync(path.join(projectPath, "sofistik.def"), "SOF_LANGUAGE=DE\n");
      mainModule.environmentProvider = new SofistikContextResolver({ root });
      const filePath = path.join(projectPath, "model.dat");
      assert.equal(mainModule.getVersion(null, filePath), "2024");
      assert.equal(mainModule.getLanguage(filePath), "de");
      assert.equal(mainModule.getSofPath(null, filePath), installed);
      assert.equal(mainModule.getSofPath("2027", filePath), undefined);
    });

    it("resolves the install path for a release the command names", () => {
      const root = makeTempDir();
      const sofPath = path.join(root, "2022", "SOFiSTiK 2022");
      fs.mkdirSync(sofPath, { recursive: true });
      useEnvironment(root, "2026");
      // The service builds the path for the release asked for; there is no
      // second path-building rule here to disagree with it.
      assert.equal(mainModule.getSofPath("2022"), sofPath);
    });

    it("updates only the adjacent year and preserves other declarations", () => {
      const projectPath = makeTempDir();
      const definition = path.join(projectPath, "sofistik.def");
      fs.writeFileSync(
        definition,
        "SOF_LANGUAGE = DE\r\nSOF_VERSION = 2022\r\nSOF_EDITION = educational\r\nOTHER = value\r\n",
      );
      const filePath = path.join(projectPath, "model.dat");
      mainModule.setVersion("2024", filePath);
      assert.equal(
        fs.readFileSync(definition, "utf8"),
        "SOF_LANGUAGE = DE\r\nSOF_VERSION = 2024\r\nSOF_EDITION = educational\r\nOTHER = value\r\n",
      );
      mainModule.setVersion("Auto", filePath);
      assert.equal(
        fs.readFileSync(definition, "utf8"),
        "SOF_LANGUAGE = DE\r\nSOF_EDITION = educational\r\nOTHER = value\r\n",
      );
    });

    it("preserves a UTF-8 BOM without leaving the old first declaration active", () => {
      const projectPath = makeTempDir();
      const definition = path.join(projectPath, "sofistik.def");
      fs.writeFileSync(definition, "\uFEFFSOF_VERSION = 2022\nSOF_EDITION = educational\n");
      const filePath = path.join(projectPath, "model.dat");
      mainModule.setVersion("2024", filePath);
      assert.equal(
        fs.readFileSync(definition, "utf8"),
        "\uFEFFSOF_VERSION = 2024\nSOF_EDITION = educational\n",
      );
      const resolver = new SofistikContextResolver({ root: makeTempDir() });
      assert.equal(resolver.resolve({ filePath }).version, "2024");
    });

    it("uses only the definition beside a nested source and never inherits its root", () => {
      const projectPath = makeTempDir();
      const directory = path.join(projectPath, "models");
      fs.mkdirSync(directory);
      const definition = path.join(directory, "sofistik.def");
      fs.writeFileSync(
        path.join(projectPath, "sofistik.def"),
        "SOF_VERSION=2024\nSOF_LANGUAGE=DE\n",
      );
      fs.writeFileSync(definition, "SOF_VERSION=2026\nSOF_LANGUAGE=EN\n");
      const previousPaths = lumine.project.getPaths();
      lumine.project.setPaths([projectPath]);
      try {
        const root = makeTempDir();
        const installed = path.join(root, "2025", "SOFiSTiK 2025");
        fs.mkdirSync(installed, { recursive: true });
        fs.writeFileSync(path.join(installed, "wps.exe"), "");
        mainModule.environmentProvider = new SofistikContextResolver({ root });
        const filePath = path.join(directory, "model.dat");
        assert.equal(mainModule.getVersion(null, filePath), "2026");
        assert.equal(mainModule.getLanguage(filePath), "en");
        fs.unlinkSync(definition);
        assert.equal(mainModule.getVersion(null, filePath), "2025");
        assert.equal(mainModule.getLanguage(filePath), "en");
        mainModule.setVersion("2022", filePath);
        assert.equal(fs.readFileSync(definition, "utf8"), "SOF_VERSION = 2022\n");
        assert.ok(fs.readFileSync(path.join(projectPath, "sofistik.def"), "utf8").includes("2024"));
      } finally {
        lumine.project.setPaths(previousPaths);
      }
    });

    it("refuses to write a definition for an unsaved source", async (t) => {
      const editor = await lumine.workspace.open();
      assert.equal(editor.getPath(), undefined);
      const write = t.mock.method(fs, "writeFileSync", () => {});
      const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
      const readFile = t.mock.fn(() => "SOF_VERSION=2024\nSOF_LANGUAGE=DE\n");
      mainModule.environmentProvider = new SofistikContextResolver({
        root: makeTempDir(),
        readFile,
      });
      mainModule.setVersion("2024");
      assert.equal(write.mock.callCount(), 0);
      assert.ok(
        warning.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, ["Save a file before choosing its SOFiSTiK release."]),
        ),
      );
      assert.deepEqual(mainModule.environmentContext(), { readDefinition: false });
      assert.equal(mainModule.getVersion(), null);
      assert.equal(mainModule.getLanguage(), "en");
      assert.equal(readFile.mock.callCount(), 0);
    });

    it("opens the release and language manual selected beside the source", async (t) => {
      const projectPath = makeTempDir();
      const directory = path.join(projectPath, "models");
      const root = makeTempDir();
      const installation = path.join(root, "2026", "SOFiSTiK 2026");
      fs.mkdirSync(directory);
      fs.mkdirSync(installation, { recursive: true });
      fs.writeFileSync(
        path.join(projectPath, "sofistik.def"),
        "SOF_VERSION=2024\nSOF_LANGUAGE=EN\n",
      );
      fs.writeFileSync(path.join(directory, "sofistik.def"), "SOF_VERSION=2026\nSOF_LANGUAGE=DE\n");
      fs.writeFileSync(path.join(installation, "wps.exe"), "");
      fs.writeFileSync(path.join(installation, "aqua_0.pdf"), "");
      fs.writeFileSync(path.join(installation, "aqua_1.pdf"), "");
      const filePath = path.join(directory, "model.dat");
      fs.writeFileSync(filePath, "+PROG AQUA\nHEAD Manual\nEND\n");
      const editor = await lumine.workspace.open(filePath);
      editor.setCursorBufferPosition([1, 6]);
      mainModule.environmentProvider = new SofistikContextResolver({ root });
      const viewer = t.mock.method(mainModule, "getViewer", () => {});
      const previousPaths = lumine.project.getPaths();
      lumine.project.setPaths([projectPath]);
      try {
        await mainModule.currentHelp(1);
        assert.equal(viewer.mock.calls.at(-1).arguments[0], path.join(installation, "aqua_0.pdf"));
      } finally {
        lumine.project.setPaths(previousPaths);
      }
    });

    it("keeps repeated version selections tied to the source that opened the picker", async () => {
      const directory = makeTempDir();
      const filePath = path.join(directory, "model.dat");
      fs.writeFileSync(filePath, "");
      const editor = await lumine.workspace.open(filePath);
      const otherDirectory = makeTempDir();
      fs.writeFileSync(path.join(otherDirectory, "other.dat"), "");
      const other = await lumine.workspace.open(path.join(otherDirectory, "other.dat"));
      await lumine.workspace.open(editor);
      await lumine.commands.dispatch(editor.getElement(), "sofistik-tools:change-version");
      const list = mainModule.versionList.selectList;
      await list.setKeepOpen(true);
      lumine.workspace.getActivePane().activateItem(other, { activatePane: false });
      await list.setItems([
        { version: "2024", filePath },
        { version: "2025", filePath },
      ]);
      await list.selectItemById("2024");
      await list.runAction("sofistik-tools:select-version");
      assert.equal(
        fs.readFileSync(path.join(directory, "sofistik.def"), "utf8"),
        "SOF_VERSION = 2024\n",
      );
      assert.equal(mainModule.versionList.selectListHost.isVisible(), true);
      await list.selectItemById("2025");
      await list.runAction("sofistik-tools:select-version");
      assert.equal(
        fs.readFileSync(path.join(directory, "sofistik.def"), "utf8"),
        "SOF_VERSION = 2025\n",
      );
      assert.equal(mainModule.versionList.selectListHost.isVisible(), true);
      assert.equal(fs.existsSync(path.join(otherDirectory, "sofistik.def")), false);
    });

    it("resolves declared child calculations using each child's directory", async (t) => {
      const directory = makeTempDir();
      fs.mkdirSync(path.join(directory, "children"));
      const child = path.join(directory, "children", "child.dat");
      const source = path.join(directory, "model.dat");
      fs.writeFileSync(child, "+PROG ASE\nEND\n");
      fs.writeFileSync(source, "@ child:children/child.dat\n+PROG AQUA\nEND\n");
      const editor = await lumine.workspace.open(source);
      t.mock.method(editor, "save", async () => {});
      const requested = [];
      mainModule.environmentProvider = {
        resolve: (context) => {
          requested.push(context.filePath);
          return { version: "2026", language: "en" };
        },
      };
      t.mock.method(mainModule, "getApplicationPath", () => null);
      await mainModule.runCalc("wps");
      assert.deepEqual([...new Set(requested)].sort(), [source, child].sort());
    });
  });

  describe("installation path resolution", () => {
    it("resolves an existing SOFiSTiK environment", () => {
      const envPath = makeTempDir();
      const sofPath = path.join(envPath, "2026", "SOFiSTiK 2026");
      fs.mkdirSync(sofPath, { recursive: true });
      useEnvironment(envPath);
      assert.equal(mainModule.getSofPath(), sofPath);
    });

    it("notifies when the environment is missing", () => {
      useEnvironment(path.join(os.tmpdir(), "no-such-sofistik"));
      const before = lumine.notifications.getNotifications().length;
      assert.equal(mainModule.getSofPath(), undefined);
      const notifications = lumine.notifications.getNotifications();
      assert.equal(notifications.length, before + 1);
      assert.equal(notifications[notifications.length - 1].getType(), "error");
    });
  });

  describe("tool launch guards", () => {
    let envPath;

    beforeEach(() => {
      envPath = makeTempDir();
      fs.mkdirSync(path.join(envPath, "2026", "SOFiSTiK 2026"), { recursive: true });
      useEnvironment(envPath);
    });

    it("warns instead of spawning when the target file does not exist", () => {
      const dir = makeTempDir();
      const before = lumine.notifications.getNotifications().length;
      const result = mainModule.openAnimator(path.join(dir, "model.dat"));
      assert.equal(result, undefined);
      const notifications = lumine.notifications.getNotifications();
      assert.equal(notifications.length, before + 1);
      assert.equal(notifications[notifications.length - 1].getType(), "warning");
    });

    it("changes the file extension per tool", () => {
      assert.equal(
        mainModule.changeExtension("C:\\proj\\model.dat", ".cdb"),
        "C:\\proj\\model.cdb",
      );
      assert.equal(mainModule.changeExtension("/proj/model.dat", ".plb"), "/proj/model.plb");
      assert.equal(mainModule.changeExtension("/proj.v2/model", ".gra"), "/proj.v2/model.gra");
      assert.equal(mainModule.changeExtension("/proj/model.dat", null), "/proj/model.dat");
    });

    it("opens WinGRAF through the main process with the project's version and directory", async (t) => {
      const dir = path.join(makeTempDir(), "project with spaces & symbols");
      fs.mkdirSync(dir);
      const inputPath = path.join(dir, "model.dat");
      const launch = t.mock.method(lumine.shell, "openApplication", async () => 4242);

      assert.equal(
        await mainModule.openWinGRAF(inputPath, { version: "2026", parameters: ["-test"] }),
        4242,
      );

      assert.deepEqual(
        launch.mock.calls.map((call) => call.arguments),
        [
          [
            path.join(envPath, "2026", "SOFiSTiK 2026", "wingraf.exe"),
            [path.join(dir, "model.gra"), "-test"],
            { cwd: dir },
          ],
        ],
      );
    });

    it("reports a failed WinGRAF start and keeps the external request claimed", async (t) => {
      const graPath = path.join(makeTempDir(), "model.gra");
      t.mock.method(lumine.shell, "openApplication", async () => {
        throw new Error("Executable not found");
      });
      let handler;
      const subscription = mainModule.owner.consumeOpenExternal({
        registerHandler(value) {
          handler = value;
          return { dispose() {} };
        },
      });
      const warnings = [];
      const notificationSubscription = lumine.notifications.onDidAddNotification((notification) =>
        warnings.push(notification),
      );
      try {
        assert.equal(await handler.openExternal(graPath), true);
        assert.equal(warnings.length, 1);
        assert.equal(warnings[0].getType(), "warning");
        assert.ok(warnings[0].getOptions().detail.includes("Executable not found"));
      } finally {
        notificationSubscription.dispose();
        subscription.dispose();
      }
    });

    it("uses the main-process launcher for every SOFiSTiK external file handler", async (t) => {
      const dir = makeTempDir();
      const launch = t.mock.method(lumine.shell, "openApplication", async () => 4242);
      let handler;
      const subscription = mainModule.owner.consumeOpenExternal({
        registerHandler(value) {
          handler = value;
          return { dispose() {} };
        },
      });
      const applications = [
        ["dat", "ted.exe"],
        ["gra", "wingraf.exe"],
        ["sofistik", "ssd.exe"],
        ["cdb", "animator.exe"],
        ["results", "resultviewer.exe"],
        ["plb", "ursula.exe"],
        ["dwg", "sofiplus_launcher.exe"],
      ];
      try {
        for (const [extension] of applications)
          fs.writeFileSync(path.join(dir, `model.${extension}`), "x");
        for (const [extension, executable] of applications) {
          const filePath = path.join(dir, `model.${extension}`);
          assert.equal(await handler.openExternal(filePath), 4242);
          assert.deepEqual(launch.mock.calls.at(-1).arguments, [
            path.join(envPath, "2026", "SOFiSTiK 2026", executable),
            [filePath],
            { cwd: dir },
          ]);
        }
        assert.equal(launch.mock.callCount(), applications.length);
      } finally {
        subscription.dispose();
      }
    });

    for (const [method, extension, executable] of [
      ["treeOpenReport", ".plb", "ursula.exe"],
      ["treeOpenProtocol", ".prt", null],
    ]) {
      it(`aggregates missing outputs from ${method} and opens the existing output`, async (t) => {
        const dir = makeTempDir();
        const sources = ["missing-one", "ready", "missing-two"].map((name) =>
          path.join(dir, `${name}.dat`),
        );
        const outputs = sources.map((filePath) => mainModule.changeExtension(filePath, extension));
        fs.writeFileSync(outputs[1], "x");
        t.mock.method(mainModule, "getTreePaths", () => sources);
        const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
        const launch = executable
          ? t.mock.method(lumine.shell, "openApplication", async () => 4242)
          : t.mock.method(lumine.workspace, "open", async () => 4242);
        const props = { version: "2026", parameters: ["-test"] };

        const results = mainModule.openTreePaths(method[4].toLowerCase() + method.slice(5), props);
        assert.equal(Array.isArray(results), true);
        assert.deepEqual(await Promise.all(results), [undefined, 4242, undefined]);
        assert.deepEqual(
          warning.mock.calls.map((call) => call.arguments),
          [
            [
              "Cannot open 2 missing SOFiSTiK files.",
              {
                detail: [outputs[0], outputs[2]].join("\n"),
                detailCollapsed: true,
              },
            ],
          ],
        );
        if (executable) {
          assert.deepEqual(
            launch.mock.calls.map((call) => call.arguments),
            [
              [
                path.join(envPath, "2026", "SOFiSTiK 2026", executable),
                [outputs[1], "-test"],
                { cwd: dir },
              ],
            ],
          );
        } else {
          assert.deepEqual(
            launch.mock.calls.map((call) => call.arguments),
            [[outputs[1]]],
          );
        }
        assert.deepEqual(props, { version: "2026", parameters: ["-test"] });
      });

      it(`counts a missing output only once for different source extensions in ${method}`, (t) => {
        const dir = makeTempDir();
        const sources = [path.join(dir, "model.dat"), path.join(dir, "model.log")];
        const output = path.join(dir, `model${extension}`);
        t.mock.method(mainModule, "getTreePaths", () => sources);
        const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
        const launch = t.mock.method(lumine.shell, "openApplication", () => {});
        const open = t.mock.method(lumine.workspace, "open", () => {});

        assert.deepEqual(mainModule.openTreePaths(method[4].toLowerCase() + method.slice(5)), [
          undefined,
          undefined,
        ]);
        assert.deepEqual(
          warning.mock.calls.map((call) => call.arguments),
          [
            [
              "Cannot open 1 missing SOFiSTiK file.",
              {
                detail: output,
                detailCollapsed: false,
              },
            ],
          ],
        );
        assert.equal(launch.mock.callCount(), 0);
        assert.equal(open.mock.callCount(), 0);
      });
    }

    it("opens every existing report in a tree selection without a success notification", async (t) => {
      const dir = makeTempDir();
      const sources = [path.join(dir, "first.dat"), path.join(dir, "second.dat")];
      const outputs = sources.map((filePath) => mainModule.changeExtension(filePath, ".plb"));
      for (const filePath of outputs) fs.writeFileSync(filePath, "x");
      t.mock.method(mainModule, "getTreePaths", () => sources);
      const launch = t.mock.method(lumine.shell, "openApplication", async () => 4242);
      const before = lumine.notifications.getNotifications().length;

      assert.deepEqual(await Promise.all(mainModule.openTreePaths("openReport")), [4242, 4242]);
      assert.deepEqual(
        launch.mock.calls.map((call) => call.arguments),
        outputs.map((filePath) => [
          path.join(envPath, "2026", "SOFiSTiK 2026", "ursula.exe"),
          [filePath],
          { cwd: dir },
        ]),
      );
      assert.equal(lumine.notifications.getNotifications().length, before);
    });

    for (const [method, extension] of [
      ["openReport", ".plb"],
      ["openProtocol", ".prt"],
      ["treeOpenReport", ".plb"],
      ["treeOpenProtocol", ".prt"],
    ]) {
      it(`preserves the individual missing-file warning for ${method}`, (t) => {
        const source = path.join(makeTempDir(), "model.dat");
        const output = mainModule.changeExtension(source, extension);
        const selectedPaths = [source];
        t.mock.method(mainModule, "getTreePaths", () => selectedPaths);
        const warning = t.mock.method(lumine.notifications, "addWarning", () => {});

        if (method.startsWith("tree"))
          mainModule.openTreePaths(method[4].toLowerCase() + method.slice(5));
        else mainModule[method](source);

        assert.deepEqual(
          warning.mock.calls.map((call) => call.arguments),
          [
            [
              "SOFiSTiK file not found",
              {
                detail: `Path: ${output}`,
              },
            ],
          ],
        );
      });
    }

    for (const [method, extension, executable, includeMissingPath] of [
      ["treeOpenWinGRAF", ".gra", "wingraf.exe", true],
      ["treeOpenResultViewer", ".results", "resultviewer.exe", false],
      ["treeOpenSOFiPLUS", ".dwg", "sofiplus_launcher.exe", false],
    ]) {
      it(`keeps the permissive missing-file behavior of ${method} in a batch`, async (t) => {
        const dir = makeTempDir();
        const sources = [path.join(dir, "first.dat"), path.join(dir, "second.dat")];
        t.mock.method(mainModule, "getTreePaths", () => sources);
        const launch = t.mock.method(lumine.shell, "openApplication", async () => 4242);
        const warning = t.mock.method(lumine.notifications, "addWarning", () => {});

        assert.deepEqual(
          await Promise.all(mainModule.openTreePaths(method[4].toLowerCase() + method.slice(5))),
          [4242, 4242],
        );
        assert.deepEqual(
          launch.mock.calls.map((call) => call.arguments),
          sources.map((filePath) => [
            path.join(envPath, "2026", "SOFiSTiK 2026", executable),
            includeMissingPath ? [mainModule.changeExtension(filePath, extension)] : [],
            { cwd: dir },
          ]),
        );
        assert.equal(warning.mock.callCount(), 0);
      });
    }

    it("preserves environment errors instead of reporting missing outputs for a tree batch", (t) => {
      const dir = makeTempDir();
      const sources = [path.join(dir, "first.dat"), path.join(dir, "second.dat")];
      useEnvironment(path.join(dir, "unavailable"));
      t.mock.method(mainModule, "getTreePaths", () => sources);
      const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
      const launch = t.mock.method(lumine.shell, "openApplication", () => {});

      assert.deepEqual(mainModule.openTreePaths("openReport"), [undefined, undefined]);
      assert.equal(warning.mock.callCount(), 2);
      assert.equal(
        warning.mock.calls
          .map((call) => call.arguments)
          .every(([message]) => message.includes("ursula.exe")),
        true,
      );
      assert.equal(launch.mock.callCount(), 0);
    });

    it("aggregates database precondition failures with the missing database paths", (t) => {
      const dir = makeTempDir();
      const sources = [path.join(dir, "first.dat"), path.join(dir, "second.dat")];
      t.mock.method(mainModule, "getTreePaths", () => sources);
      t.mock.method(mainModule, "openReport", (filePath, props) =>
        mainModule.runSOFiSTiK("ursula.exe", ".plb", filePath, props, { existsCDB: true }),
      );
      const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
      const launch = t.mock.method(lumine.shell, "openApplication", () => {});

      assert.deepEqual(mainModule.openTreePaths("openReport"), [undefined, undefined]);
      assert.deepEqual(
        warning.mock.calls.map((call) => call.arguments),
        [
          [
            "Cannot open 2 missing SOFiSTiK files.",
            {
              detail: sources
                .map((filePath) => mainModule.changeExtension(filePath, ".cdb"))
                .join("\n"),
              detailCollapsed: true,
            },
          ],
        ],
      );
      assert.equal(launch.mock.callCount(), 0);
    });
  });

  describe("ripgrep file discovery", () => {
    it("finds top-level files only for slash-free patterns", async () => {
      const dir = makeTempDir();
      fs.writeFileSync(path.join(dir, "a.gra"), "x");
      fs.mkdirSync(path.join(dir, "sub"));
      fs.writeFileSync(path.join(dir, "sub", "b.gra"), "x");
      const files = await require("../../lib/ripgrep").findFiles(dir, "*.gra");
      assert.deepEqual(files, ["a.gra"]);
    });

    it("finds files recursively with **/ patterns and skips .git", async () => {
      const dir = makeTempDir();
      fs.writeFileSync(path.join(dir, "a.gra"), "x");
      fs.mkdirSync(path.join(dir, "sub"));
      fs.writeFileSync(path.join(dir, "sub", "b.gra"), "x");
      fs.writeFileSync(path.join(dir, "sub", "c.txt"), "x");
      fs.mkdirSync(path.join(dir, ".git"));
      fs.writeFileSync(path.join(dir, ".git", "d.gra"), "x");
      const files = await require("../../lib/ripgrep").findFiles(dir, "**/*.gra");
      assert.deepEqual(files.sort(), ["a.gra", path.join("sub", "b.gra")]);
    });

    it("matches the clean filter patterns including wildcard extensions", async () => {
      const dir = makeTempDir();
      for (const name of ["x.erg", "x.prt", "x.$1", "x.#a", "x.cdb", "keep.dat"]) {
        fs.writeFileSync(path.join(dir, name), "x");
      }
      const filter = mainModule.cleanupPattern({ level: 1 });
      const files = await require("../../lib/ripgrep").findFiles(dir, filter);
      assert.deepEqual(files.sort(), ["x.#a", "x.$1", "x.erg", "x.prt"]);
    });

    it("keeps a path containing a newline in one piece", async () => {
      const dir = makeTempDir();
      // A newline is a legal character in a filename on POSIX, and splitting
      // ripgrep's output on one would turn this into two paths that do not
      // exist. Windows forbids it outright, so there is nothing to test there.
      if (process.platform === "win32") return;
      fs.writeFileSync(path.join(dir, "a\nb.gra"), "x");
      const files = await require("../../lib/ripgrep").findFiles(dir, "*.gra");
      assert.deepEqual(files, ["a\nb.gra"]);
    });
  });

  describe("manual list", () => {
    let helpList;

    // The manuals SOFiSTiK actually ships: `_0` German, `_1` English, some
    // with no suffix at all, and some — `tunars`, `thermal_analysis` — that
    // exist in German only, in every installed version.
    function makeInstallation(t) {
      const dir = makeTempDir();
      for (const name of [
        "aqua_0.pdf",
        "aqua_1.pdf",
        "star2_0.pdf",
        "star2_1.pdf",
        "beam.pdf",
        "tunars_0.pdf",
        "thermal_analysis_0.pdf",
        "cdbase.chm",
      ]) {
        fs.writeFileSync(path.join(dir, name), "x");
      }
      // Manuals are the ones sitting in the installation root; the examples
      // below it are a different list.
      fs.mkdirSync(path.join(dir, "ase.dat"));
      fs.writeFileSync(path.join(dir, "ase.dat", "nested_1.pdf"), "x");
      t.mock.method(mainModule, "getSofPath", () => dir);
      return dir;
    }

    beforeEach(() => {
      helpList = mainModule.helpList;
    });

    it("lists the manuals in the installation root, one row per manual", async (t) => {
      makeInstallation(t);
      useLanguage("en");

      await helpList.update();

      assert.deepEqual(
        helpList.items.map((item) => item.displayName),
        ["AQUA", "BEAM", "STAR2", "THERMAL_ANALYSIS", "TUNARS"],
      );
      // The English variant where there is a choice, and the German one where
      // it is the only manual published rather than no row at all.
      const byName = new Map(helpList.items.map((item) => [item.displayName, item.fileName]));
      assert.equal(byName.get("AQUA"), "aqua_1.pdf");
      assert.equal(byName.get("STAR2"), "star2_1.pdf");
      assert.equal(byName.get("BEAM"), "beam.pdf");
      assert.equal(byName.get("TUNARS"), "tunars_0.pdf");
      assert.equal(byName.get("THERMAL_ANALYSIS"), "thermal_analysis_0.pdf");
    });

    it("follows the configured language", async (t) => {
      makeInstallation(t);
      useLanguage("de");

      await helpList.update();

      const byName = new Map(helpList.items.map((item) => [item.displayName, item.fileName]));
      assert.equal(byName.get("AQUA"), "aqua_0.pdf");
      assert.equal(byName.get("STAR2"), "star2_0.pdf");
      assert.equal(byName.get("BEAM"), "beam.pdf");
    });

    it("recrawls when the language changes and reuses the crawl otherwise", async (t) => {
      makeInstallation(t);
      useLanguage("en");
      await helpList.update();
      const first = helpList.items;

      await helpList.update();
      assert.equal(helpList.items, first);

      useLanguage("de");
      await helpList.update();
      assert.notEqual(helpList.items, first);
      assert.equal(
        helpList.items.find((item) => item.displayName === "AQUA").fileName,
        "aqua_0.pdf",
      );
    });

    it("crawls nothing when the installation is missing", async (t) => {
      // `getSofPath` reports the missing installation and returns nothing.
      // Crawling anyway would spawn ripgrep with no `cwd` — the editor's own
      // working directory — and list whatever happened to be there.
      t.mock.method(mainModule, "getSofPath", () => undefined);

      await helpList.update();

      assert.equal(helpList.items, null);
    });

    it("requests the manual environment before the first crawl", async (t) => {
      const root = makeTempDir();
      const install = path.join(root, "2026", "SOFiSTiK 2026");
      fs.mkdirSync(install, { recursive: true });
      fs.writeFileSync(path.join(install, "aqua_1.pdf"), "x");

      // The service is deliberately manual, so a freshly activated tools
      // package has no provider until its first list operation asks for one.
      const ensure = t.mock.method(mainModule, "ensureEnvironment", () => {
        useEnvironment(root);
        return mainModule.environmentProvider;
      });

      await helpList.update();

      assert.ok(ensure.mock.callCount() > 0);
      assert.deepEqual(
        helpList.items.map((item) => item.displayName),
        ["AQUA"],
      );
    });
  });

  describe("example list", () => {
    it("crawls nothing when the installation is missing", async (t) => {
      t.mock.method(mainModule, "getSofPath", () => undefined);

      await mainModule.exampleList.update();

      assert.equal(mainModule.exampleList.items, null);
    });

    it("lists the examples under each program directory for the configured language", async (t) => {
      const dir = makeTempDir();
      for (const relative of [
        ["ase.dat", "english", "ase1_beam.dat"],
        ["ase.dat", "deutsch", "ase1_stab.dat"],
        ["aqua.dat", "quer.dat"],
      ]) {
        fs.mkdirSync(path.join(dir, ...relative.slice(0, -1)), { recursive: true });
        fs.writeFileSync(path.join(dir, ...relative), "x");
      }
      t.mock.method(mainModule, "getSofPath", () => dir);
      useLanguage("en");

      await mainModule.exampleList.update();

      // The language directory is dropped from the title; a program that ships
      // no language split keeps its path as it is.
      assert.deepEqual(
        mainModule.exampleList.items.map((item) => [item.prog, item.title]),
        [
          ["ase", "ase1_beam.dat"],
          ["aqua", "quer.dat"],
        ],
      );
    });
  });

  describe("clean commands", () => {
    beforeEach(async () => {
      await lumine.packages.activatePackage("tasks");
    });

    it("builds cleanup levels with explicit recursion", () => {
      const base = mainModule.cleanupPattern({ level: 1 });
      assert.equal(base.startsWith("*{.erg,"), true);
      assert.equal(mainModule.cleanupPattern({ level: 1, recursive: true }), "**/" + base);
      assert.ok(mainModule.cleanupPattern({ level: 3 }).includes(".cdb"));
      assert.ok(mainModule.cleanupPattern({ level: 4 }).includes("_csm.dat"));
      assert.equal(mainModule.cleanupPattern("custom/*.tmp"), "custom/*.tmp");
    });

    it("deletes matching files from the selected folders", async () => {
      const dir = makeTempDir();
      for (const name of ["x.erg", "x.prt", "keep.dat", "keep.cdb"]) {
        fs.writeFileSync(path.join(dir, name), "x");
      }
      const result = await mainModule.cleanByPaths([dir], { level: 1 });
      assert.equal(result.changed.length, 2);
      assert.deepEqual(result.failed, []);
      assert.deepEqual(fs.readdirSync(dir).sort(), ["keep.cdb", "keep.dat"]);
    });

    it("reports partial deletion with collapsed details in the originating window", async (t) => {
      const dir = makeTempDir();
      const blocked = path.join(dir, "model.cdb");
      const removable = path.join(dir, "model.plb");
      fs.writeFileSync(blocked, "x");
      fs.writeFileSync(removable, "x");
      const message = `EBUSY: resource busy or locked, unlink '${blocked}'`;
      const unlink = fs.unlinkSync;
      t.mock.method(fs, "unlinkSync", (file) => {
        if (file === blocked) {
          throw Object.assign(new Error(message), { code: "EBUSY", syscall: "unlink" });
        }
        return unlink(file);
      });
      const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
      const window = lumine.workspace.getMainWindow();
      const operation = mainModule.operation({ window });
      const previousPaths = lumine.project.getPaths();
      try {
        lumine.project.setPaths([dir]);
        const result = await operation.cleanByPaths([dir], { level: 4 });

        assert.deepEqual(result.changed, [removable]);
        assert.deepEqual(result.failed, [
          { path: blocked, phase: "mutation", code: "EBUSY", message, syscall: "unlink" },
        ]);
        assert.deepEqual(fs.readdirSync(dir), ["model.cdb"]);
        assert.deepEqual(
          warning.mock.calls.map((call) => call.arguments),
          [
            [
              "Deleted 1 file. Could not delete 1.",
              {
                detail: "model.cdb — EBUSY: resource busy or locked",
                detailCollapsed: true,
                dismissable: true,
                window,
              },
            ],
          ],
        );
      } finally {
        lumine.project.setPaths(previousPaths);
      }
    });

    it("reports a missing selected folder as a scan failure", async (t) => {
      const missing = path.join(makeTempDir(), "missing");
      const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
      const result = await mainModule.cleanByPaths([missing], { level: 4 });

      assert.deepEqual(result.changed, []);
      assert.equal(result.failed.length, 1);
      assert.equal(result.failed[0]?.path, missing);
      assert.equal(result.failed[0]?.phase, "scan");
      assert.equal(result.failed[0]?.code, "ENOENT");
      assert.deepEqual(
        warning.mock.calls.map((call) => call.arguments),
        [
          [
            "Could not scan 1 selected folder.",
            {
              detail: `${missing} — ENOENT: no such file or directory`,
              detailCollapsed: true,
              dismissable: true,
              window: undefined,
            },
          ],
        ],
      );
    });
  });

  describe("wing fix", () => {
    it("rewrites MSCA statements in .gra files", async () => {
      const dir = makeTempDir();
      const file = path.join(dir, "plot.gra");
      fs.writeFileSync(file, "HEAD test MSCA YES\nAND more\n DB something\n");
      const result = await mainModule.wingFix([dir], "*.gra");
      assert.deepEqual(result.failed, []);
      const content = fs.readFileSync(file, "utf8");
      assert.ok(content.includes("HEAD test\n"));
      assert.ok(content.includes("AND more MSCA NO\n"));
      assert.ok(content.includes("$ DB something\n"));
    });
  });

  it("leaves the original WING file intact if a later transformation fails", async (t) => {
    const dir = makeTempDir(),
      file = path.join(dir, "plot.gra");
    const original = "HEAD test MSCA YES\r\nAND more\r\n DB żółć😀\r\n";
    fs.writeFileSync(file, original);
    const prototype = require("lumine").TextBuffer.prototype;
    const replace = prototype.replaceAllMatches;
    let calls = 0;
    t.mock.method(prototype, "replaceAllMatches", function (...args) {
      if (++calls === 2) throw new Error("Injected final-stage failure");
      return replace.apply(this, args);
    });
    const result = await mainModule.wingFix([dir], "*.gra");
    assert.deepEqual(result.changed, []);
    assert.equal(result.failed[0].message, "Injected final-stage failure");
    assert.equal(fs.readFileSync(file, "utf8"), original);
  });

  describe("current help", () => {
    // Resolve the manual and the destination without opening anything. The
    // file name is asserted exactly: every program manual is lowercase on
    // disk, and matching it must not depend on the filesystem's case-folding.
    function captureViewer(t) {
      const calls = [];
      t.mock.method(mainModule, "getViewer", (filePath, dest, reuse) =>
        calls.push({ fileName: path.basename(filePath), dest, reuse }),
      );
      return calls;
    }

    function installManuals(t, ...names) {
      const dir = makeTempDir();
      for (const name of names) {
        fs.writeFileSync(path.join(dir, name), "x");
      }
      t.mock.method(mainModule, "getSofPath", () => dir);
      return dir;
    }

    async function openBelowProg(prog) {
      const { editor } = await openSofistikEditor(`+prog ${prog}\nhead one\n`);
      editor.setCursorBufferPosition([1, 4]);
      return editor;
    }

    it("prefers the configured language over the other one", async (t) => {
      installManuals(t, "aqua_0.pdf", "aqua_1.pdf");
      const calls = captureViewer(t);
      await openBelowProg("AQUA");

      useLanguage("en");
      await mainModule.currentHelp(1);
      assert.equal(calls.pop().fileName, "aqua_1.pdf");

      useLanguage("de");
      await mainModule.currentHelp(1);
      assert.equal(calls.pop().fileName, "aqua_0.pdf");
    });

    it("prefers an unsuffixed manual over the wrong language", async (t) => {
      installManuals(t, "beam.pdf", "beam_0.pdf");
      const calls = captureViewer(t);
      await openBelowProg("BEAM");
      useLanguage("en");

      await mainModule.currentHelp(1);

      assert.equal(calls.pop().fileName, "beam.pdf");
    });

    it("falls back to the other language when a manual ships in one only", async (t) => {
      // `tunars_0.pdf` has no English counterpart in any installed version, and
      // a German manual for the program is a better answer than none.
      installManuals(t, "tunars_0.pdf");
      const calls = captureViewer(t);
      await openBelowProg("TUNARS");
      useLanguage("en");

      await mainModule.currentHelp(1);

      assert.equal(calls.pop().fileName, "tunars_0.pdf");
    });

    it("resolves a manual when the language setting is absent", async (t) => {
      installManuals(t, "aqua_1.pdf");
      const calls = captureViewer(t);
      await openBelowProg("AQUA");
      useLanguage(undefined);

      await mainModule.currentHelp(1);

      assert.equal(calls.pop().fileName, "aqua_1.pdf");
    });

    it("names the program when no manual exists for it", async (t) => {
      installManuals(t, "aqua_1.pdf");
      captureViewer(t);
      await openBelowProg("DBINFO");
      const before = lumine.notifications.getNotifications().length;

      await mainModule.currentHelp(1);

      const notifications = lumine.notifications.getNotifications();
      assert.equal(notifications.length, before + 1);
      assert.equal(notifications[notifications.length - 1].getType(), "warning");
      assert.ok(notifications[notifications.length - 1].getMessage().includes("DBINFO"));
    });

    it("says why it refused when the cursor is above every PROG block", async (t) => {
      installManuals(t, "aqua_1.pdf");
      const calls = captureViewer(t);
      const { editor } = await openSofistikEditor("head one\n+prog aqua\n");
      editor.setCursorBufferPosition([0, 0]);
      const before = lumine.notifications.getNotifications().length;

      await mainModule.currentHelp(1);

      // The command is in the application menu, which has no enabled state:
      // doing nothing silently leaves the user with no way to tell why.
      assert.ok(calls.length === 0);
      const notifications = lumine.notifications.getNotifications();
      assert.equal(notifications.length, before + 1);
      assert.equal(notifications[notifications.length - 1].getType(), "warning");
    });
  });

  describe("help destinations", () => {
    afterEach(() => {
      mainModule.pdfViewService = null;
    });

    // The command catalogue keys its modules the way the input file writes them —
    // `WING`, not the `wingraf.pdf` its manual is named after.
    function useKeywordContext(commandsByModule) {
      mainModule.dataProvider = {
        forRelease: () => ({
          getModuleCommands: (moduleName) => commandsByModule[moduleName] || [],
        }),
      };
    }

    async function installManualAndEditor(t, text, cursor) {
      const dir = makeTempDir();
      fs.writeFileSync(path.join(dir, "aqua_1.pdf"), "x");
      t.mock.method(mainModule, "getSofPath", () => dir);
      useLanguage("en");
      useKeywordContext({ AQUA: ["NORM", "MAT"] });
      const { editor } = await openSofistikEditor(text);
      editor.setCursorBufferPosition(cursor);
      return dir;
    }

    it("opens the manual at the page containing the command nearest above the cursor", async (t) => {
      await installManualAndEditor(t, "+prog aqua\n  norm en\n  mat 1\n", [2, 6]);
      const calls = [];
      mainModule.owner.consumePdfView({
        open: (filePath, options) => calls.push(options),
      });

      await mainModule.currentHelp(1);

      assert.equal(calls.length, 1);
      assert.equal(calls[0].dest, "MAT");
      assert.equal(calls[0].destinationMode, "page");
    });

    it("requests manual keyword data for the same project year as the installation", async (t) => {
      await installManualAndEditor(t, "@ SOFiSTiK 2022\n+prog aqua\nmat 1\n", [2, 5]);
      const commandsStub = {
        getModuleCommands: () => ["MAT"],
      };
      const forRelease = t.mock.fn(() => commandsStub);
      mainModule.dataProvider = { forRelease };
      t.mock.method(mainModule, "getViewer", () => {});
      await mainModule.currentHelp(1);
      assert.ok(
        forRelease.mock.calls.some((call) => isDeepStrictEqual(call.arguments, ["2026", "en"])),
      );
    });

    it("reports a missing PDF service without falling back to a workspace opener", async (t) => {
      await installManualAndEditor(t, "+prog aqua\n  mat 1\n", [1, 6]);
      mainModule.pdfViewService = null;
      const open = t.mock.method(lumine.workspace, "open", async () => {});
      const activate = t.mock.method(lumine.packages, "activatePackage", () => {});

      await assert.rejects(
        mainModule.currentHelp(1),
        (error) =>
          error instanceof Error && error.message === "The PDF view service is not available.",
      );

      assert.equal(open.mock.callCount(), 0);
      assert.equal(activate.mock.callCount(), 0);
    });

    it("waits for manual opening and propagates a PDF service failure", async (t) => {
      await installManualAndEditor(t, "+prog aqua\n  mat 1\n", [1, 6]);
      const failure = new Error("Cannot read the manual.");
      const open = t.mock.fn(async () => {
        throw failure;
      });
      mainModule.owner.consumePdfView({ open });

      await assert.rejects(mainModule.currentHelp(1), (caught) =>
        isDeepStrictEqual(caught, failure),
      );

      assert.equal(open.mock.callCount(), 1);
      assert.equal(open.mock.calls.at(-1).arguments[1].dest, "MAT");
    });

    it("propagates a PDF service failure when no destination is available", async (t) => {
      await installManualAndEditor(t, "+prog aqua\n  mat 1\n", [1, 6]);
      mainModule.dataProvider = { forRelease: () => ({ getModuleCommands: () => [] }) };
      const failure = new Error("Cannot read the manual.");
      const open = t.mock.fn(async () => {
        throw failure;
      });
      mainModule.owner.consumePdfView({ open });

      await assert.rejects(mainModule.currentHelp(1), (caught) =>
        isDeepStrictEqual(caught, failure),
      );

      assert.equal(open.mock.callCount(), 1);
      assert.equal(open.mock.calls.at(-1).arguments[1].dest, null);
    });

    it("opens without a destination when the dataset lacks the selected module", async (t) => {
      await installManualAndEditor(t, "+prog aqua\n  mat 1\n", [1, 6]);
      const calls = [];
      t.mock.method(mainModule, "getViewer", (filePath, dest) => calls.push({ filePath, dest }));
      mainModule.dataProvider = { forRelease: () => ({ getModuleCommands: () => [] }) };

      await assert.doesNotReject(mainModule.currentHelp(1));

      assert.equal(calls.length, 1);
      assert.equal(calls[0].dest, null);
    });

    it("opens without a destination when the environment has no keyword context", async (t) => {
      await installManualAndEditor(t, "+prog aqua\n  mat 1\n", [1, 6]);
      const calls = [];
      t.mock.method(mainModule, "getViewer", (filePath, dest) => calls.push({ filePath, dest }));
      mainModule.dataProvider = { forRelease: () => null };

      await assert.doesNotReject(mainModule.currentHelp(1));

      assert.equal(calls.length, 1);
      assert.equal(calls[0].dest, null);
    });
  });

  describe("pdf-view service integration", () => {
    afterEach(() => {
      mainModule.pdfViewService = null;
    });

    for (const reuse of [true, false]) {
      it(`${reuse ? "reuses" : "creates"} a tagged help viewer with one PDF service operation`, async (t) => {
        const viewer = {};
        const viewerStub = viewer;
        const open = t.mock.fn(async () => viewerStub);
        mainModule.owner.consumePdfView({ open });
        const workspaceOpen = t.mock.method(lumine.workspace, "open", () => {});

        assert.deepEqual(await mainModule.getViewer("C:\\docs\\aqua.pdf", "LC", reuse), viewer);

        assert.deepEqual(
          open.mock.calls.map((call) => call.arguments),
          [
            [
              "C:\\docs\\aqua.pdf",
              {
                tag: "SOFiSTiK",
                reuse,
                dest: "LC",
                destinationMode: "page",
                split: "right",
                activatePane: false,
                signal: mainModule.abortController.signal,
              },
            ],
          ],
        );
        assert.equal(workspaceOpen.mock.callCount(), 0);
      });
    }

    it("rejects when the PDF service is unavailable", async (t) => {
      mainModule.pdfViewService = null;
      const open = t.mock.method(lumine.workspace, "open", () => {});

      await assert.rejects(
        mainModule.getViewer("C:\\docs\\aqua.pdf", "LC", true),
        (error) =>
          error instanceof Error && error.message === "The PDF view service is not available.",
      );

      assert.equal(open.mock.callCount(), 0);
    });

    it("returns an asynchronous PDF service failure to its caller", async (t) => {
      const failure = new Error("Cannot read the manual.");
      const open = t.mock.fn(async () => {
        throw failure;
      });
      mainModule.owner.consumePdfView({ open });

      await assert.rejects(mainModule.getViewer("C:\\docs\\aqua.pdf", "LC", true), (caught) =>
        isDeepStrictEqual(caught, failure),
      );
      assert.equal(open.mock.callCount(), 1);
    });
  });

  describe("open-external service integration", () => {
    it("registers a handler that dispatches SOFiSTiK file types", async (t) => {
      let handler = null;
      const disposable = mainModule.owner.consumeOpenExternal({
        registerHandler(options) {
          handler = options;
          return { dispose() {} };
        },
      });
      assert.equal(handler.priority, 10);

      t.mock.method(mainModule, "openTeddy", () => {});
      t.mock.method(mainModule, "openWinGRAF", () => {});
      t.mock.method(mainModule, "openAnimator", () => {});
      await handler.openExternal("C:\\proj\\model.dat");
      assert.ok(
        mainModule.openTeddy.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, ["C:\\proj\\model.dat"]),
        ),
      );
      await handler.openExternal("C:\\proj\\plot.gra");
      assert.ok(
        mainModule.openWinGRAF.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, ["C:\\proj\\plot.gra"]),
        ),
      );
      await handler.openExternal("C:\\proj\\model.cdb");
      assert.ok(
        mainModule.openAnimator.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, ["C:\\proj\\model.cdb"]),
        ),
      );
      assert.equal(await handler.openExternal("C:\\proj\\other.xyz"), undefined);

      disposable.dispose();
    });
  });

  describe("tree-view service integration", () => {
    it("uses the selected paths for tree commands", (t) => {
      const disposable = mainModule.owner.consumeTreeViewSelection({
        selectedPaths: () => ["C:\\proj\\a.dat", "C:\\proj\\b.dat"],
      });
      t.mock.method(mainModule, "openTeddy", () => {});
      mainModule.openTreePaths("openTeddy", { parameters: ["-0"] });
      assert.equal(mainModule.openTeddy.mock.callCount(), 2);
      disposable.dispose();
      assert.equal(mainModule.treeView, null);
      assert.equal(mainModule.openTreePaths("openTeddy"), undefined);
    });
  });
});

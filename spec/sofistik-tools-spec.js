const path = require("path");
const fs = require("fs");
const os = require("os");
const { SofistikContextResolver } = require("@lumine-code/sofistik-context");

const LANGUAGE_SOFISTIK_PATH = path.join(__dirname, "..", "..", "language-sofistik");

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
    jasmine.attachToDOM(workspaceElement);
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
        expect(commands).toContain(name);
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
        expect(commands).toContain(name);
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
        expect(commands).toContain(name);
      }
      treeElement.remove();
    });
  });

  describe("program toggling", () => {
    it("toggles all programs", async () => {
      const { editorElement, editor } = await openSofistikEditor("+prog aqua\n-prog ase\ntext\n");
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-all-toggle");
      expect(editor.getText()).toBe("-prog aqua\n+prog ase\ntext\n");
    });

    it("turns all programs on and off", async () => {
      const { editorElement, editor } = await openSofistikEditor("+prog aqua\n-prog ase\n");
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-all-on");
      expect(editor.getText()).toBe("+prog aqua\n+prog ase\n");
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-all-off");
      expect(editor.getText()).toBe("-prog aqua\n-prog ase\n");
    });

    it("toggles programs above and below the cursor", async () => {
      const { editorElement, editor } = await openSofistikEditor("+prog aqua\n\n+prog ase\n");
      editor.setCursorBufferPosition([1, 0]);
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-above-off");
      expect(editor.getText()).toBe("-prog aqua\n\n+prog ase\n");
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-below-off");
      expect(editor.getText()).toBe("-prog aqua\n\n-prog ase\n");
    });

    it("toggles the current program backwards from the cursor", async () => {
      const { editorElement, editor } = await openSofistikEditor("+prog aqua\nhead 1\n");
      editor.setCursorBufferPosition([1, 5]);
      await lumine.commands.dispatch(editorElement, "sofistik-tools:program-current-toggle");
      expect(editor.getText()).toBe("-prog aqua\nhead 1\n");
    });

    it("clears urs tags", async () => {
      const { editorElement, editor } = await openSofistikEditor(
        "+prog aqua urs:12.3\n-prog ase urs:4\n",
      );
      await lumine.commands.dispatch(editorElement, "sofistik-tools:clear-urs-tags");
      expect(editor.getText()).toBe("+prog aqua\n-prog ase\n");
    });
  });

  describe("version resolution", () => {
    it("creates its own resolver without requesting an environment service", () => {
      const request = spyOn(lumine.packages, "requestService");
      mainModule.environmentProvider = null;
      const resolver = mainModule.ensureEnvironment();
      expect(typeof resolver.resolve).toBe("function");
      expect(mainModule.ensureEnvironment()).toBe(resolver);
      expect(request).not.toHaveBeenCalled();
      expect(mainModule.owner.consumeSofistikEnvironment).toBeUndefined();
    });

    it("passes the requested file and any chosen release without a workspace root", () => {
      const asked = [];
      mainModule.environmentProvider = {
        resolve(context) {
          asked.push(context);
          return { version: context.version || "2024" };
        },
      };
      expect(mainModule.getVersion(null, "C:/proj/file.dat", null)).toBe("2024");
      expect(asked[0].filePath).toBe(path.resolve("C:/proj/file.dat"));
      expect(asked[0].projectPath).toBeUndefined();
      expect(asked[0].editor).toBeUndefined();

      mainModule.getVersion("2018", "C:/proj/file.dat", null);
      expect(asked[1].version).toBe("2018");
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
      expect(mainModule.getVersion("Auto", editor.getPath(), editor)).toBe("2026");
      expect(mainModule.getLanguage(editor.getPath(), editor)).toBe("en");
      expect(mainModule.getSofPath(null, editor.getPath(), editor)).toBeUndefined();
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
      expect(mainModule.getVersion(null, filePath)).toBe("2024");
      expect(mainModule.getLanguage(filePath)).toBe("de");
      expect(mainModule.getSofPath(null, filePath)).toBe(installed);
      expect(mainModule.getSofPath("2027", filePath)).toBeUndefined();
    });

    it("resolves the install path for a release the command names", () => {
      const root = makeTempDir();
      const sofPath = path.join(root, "2022", "SOFiSTiK 2022");
      fs.mkdirSync(sofPath, { recursive: true });
      useEnvironment(root, "2026");
      // The service builds the path for the release asked for; there is no
      // second path-building rule here to disagree with it.
      expect(mainModule.getSofPath("2022")).toBe(sofPath);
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
      expect(fs.readFileSync(definition, "utf8")).toBe(
        "SOF_LANGUAGE = DE\r\nSOF_VERSION = 2024\r\nSOF_EDITION = educational\r\nOTHER = value\r\n",
      );
      mainModule.setVersion("Auto", filePath);
      expect(fs.readFileSync(definition, "utf8")).toBe(
        "SOF_LANGUAGE = DE\r\nSOF_EDITION = educational\r\nOTHER = value\r\n",
      );
    });

    it("preserves a UTF-8 BOM without leaving the old first declaration active", () => {
      const projectPath = makeTempDir();
      const definition = path.join(projectPath, "sofistik.def");
      fs.writeFileSync(definition, "\uFEFFSOF_VERSION = 2022\nSOF_EDITION = educational\n");
      const filePath = path.join(projectPath, "model.dat");
      mainModule.setVersion("2024", filePath);
      expect(fs.readFileSync(definition, "utf8")).toBe(
        "\uFEFFSOF_VERSION = 2024\nSOF_EDITION = educational\n",
      );
      const resolver = new SofistikContextResolver({ root: makeTempDir() });
      expect(resolver.resolve({ filePath }).version).toBe("2024");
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
        expect(mainModule.getVersion(null, filePath)).toBe("2026");
        expect(mainModule.getLanguage(filePath)).toBe("en");
        fs.unlinkSync(definition);
        expect(mainModule.getVersion(null, filePath)).toBe("2025");
        expect(mainModule.getLanguage(filePath)).toBe("en");
        mainModule.setVersion("2022", filePath);
        expect(fs.readFileSync(definition, "utf8")).toBe("SOF_VERSION = 2022\n");
        expect(fs.readFileSync(path.join(projectPath, "sofistik.def"), "utf8")).toContain("2024");
      } finally {
        lumine.project.setPaths(previousPaths);
      }
    });

    it("refuses to write a definition for an unsaved source", async () => {
      const editor = await lumine.workspace.open();
      expect(editor.getPath()).toBeUndefined();
      const write = spyOn(fs, "writeFileSync");
      const warning = spyOn(lumine.notifications, "addWarning");
      const readFile = jasmine
        .createSpy("readFile")
        .and.returnValue("SOF_VERSION=2024\nSOF_LANGUAGE=DE\n");
      mainModule.environmentProvider = new SofistikContextResolver({
        root: makeTempDir(),
        readFile,
      });
      mainModule.setVersion("2024");
      expect(write).not.toHaveBeenCalled();
      expect(warning).toHaveBeenCalledWith("Save a file before choosing its SOFiSTiK release.");
      expect(mainModule.environmentContext()).toEqual({ readDefinition: false });
      expect(mainModule.getVersion()).toBeNull();
      expect(mainModule.getLanguage()).toBe("en");
      expect(readFile).not.toHaveBeenCalled();
    });

    it("opens the release and language manual selected beside the source", async () => {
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
      const viewer = spyOn(mainModule, "getViewer");
      const previousPaths = lumine.project.getPaths();
      lumine.project.setPaths([projectPath]);
      try {
        await mainModule.currentHelp(1);
        expect(viewer.calls.mostRecent().args[0]).toBe(path.join(installation, "aqua_0.pdf"));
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
      expect(fs.readFileSync(path.join(directory, "sofistik.def"), "utf8")).toBe(
        "SOF_VERSION = 2024\n",
      );
      expect(mainModule.versionList.selectListHost.isVisible()).toBe(true);
      await list.selectItemById("2025");
      await list.runAction("sofistik-tools:select-version");
      expect(fs.readFileSync(path.join(directory, "sofistik.def"), "utf8")).toBe(
        "SOF_VERSION = 2025\n",
      );
      expect(mainModule.versionList.selectListHost.isVisible()).toBe(true);
      expect(fs.existsSync(path.join(otherDirectory, "sofistik.def"))).toBe(false);
    });

    it("resolves declared child calculations using each child's directory", async () => {
      const directory = makeTempDir();
      fs.mkdirSync(path.join(directory, "children"));
      const child = path.join(directory, "children", "child.dat");
      const source = path.join(directory, "model.dat");
      fs.writeFileSync(child, "+PROG ASE\nEND\n");
      fs.writeFileSync(source, "@ child:children/child.dat\n+PROG AQUA\nEND\n");
      const editor = await lumine.workspace.open(source);
      spyOn(editor, "save").and.resolveTo();
      const requested = [];
      mainModule.environmentProvider = {
        resolve: (context) => {
          requested.push(context.filePath);
          return { version: "2026", language: "en" };
        },
      };
      spyOn(mainModule, "getApplicationPath").and.returnValue(null);
      await mainModule.runCalc("wps");
      expect([...new Set(requested)].sort()).toEqual([source, child].sort());
    });
  });

  describe("installation path resolution", () => {
    it("resolves an existing SOFiSTiK environment", () => {
      const envPath = makeTempDir();
      const sofPath = path.join(envPath, "2026", "SOFiSTiK 2026");
      fs.mkdirSync(sofPath, { recursive: true });
      useEnvironment(envPath);
      expect(mainModule.getSofPath()).toBe(sofPath);
    });

    it("notifies when the environment is missing", () => {
      useEnvironment(path.join(os.tmpdir(), "no-such-sofistik"));
      const before = lumine.notifications.getNotifications().length;
      expect(mainModule.getSofPath()).toBeUndefined();
      const notifications = lumine.notifications.getNotifications();
      expect(notifications.length).toBe(before + 1);
      expect(notifications[notifications.length - 1].getType()).toBe("error");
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
      expect(result).toBeUndefined();
      const notifications = lumine.notifications.getNotifications();
      expect(notifications.length).toBe(before + 1);
      expect(notifications[notifications.length - 1].getType()).toBe("warning");
    });

    it("changes the file extension per tool", () => {
      expect(mainModule.changeExtension("C:\\proj\\model.dat", ".cdb")).toBe("C:\\proj\\model.cdb");
      expect(mainModule.changeExtension("/proj/model.dat", ".plb")).toBe("/proj/model.plb");
      expect(mainModule.changeExtension("/proj.v2/model", ".gra")).toBe("/proj.v2/model.gra");
      expect(mainModule.changeExtension("/proj/model.dat", null)).toBe("/proj/model.dat");
    });

    it("opens WinGRAF through the main process with the project's version and directory", async () => {
      const dir = path.join(makeTempDir(), "project with spaces & symbols");
      fs.mkdirSync(dir);
      const inputPath = path.join(dir, "model.dat");
      const launch = spyOn(lumine.shell, "openApplication").and.resolveTo(4242);

      expect(
        await mainModule.openWinGRAF(inputPath, { version: "2026", parameters: ["-test"] }),
      ).toBe(4242);

      expect(launch).toHaveBeenCalledOnceWith(
        path.join(envPath, "2026", "SOFiSTiK 2026", "wingraf.exe"),
        [path.join(dir, "model.gra"), "-test"],
        { cwd: dir },
      );
    });

    it("reports a failed WinGRAF start and keeps the external request claimed", async () => {
      const graPath = path.join(makeTempDir(), "model.gra");
      spyOn(lumine.shell, "openApplication").and.rejectWith(new Error("Executable not found"));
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
        expect(await handler.openExternal(graPath)).toBe(true);
        expect(warnings.length).toBe(1);
        expect(warnings[0].getType()).toBe("warning");
        expect(warnings[0].getOptions().detail).toContain("Executable not found");
      } finally {
        notificationSubscription.dispose();
        subscription.dispose();
      }
    });

    it("uses the main-process launcher for every SOFiSTiK external file handler", async () => {
      const dir = makeTempDir();
      const launch = spyOn(lumine.shell, "openApplication").and.resolveTo(4242);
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
          expect(await handler.openExternal(filePath)).toBe(4242);
          expect(launch.calls.mostRecent().args).toEqual([
            path.join(envPath, "2026", "SOFiSTiK 2026", executable),
            [filePath],
            { cwd: dir },
          ]);
        }
        expect(launch).toHaveBeenCalledTimes(applications.length);
      } finally {
        subscription.dispose();
      }
    });

    for (const [method, extension, executable] of [
      ["treeOpenReport", ".plb", "ursula.exe"],
      ["treeOpenProtocol", ".prt", null],
    ]) {
      it(`aggregates missing outputs from ${method} and opens the existing output`, async () => {
        const dir = makeTempDir();
        const sources = ["missing-one", "ready", "missing-two"].map((name) =>
          path.join(dir, `${name}.dat`),
        );
        const outputs = sources.map((filePath) => mainModule.changeExtension(filePath, extension));
        fs.writeFileSync(outputs[1], "x");
        spyOn(mainModule, "getTreePaths").and.returnValue(sources);
        const warning = spyOn(lumine.notifications, "addWarning");
        const launch = executable
          ? spyOn(lumine.shell, "openApplication").and.resolveTo(4242)
          : spyOn(lumine.workspace, "open").and.resolveTo(4242);
        const props = { version: "2026", parameters: ["-test"] };

        const results = mainModule.openTreePaths(method[4].toLowerCase() + method.slice(5), props);
        expect(Array.isArray(results)).toBeTrue();
        expect(await Promise.all(results)).toEqual([undefined, 4242, undefined]);
        expect(warning).toHaveBeenCalledOnceWith("Cannot open 2 missing SOFiSTiK files.", {
          detail: [outputs[0], outputs[2]].join("\n"),
          detailCollapsed: true,
        });
        if (executable) {
          expect(launch).toHaveBeenCalledOnceWith(
            path.join(envPath, "2026", "SOFiSTiK 2026", executable),
            [outputs[1], "-test"],
            { cwd: dir },
          );
        } else {
          expect(launch).toHaveBeenCalledOnceWith(outputs[1]);
        }
        expect(props).toEqual({ version: "2026", parameters: ["-test"] });
      });

      it(`counts a missing output only once for different source extensions in ${method}`, () => {
        const dir = makeTempDir();
        const sources = [path.join(dir, "model.dat"), path.join(dir, "model.log")];
        const output = path.join(dir, `model${extension}`);
        spyOn(mainModule, "getTreePaths").and.returnValue(sources);
        const warning = spyOn(lumine.notifications, "addWarning");
        const launch = spyOn(lumine.shell, "openApplication");
        const open = spyOn(lumine.workspace, "open");

        expect(mainModule.openTreePaths(method[4].toLowerCase() + method.slice(5))).toEqual([
          undefined,
          undefined,
        ]);
        expect(warning).toHaveBeenCalledOnceWith("Cannot open 1 missing SOFiSTiK file.", {
          detail: output,
          detailCollapsed: false,
        });
        expect(launch).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
      });
    }

    it("opens every existing report in a tree selection without a success notification", async () => {
      const dir = makeTempDir();
      const sources = [path.join(dir, "first.dat"), path.join(dir, "second.dat")];
      const outputs = sources.map((filePath) => mainModule.changeExtension(filePath, ".plb"));
      for (const filePath of outputs) fs.writeFileSync(filePath, "x");
      spyOn(mainModule, "getTreePaths").and.returnValue(sources);
      const launch = spyOn(lumine.shell, "openApplication").and.resolveTo(4242);
      const before = lumine.notifications.getNotifications().length;

      expect(await Promise.all(mainModule.openTreePaths("openReport"))).toEqual([4242, 4242]);
      expect(launch.calls.allArgs()).toEqual(
        outputs.map((filePath) => [
          path.join(envPath, "2026", "SOFiSTiK 2026", "ursula.exe"),
          [filePath],
          { cwd: dir },
        ]),
      );
      expect(lumine.notifications.getNotifications().length).toBe(before);
    });

    for (const [method, extension] of [
      ["openReport", ".plb"],
      ["openProtocol", ".prt"],
      ["treeOpenReport", ".plb"],
      ["treeOpenProtocol", ".prt"],
    ]) {
      it(`preserves the individual missing-file warning for ${method}`, () => {
        const source = path.join(makeTempDir(), "model.dat");
        const output = mainModule.changeExtension(source, extension);
        spyOn(mainModule, "getTreePaths").and.returnValue([source]);
        const warning = spyOn(lumine.notifications, "addWarning");

        if (method.startsWith("tree"))
          mainModule.openTreePaths(method[4].toLowerCase() + method.slice(5));
        else mainModule[method](source);

        expect(warning).toHaveBeenCalledOnceWith("SOFiSTiK file not found", {
          detail: `Path: ${output}`,
        });
      });
    }

    for (const [method, extension, executable, includeMissingPath] of [
      ["treeOpenWinGRAF", ".gra", "wingraf.exe", true],
      ["treeOpenResultViewer", ".results", "resultviewer.exe", false],
      ["treeOpenSOFiPLUS", ".dwg", "sofiplus_launcher.exe", false],
    ]) {
      it(`keeps the permissive missing-file behavior of ${method} in a batch`, async () => {
        const dir = makeTempDir();
        const sources = [path.join(dir, "first.dat"), path.join(dir, "second.dat")];
        spyOn(mainModule, "getTreePaths").and.returnValue(sources);
        const launch = spyOn(lumine.shell, "openApplication").and.resolveTo(4242);
        const warning = spyOn(lumine.notifications, "addWarning");

        expect(
          await Promise.all(mainModule.openTreePaths(method[4].toLowerCase() + method.slice(5))),
        ).toEqual([4242, 4242]);
        expect(launch.calls.allArgs()).toEqual(
          sources.map((filePath) => [
            path.join(envPath, "2026", "SOFiSTiK 2026", executable),
            includeMissingPath ? [mainModule.changeExtension(filePath, extension)] : [],
            { cwd: dir },
          ]),
        );
        expect(warning).not.toHaveBeenCalled();
      });
    }

    it("preserves environment errors instead of reporting missing outputs for a tree batch", () => {
      const dir = makeTempDir();
      const sources = [path.join(dir, "first.dat"), path.join(dir, "second.dat")];
      useEnvironment(path.join(dir, "unavailable"));
      spyOn(mainModule, "getTreePaths").and.returnValue(sources);
      const warning = spyOn(lumine.notifications, "addWarning");
      const launch = spyOn(lumine.shell, "openApplication");

      expect(mainModule.openTreePaths("openReport")).toEqual([undefined, undefined]);
      expect(warning).toHaveBeenCalledTimes(2);
      expect(warning.calls.allArgs().every(([message]) => message.includes("ursula.exe"))).toBe(
        true,
      );
      expect(launch).not.toHaveBeenCalled();
    });

    it("aggregates database precondition failures with the missing database paths", () => {
      const dir = makeTempDir();
      const sources = [path.join(dir, "first.dat"), path.join(dir, "second.dat")];
      spyOn(mainModule, "getTreePaths").and.returnValue(sources);
      spyOn(mainModule, "openReport").and.callFake((filePath, props) =>
        mainModule.runSOFiSTiK("ursula.exe", ".plb", filePath, props, { existsCDB: true }),
      );
      const warning = spyOn(lumine.notifications, "addWarning");
      const launch = spyOn(lumine.shell, "openApplication");

      expect(mainModule.openTreePaths("openReport")).toEqual([undefined, undefined]);
      expect(warning).toHaveBeenCalledOnceWith("Cannot open 2 missing SOFiSTiK files.", {
        detail: sources.map((filePath) => mainModule.changeExtension(filePath, ".cdb")).join("\n"),
        detailCollapsed: true,
      });
      expect(launch).not.toHaveBeenCalled();
    });
  });

  describe("ripgrep file discovery", () => {
    it("finds top-level files only for slash-free patterns", async () => {
      const dir = makeTempDir();
      fs.writeFileSync(path.join(dir, "a.gra"), "x");
      fs.mkdirSync(path.join(dir, "sub"));
      fs.writeFileSync(path.join(dir, "sub", "b.gra"), "x");
      const files = await require("../lib/ripgrep").findFiles(dir, "*.gra");
      expect(files).toEqual(["a.gra"]);
    });

    it("finds files recursively with **/ patterns and skips .git", async () => {
      const dir = makeTempDir();
      fs.writeFileSync(path.join(dir, "a.gra"), "x");
      fs.mkdirSync(path.join(dir, "sub"));
      fs.writeFileSync(path.join(dir, "sub", "b.gra"), "x");
      fs.writeFileSync(path.join(dir, "sub", "c.txt"), "x");
      fs.mkdirSync(path.join(dir, ".git"));
      fs.writeFileSync(path.join(dir, ".git", "d.gra"), "x");
      const files = await require("../lib/ripgrep").findFiles(dir, "**/*.gra");
      expect(files.sort()).toEqual(["a.gra", path.join("sub", "b.gra")]);
    });

    it("matches the clean filter patterns including wildcard extensions", async () => {
      const dir = makeTempDir();
      for (const name of ["x.erg", "x.prt", "x.$1", "x.#a", "x.cdb", "keep.dat"]) {
        fs.writeFileSync(path.join(dir, name), "x");
      }
      const filter = mainModule.cleanupPattern({ level: 1 });
      const files = await require("../lib/ripgrep").findFiles(dir, filter);
      expect(files.sort()).toEqual(["x.#a", "x.$1", "x.erg", "x.prt"]);
    });

    it("keeps a path containing a newline in one piece", async () => {
      const dir = makeTempDir();
      // A newline is a legal character in a filename on POSIX, and splitting
      // ripgrep's output on one would turn this into two paths that do not
      // exist. Windows forbids it outright, so there is nothing to test there.
      if (process.platform === "win32") return;
      fs.writeFileSync(path.join(dir, "a\nb.gra"), "x");
      const files = await require("../lib/ripgrep").findFiles(dir, "*.gra");
      expect(files).toEqual(["a\nb.gra"]);
    });
  });

  describe("manual list", () => {
    let helpList;

    // The manuals SOFiSTiK actually ships: `_0` German, `_1` English, some
    // with no suffix at all, and some — `tunars`, `thermal_analysis` — that
    // exist in German only, in every installed version.
    function makeInstallation() {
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
      spyOn(mainModule, "getSofPath").and.returnValue(dir);
      return dir;
    }

    beforeEach(() => {
      helpList = mainModule.helpList;
    });

    it("lists the manuals in the installation root, one row per manual", async () => {
      makeInstallation();
      useLanguage("en");

      await helpList.update();

      expect(helpList.items.map((item) => item.displayName)).toEqual([
        "AQUA",
        "BEAM",
        "STAR2",
        "THERMAL_ANALYSIS",
        "TUNARS",
      ]);
      // The English variant where there is a choice, and the German one where
      // it is the only manual published rather than no row at all.
      const byName = new Map(helpList.items.map((item) => [item.displayName, item.fileName]));
      expect(byName.get("AQUA")).toBe("aqua_1.pdf");
      expect(byName.get("STAR2")).toBe("star2_1.pdf");
      expect(byName.get("BEAM")).toBe("beam.pdf");
      expect(byName.get("TUNARS")).toBe("tunars_0.pdf");
      expect(byName.get("THERMAL_ANALYSIS")).toBe("thermal_analysis_0.pdf");
    });

    it("follows the configured language", async () => {
      makeInstallation();
      useLanguage("de");

      await helpList.update();

      const byName = new Map(helpList.items.map((item) => [item.displayName, item.fileName]));
      expect(byName.get("AQUA")).toBe("aqua_0.pdf");
      expect(byName.get("STAR2")).toBe("star2_0.pdf");
      expect(byName.get("BEAM")).toBe("beam.pdf");
    });

    it("recrawls when the language changes and reuses the crawl otherwise", async () => {
      makeInstallation();
      useLanguage("en");
      await helpList.update();
      const first = helpList.items;

      await helpList.update();
      expect(helpList.items).toBe(first);

      useLanguage("de");
      await helpList.update();
      expect(helpList.items).not.toBe(first);
      expect(helpList.items.find((item) => item.displayName === "AQUA").fileName).toBe(
        "aqua_0.pdf",
      );
    });

    it("crawls nothing when the installation is missing", async () => {
      // `getSofPath` reports the missing installation and returns nothing.
      // Crawling anyway would spawn ripgrep with no `cwd` — the editor's own
      // working directory — and list whatever happened to be there.
      spyOn(mainModule, "getSofPath").and.returnValue(undefined);

      await helpList.update();

      expect(helpList.items).toBe(null);
    });

    it("requests the manual environment before the first crawl", async () => {
      const root = makeTempDir();
      const install = path.join(root, "2026", "SOFiSTiK 2026");
      fs.mkdirSync(install, { recursive: true });
      fs.writeFileSync(path.join(install, "aqua_1.pdf"), "x");

      // The service is deliberately manual, so a freshly activated tools
      // package has no provider until its first list operation asks for one.
      const ensure = spyOn(mainModule, "ensureEnvironment").and.callFake(() => {
        useEnvironment(root);
        return mainModule.environmentProvider;
      });

      await helpList.update();

      expect(ensure).toHaveBeenCalled();
      expect(helpList.items.map((item) => item.displayName)).toEqual(["AQUA"]);
    });
  });

  describe("example list", () => {
    it("crawls nothing when the installation is missing", async () => {
      spyOn(mainModule, "getSofPath").and.returnValue(undefined);

      await mainModule.exampleList.update();

      expect(mainModule.exampleList.items).toBe(null);
    });

    it("lists the examples under each program directory for the configured language", async () => {
      const dir = makeTempDir();
      for (const relative of [
        ["ase.dat", "english", "ase1_beam.dat"],
        ["ase.dat", "deutsch", "ase1_stab.dat"],
        ["aqua.dat", "quer.dat"],
      ]) {
        fs.mkdirSync(path.join(dir, ...relative.slice(0, -1)), { recursive: true });
        fs.writeFileSync(path.join(dir, ...relative), "x");
      }
      spyOn(mainModule, "getSofPath").and.returnValue(dir);
      useLanguage("en");

      await mainModule.exampleList.update();

      // The language directory is dropped from the title; a program that ships
      // no language split keeps its path as it is.
      expect(mainModule.exampleList.items.map((item) => [item.prog, item.title])).toEqual([
        ["ase", "ase1_beam.dat"],
        ["aqua", "quer.dat"],
      ]);
    });
  });

  describe("clean commands", () => {
    beforeEach(async () => {
      await lumine.packages.activatePackage("tasks");
    });

    it("builds cleanup levels with explicit recursion", () => {
      const base = mainModule.cleanupPattern({ level: 1 });
      expect(base.startsWith("*{.erg,")).toBe(true);
      expect(mainModule.cleanupPattern({ level: 1, recursive: true })).toBe("**/" + base);
      expect(mainModule.cleanupPattern({ level: 3 })).toContain(".cdb");
      expect(mainModule.cleanupPattern({ level: 4 })).toContain("_csm.dat");
      expect(mainModule.cleanupPattern("custom/*.tmp")).toBe("custom/*.tmp");
    });

    it("deletes matching files from the selected folders", async () => {
      const dir = makeTempDir();
      for (const name of ["x.erg", "x.prt", "keep.dat", "keep.cdb"]) {
        fs.writeFileSync(path.join(dir, name), "x");
      }
      const result = await mainModule.cleanByPaths([dir], { level: 1 });
      expect(result.changed.length).toBe(2);
      expect(result.failed).toEqual([]);
      expect(fs.readdirSync(dir).sort()).toEqual(["keep.cdb", "keep.dat"]);
    });

    it("reports partial deletion with collapsed details in the originating window", async () => {
      const dir = makeTempDir();
      const blocked = path.join(dir, "model.cdb");
      const removable = path.join(dir, "model.plb");
      fs.writeFileSync(blocked, "x");
      fs.writeFileSync(removable, "x");
      const message = `EBUSY: resource busy or locked, unlink '${blocked}'`;
      const unlink = fs.unlinkSync;
      spyOn(fs, "unlinkSync").and.callFake((file) => {
        if (file === blocked) {
          throw Object.assign(new Error(message), { code: "EBUSY", syscall: "unlink" });
        }
        return unlink(file);
      });
      const warning = spyOn(lumine.notifications, "addWarning");
      const window = lumine.workspace.getMainWindow();
      const operation = mainModule.operation({ window });
      const previousPaths = lumine.project.getPaths();
      try {
        lumine.project.setPaths([dir]);
        const result = await operation.cleanByPaths([dir], { level: 4 });

        expect(result.changed).toEqual([removable]);
        expect(result.failed).toEqual([
          { path: blocked, phase: "mutation", code: "EBUSY", message, syscall: "unlink" },
        ]);
        expect(fs.readdirSync(dir)).toEqual(["model.cdb"]);
        expect(warning).toHaveBeenCalledOnceWith("Deleted 1 file. Could not delete 1.", {
          detail: "model.cdb — EBUSY: resource busy or locked",
          detailCollapsed: true,
          dismissable: true,
          window,
        });
      } finally {
        lumine.project.setPaths(previousPaths);
      }
    });

    it("reports a missing selected folder as a scan failure", async () => {
      const missing = path.join(makeTempDir(), "missing");
      const warning = spyOn(lumine.notifications, "addWarning");
      const result = await mainModule.cleanByPaths([missing], { level: 4 });

      expect(result.changed).toEqual([]);
      expect(result.failed.length).toBe(1);
      expect(result.failed[0]?.path).toBe(missing);
      expect(result.failed[0]?.phase).toBe("scan");
      expect(result.failed[0]?.code).toBe("ENOENT");
      expect(warning).toHaveBeenCalledOnceWith("Could not scan 1 selected folder.", {
        detail: `${missing} — ENOENT: no such file or directory`,
        detailCollapsed: true,
        dismissable: true,
        window: undefined,
      });
    });
  });

  describe("wing fix", () => {
    it("rewrites MSCA statements in .gra files", async () => {
      const dir = makeTempDir();
      const file = path.join(dir, "plot.gra");
      fs.writeFileSync(file, "HEAD test MSCA YES\nAND more\n DB something\n");
      const result = await mainModule.wingFix([dir], "*.gra");
      expect(result.failed).toEqual([]);
      const content = fs.readFileSync(file, "utf8");
      expect(content).toContain("HEAD test\n");
      expect(content).toContain("AND more MSCA NO\n");
      expect(content).toContain("$ DB something\n");
    });
  });

  it("leaves the original WING file intact if a later transformation fails", async () => {
    const dir = makeTempDir(),
      file = path.join(dir, "plot.gra");
    const original = "HEAD test MSCA YES\r\nAND more\r\n DB żółć😀\r\n";
    fs.writeFileSync(file, original);
    const prototype = require("lumine").TextBuffer.prototype;
    const replace = prototype.replaceAllMatches;
    let calls = 0;
    spyOn(prototype, "replaceAllMatches").and.callFake(function (...args) {
      if (++calls === 2) throw new Error("Injected final-stage failure");
      return replace.apply(this, args);
    });
    const result = await mainModule.wingFix([dir], "*.gra");
    expect(result.changed).toEqual([]);
    expect(result.failed[0].message).toBe("Injected final-stage failure");
    expect(fs.readFileSync(file, "utf8")).toBe(original);
  });

  describe("current help", () => {
    // Resolve the manual and the destination without opening anything. The
    // file name is asserted exactly: every program manual is lowercase on
    // disk, and matching it must not depend on the filesystem's case-folding.
    function captureViewer() {
      const calls = [];
      spyOn(mainModule, "getViewer").and.callFake((filePath, dest, reuse) =>
        calls.push({ fileName: path.basename(filePath), dest, reuse }),
      );
      return calls;
    }

    function installManuals(...names) {
      const dir = makeTempDir();
      for (const name of names) {
        fs.writeFileSync(path.join(dir, name), "x");
      }
      spyOn(mainModule, "getSofPath").and.returnValue(dir);
      return dir;
    }

    async function openBelowProg(prog) {
      const { editor } = await openSofistikEditor(`+prog ${prog}\nhead one\n`);
      editor.setCursorBufferPosition([1, 4]);
      return editor;
    }

    it("prefers the configured language over the other one", async () => {
      installManuals("aqua_0.pdf", "aqua_1.pdf");
      const calls = captureViewer();
      await openBelowProg("AQUA");

      useLanguage("en");
      await mainModule.currentHelp(1);
      expect(calls.pop().fileName).toBe("aqua_1.pdf");

      useLanguage("de");
      await mainModule.currentHelp(1);
      expect(calls.pop().fileName).toBe("aqua_0.pdf");
    });

    it("prefers an unsuffixed manual over the wrong language", async () => {
      installManuals("beam.pdf", "beam_0.pdf");
      const calls = captureViewer();
      await openBelowProg("BEAM");
      useLanguage("en");

      await mainModule.currentHelp(1);

      expect(calls.pop().fileName).toBe("beam.pdf");
    });

    it("falls back to the other language when a manual ships in one only", async () => {
      // `tunars_0.pdf` has no English counterpart in any installed version, and
      // a German manual for the program is a better answer than none.
      installManuals("tunars_0.pdf");
      const calls = captureViewer();
      await openBelowProg("TUNARS");
      useLanguage("en");

      await mainModule.currentHelp(1);

      expect(calls.pop().fileName).toBe("tunars_0.pdf");
    });

    it("resolves a manual when the language setting is absent", async () => {
      installManuals("aqua_1.pdf");
      const calls = captureViewer();
      await openBelowProg("AQUA");
      useLanguage(undefined);

      await mainModule.currentHelp(1);

      expect(calls.pop().fileName).toBe("aqua_1.pdf");
    });

    it("names the program when no manual exists for it", async () => {
      installManuals("aqua_1.pdf");
      captureViewer();
      await openBelowProg("DBINFO");
      const before = lumine.notifications.getNotifications().length;

      await mainModule.currentHelp(1);

      const notifications = lumine.notifications.getNotifications();
      expect(notifications.length).toBe(before + 1);
      expect(notifications[notifications.length - 1].getType()).toBe("warning");
      expect(notifications[notifications.length - 1].getMessage()).toContain("DBINFO");
    });

    it("says why it refused when the cursor is above every PROG block", async () => {
      installManuals("aqua_1.pdf");
      const calls = captureViewer();
      const { editor } = await openSofistikEditor("head one\n+prog aqua\n");
      editor.setCursorBufferPosition([0, 0]);
      const before = lumine.notifications.getNotifications().length;

      await mainModule.currentHelp(1);

      // The command is in the application menu, which has no enabled state:
      // doing nothing silently leaves the user with no way to tell why.
      expect(calls.length).toBe(0);
      const notifications = lumine.notifications.getNotifications();
      expect(notifications.length).toBe(before + 1);
      expect(notifications[notifications.length - 1].getType()).toBe("warning");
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

    async function installManualAndEditor(text, cursor) {
      const dir = makeTempDir();
      fs.writeFileSync(path.join(dir, "aqua_1.pdf"), "x");
      spyOn(mainModule, "getSofPath").and.returnValue(dir);
      useLanguage("en");
      useKeywordContext({ AQUA: ["NORM", "MAT"] });
      const { editor } = await openSofistikEditor(text);
      editor.setCursorBufferPosition(cursor);
      return dir;
    }

    it("opens the manual at the page containing the command nearest above the cursor", async () => {
      await installManualAndEditor("+prog aqua\n  norm en\n  mat 1\n", [2, 6]);
      const calls = [];
      mainModule.owner.consumePdfView({
        open: (filePath, options) => calls.push(options),
      });

      await mainModule.currentHelp(1);

      expect(calls.length).toBe(1);
      expect(calls[0].dest).toBe("MAT");
      expect(calls[0].destinationMode).toBe("page");
    });

    it("requests manual keyword data for the same project year as the installation", async () => {
      await installManualAndEditor("@ SOFiSTiK 2022\n+prog aqua\nmat 1\n", [2, 5]);
      const forRelease = jasmine.createSpy("forRelease").and.returnValue({
        getModuleCommands: () => ["MAT"],
      });
      mainModule.dataProvider = { forRelease };
      spyOn(mainModule, "getViewer");
      await mainModule.currentHelp(1);
      expect(forRelease).toHaveBeenCalledWith("2026", "en");
    });

    it("reports a missing PDF service without falling back to a workspace opener", async () => {
      await installManualAndEditor("+prog aqua\n  mat 1\n", [1, 6]);
      mainModule.pdfViewService = null;
      const open = spyOn(lumine.workspace, "open").and.resolveTo();
      const activate = spyOn(lumine.packages, "activatePackage");

      await expectAsync(mainModule.currentHelp(1)).toBeRejectedWithError(
        "The PDF view service is not available.",
      );

      expect(open).not.toHaveBeenCalled();
      expect(activate).not.toHaveBeenCalled();
    });

    it("waits for manual opening and propagates a PDF service failure", async () => {
      await installManualAndEditor("+prog aqua\n  mat 1\n", [1, 6]);
      const failure = new Error("Cannot read the manual.");
      const open = jasmine.createSpy("open PDF").and.rejectWith(failure);
      mainModule.owner.consumePdfView({ open });

      await expectAsync(mainModule.currentHelp(1)).toBeRejectedWith(failure);

      expect(open).toHaveBeenCalledTimes(1);
      expect(open.calls.mostRecent().args[1].dest).toBe("MAT");
    });

    it("propagates a PDF service failure when no destination is available", async () => {
      await installManualAndEditor("+prog aqua\n  mat 1\n", [1, 6]);
      mainModule.dataProvider = { forRelease: () => ({ getModuleCommands: () => [] }) };
      const failure = new Error("Cannot read the manual.");
      const open = jasmine.createSpy("open PDF").and.rejectWith(failure);
      mainModule.owner.consumePdfView({ open });

      await expectAsync(mainModule.currentHelp(1)).toBeRejectedWith(failure);

      expect(open).toHaveBeenCalledTimes(1);
      expect(open.calls.mostRecent().args[1].dest).toBe(null);
    });

    it("opens without a destination when the dataset lacks the selected module", async () => {
      await installManualAndEditor("+prog aqua\n  mat 1\n", [1, 6]);
      const calls = [];
      spyOn(mainModule, "getViewer").and.callFake((filePath, dest) =>
        calls.push({ filePath, dest }),
      );
      mainModule.dataProvider = { forRelease: () => ({ getModuleCommands: () => [] }) };

      await expectAsync(mainModule.currentHelp(1)).toBeResolved();

      expect(calls.length).toBe(1);
      expect(calls[0].dest).toBe(null);
    });

    it("opens without a destination when the environment has no keyword context", async () => {
      await installManualAndEditor("+prog aqua\n  mat 1\n", [1, 6]);
      const calls = [];
      spyOn(mainModule, "getViewer").and.callFake((filePath, dest) =>
        calls.push({ filePath, dest }),
      );
      mainModule.dataProvider = { forRelease: () => null };

      await expectAsync(mainModule.currentHelp(1)).toBeResolved();

      expect(calls.length).toBe(1);
      expect(calls[0].dest).toBe(null);
    });
  });

  describe("pdf-view service integration", () => {
    afterEach(() => {
      mainModule.pdfViewService = null;
    });

    for (const reuse of [true, false]) {
      it(`${reuse ? "reuses" : "creates"} a tagged help viewer with one PDF service operation`, async () => {
        const viewer = {};
        const open = jasmine.createSpy("open PDF").and.resolveTo(viewer);
        mainModule.owner.consumePdfView({ open });
        const workspaceOpen = spyOn(lumine.workspace, "open");

        await expectAsync(mainModule.getViewer("C:\\docs\\aqua.pdf", "LC", reuse)).toBeResolvedTo(
          viewer,
        );

        expect(open).toHaveBeenCalledOnceWith("C:\\docs\\aqua.pdf", {
          tag: "SOFiSTiK",
          reuse,
          dest: "LC",
          destinationMode: "page",
          split: "right",
          activatePane: false,
          signal: mainModule.abortController.signal,
        });
        expect(workspaceOpen).not.toHaveBeenCalled();
      });
    }

    it("rejects when the PDF service is unavailable", async () => {
      mainModule.pdfViewService = null;
      const open = spyOn(lumine.workspace, "open");

      await expectAsync(
        mainModule.getViewer("C:\\docs\\aqua.pdf", "LC", true),
      ).toBeRejectedWithError("The PDF view service is not available.");

      expect(open).not.toHaveBeenCalled();
    });

    it("returns an asynchronous PDF service failure to its caller", async () => {
      const failure = new Error("Cannot read the manual.");
      const open = jasmine.createSpy("open PDF").and.rejectWith(failure);
      mainModule.owner.consumePdfView({ open });

      await expectAsync(mainModule.getViewer("C:\\docs\\aqua.pdf", "LC", true)).toBeRejectedWith(
        failure,
      );
      expect(open).toHaveBeenCalledTimes(1);
    });
  });

  describe("open-external service integration", () => {
    it("registers a handler that dispatches SOFiSTiK file types", async () => {
      let handler = null;
      const disposable = mainModule.owner.consumeOpenExternal({
        registerHandler(options) {
          handler = options;
          return { dispose() {} };
        },
      });
      expect(handler.priority).toBe(10);

      spyOn(mainModule, "openTeddy");
      spyOn(mainModule, "openWinGRAF");
      spyOn(mainModule, "openAnimator");
      await handler.openExternal("C:\\proj\\model.dat");
      expect(mainModule.openTeddy).toHaveBeenCalledWith("C:\\proj\\model.dat");
      await handler.openExternal("C:\\proj\\plot.gra");
      expect(mainModule.openWinGRAF).toHaveBeenCalledWith("C:\\proj\\plot.gra");
      await handler.openExternal("C:\\proj\\model.cdb");
      expect(mainModule.openAnimator).toHaveBeenCalledWith("C:\\proj\\model.cdb");
      expect(await handler.openExternal("C:\\proj\\other.xyz")).toBeUndefined();

      disposable.dispose();
    });
  });

  describe("tree-view service integration", () => {
    it("uses the selected paths for tree commands", () => {
      const disposable = mainModule.owner.consumeTreeViewSelection({
        selectedPaths: () => ["C:\\proj\\a.dat", "C:\\proj\\b.dat"],
      });
      spyOn(mainModule, "openTeddy");
      mainModule.openTreePaths("openTeddy", { parameters: ["-0"] });
      expect(mainModule.openTeddy).toHaveBeenCalledTimes(2);
      disposable.dispose();
      expect(mainModule.treeView).toBe(null);
      expect(mainModule.openTreePaths("openTeddy")).toBeUndefined();
    });
  });
});

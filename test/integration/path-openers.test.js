const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { CompositeDisposable } = require("lumine");

describe("SOFiSTiK versioned path openers", () => {
  let main, directory, resolver, registrations, leases, launch;

  beforeEach(async (t) => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-path-openers-"));
    leases = new CompositeDisposable();
    main = (await lumine.packages.activatePackage("sofistik-tools")).mainModule;
    main.pathOpeners?.dispose();
    main.pathOpeners = null;
    const { SofistikContextResolver } = require("@lumine-code/sofistik-context");
    resolver = new SofistikContextResolver({ root: path.join(directory, "installed") });
    registrations = t.mock.method(lumine.workspace, "addPathOpener");
    launch = t.mock.method(lumine.shell, "openApplication", async () => 4242);
    t.mock.method(lumine.shell, "openPath", async () => "");
    t.mock.method(lumine.application, "openWindow", async () => {});
  });

  afterEach(async () => {
    leases.dispose();
    await lumine.packages.deactivatePackage("launcher");
    await lumine.packages.deactivatePackage("sofistik-tools");
    await lumine.packages.deactivatePackage("open-external");
    await lumine.fileWatchClient.settlePendingTeardown();
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  function install(version, applications = ["animator.exe"]) {
    const installPath = path.join(directory, "installed", version, `SOFiSTiK ${version}`);
    fs.mkdirSync(installPath, { recursive: true });
    for (const name of ["wps.exe", ...applications])
      fs.writeFileSync(path.join(installPath, name), "");
    return installPath;
  }

  function source(extension = ".cdb") {
    const filePath = path.join(directory, `model${extension}`);
    fs.writeFileSync(filePath, "");
    return filePath;
  }

  function register() {
    main.pathOpeners = new (require("../../lib/path-openers"))(main, { resolver });
    return registrations.mock.calls.map((call) => call.arguments).map(([descriptor]) => descriptor);
  }

  function choices(filePath, options = {}) {
    return lumine.workspace
      .getAvailablePathOpeners(filePath, options)
      .filter(({ id }) => id.startsWith("sofistik-tools:"));
  }

  it("lists only installed releases and executable applications without loading the runtime", () => {
    install("2018", ["animator.exe", "fea_viewer.exe"]);
    install("2020", ["fea_viewer.exe"]);
    install("2026", ["animator.exe", "viewer.exe", "dbinfo_ng.exe"]);
    const incomplete = path.join(directory, "installed", "2025", "SOFiSTiK 2025");
    fs.mkdirSync(incomplete, { recursive: true });
    fs.writeFileSync(path.join(incomplete, "animator.exe"), "");
    register();

    assert.deepEqual(
      choices(source())
        .map(({ label }) => label)
        .toSorted(),
      [
        "Animator 2018",
        "FEA Viewer 2020",
        "Animator 2026",
        "Viewer 2026",
        "DBInfo 2026",
      ].toSorted(),
    );
    assert.equal(main.runtime, null);
  });

  it("offers each native file type and preserves the SOFiPLUS companion-file condition", () => {
    install("2026", [
      "ted.exe",
      "wingraf.exe",
      "ursula.exe",
      "ssd.exe",
      "resultviewer.exe",
      "sofiplus_launcher.exe",
    ]);
    register();
    for (const [extension, labels] of [
      [".dat", ["Teddy 2026"]],
      [".gra", ["Teddy 2026", "WinGRAF 2026"]],
      [".plb", ["Report Viewer 2026"]],
      [".sofistik", ["SSD 2026"]],
      [".results", ["ResultViewer 2026"]],
    ]) {
      assert.deepEqual(
        choices(source(extension))
          .map(({ label }) => label)
          .toSorted(),
        labels.toSorted(),
      );
    }
    const drawing = path.join(directory, "drawing.dwg");
    fs.writeFileSync(drawing, "");
    assert.deepEqual(choices(drawing), []);
    fs.writeFileSync(path.join(directory, "drawing.dat"), "");
    assert.deepEqual(
      choices(drawing).map(({ label }) => label),
      ["SOFiPLUS 2026"],
    );
    assert.deepEqual(choices(directory, { pathKind: "directory" }), []);
    assert.equal(main.runtime, null);
  });

  it("launches the exact chosen release independently of the file's definition", async (t) => {
    const installPath = install("2024");
    install("2026");
    register();
    const filePath = source();
    fs.writeFileSync(path.join(directory, "sofistik.def"), "SOF_VERSION=2026\n");
    const resolve = t.mock.method(resolver, "resolve", () => {
      throw new Error("A selected release must not be resolved again");
    });

    assert.equal(
      await lumine.workspace.open(filePath, { opener: "sofistik-tools:animator-2024" }),
      undefined,
    );

    assert.deepEqual(
      launch.mock.calls.map((call) => call.arguments),
      [
        [
          path.join(installPath, "animator.exe"),
          [filePath],
          {
            cwd: directory,
          },
        ],
      ],
    );
    assert.equal(resolve.mock.callCount(), 0);
    assert.equal(main.runtime, null);
    assert.equal(
      fs.readFileSync(path.join(directory, "sofistik.def"), "utf8"),
      "SOF_VERSION=2026\n",
    );
  });

  it("keeps real Launcher choices explicit while the open-external service resolves sofistik.def", async () => {
    const automaticInstall = install("2024");
    const explicitInstall = install("2026");
    const descriptors = register();
    const filePath = source();
    fs.writeFileSync(path.join(directory, "sofistik.def"), "SOF_VERSION=2024\n");
    (await main.ensureRuntime()).environmentProvider = resolver;
    lumine.config.set("open-external.flag", true);
    lumine.config.set("open-external.list", ["cdb"]);
    await lumine.packages.activatePackage("open-external");
    await lumine.packages.activatePackage("launcher");
    let launcher, external;
    leases.add(
      lumine.packages.serviceHub.consume("launcher", "^1.0.0", (service) => {
        launcher = service;
      }),
      lumine.packages.serviceHub.consume("open-external", "^1.0.0", (service) => {
        external = service;
      }),
    );
    assert.notEqual(launcher, undefined);
    assert.notEqual(external, undefined);
    const host = await launcher.open({
      path: filePath,
      pane: lumine.workspace.getCenter().getActivePane(),
    });
    const available = host.getModel().getItems();
    const versioned = available.filter(({ id }) => id.startsWith("sofistik-tools:"));
    assert.deepEqual(
      versioned.map(({ label }) => label).toSorted(),
      ["Animator 2024", "Animator 2026"].toSorted(),
    );
    assert.equal(
      versioned.every(
        ({ isDefault, destinations }) =>
          !isDefault && destinations.length === 1 && destinations[0] === "current",
      ),
      true,
    );
    assert.equal(
      descriptors.every((descriptor) => descriptor.isDefaultEligible(filePath) === false),
      true,
    );
    assert.equal(available.find(({ id }) => id === "open-external").isDefault, true);

    await host.getModel().selectItemById("sofistik-tools:animator-2026");
    await host.getModel().confirmSelection();
    assert.deepEqual(
      launch.mock.calls.map((call) => call.arguments),
      [[path.join(explicitInstall, "animator.exe"), [filePath], { cwd: directory }]],
    );

    await external.openExternal(filePath);
    assert.deepEqual(launch.mock.calls.at(-1).arguments, [
      path.join(automaticInstall, "animator.exe"),
      [filePath],
      { cwd: directory },
    ]);
    assert.equal(launch.mock.callCount(), 2);
    assert.equal(lumine.shell.openPath.mock.callCount(), 0);
  });

  it("hides removed executables and refuses a stale selected opener", async () => {
    const installPath = install("2026");
    const [descriptor] = register();
    const filePath = source();
    assert.equal(choices(filePath).length, 1);
    fs.unlinkSync(path.join(installPath, "animator.exe"));
    assert.deepEqual(choices(filePath), []);
    await assert.rejects(
      descriptor.open(filePath),
      (error) => error instanceof Error && /no longer available/.test(error.message),
    );
    assert.equal(launch.mock.callCount(), 0);
    assert.equal(main.runtime, null);
  });

  it("reports a rejected explicit launch in the real Launcher without closing the chooser", async () => {
    const installPath = install("2026");
    register();
    const filePath = source();
    launch.mock.mockImplementation(async () => {
      throw new Error("SOFiSTiK refused to start");
    });
    const launcher = (await lumine.packages.activatePackage("launcher")).mainModule;
    const host = await launcher.open({
      target: lumine.workspace.getElement(),
      detail: { path: filePath },
    });
    await host.getModel().selectItemById("sofistik-tools:animator-2026");

    await assert.rejects(
      host.getModel().confirmSelection(),
      (error) => error instanceof Error && error.message === "SOFiSTiK refused to start",
    );

    assert.equal(host.isDestroyed(), false);
    assert.equal(host.getModel().getStatus().message, "SOFiSTiK refused to start");
    assert.deepEqual(
      launch.mock.calls.map((call) => call.arguments),
      [
        [
          path.join(installPath, "animator.exe"),
          [filePath],
          {
            cwd: directory,
          },
        ],
      ],
    );
    assert.equal(lumine.shell.openPath.mock.callCount(), 0);
  });

  it("keeps a failed automatic external launch claimed and reports its actual error", async (t) => {
    const installPath = install("2026");
    register();
    const filePath = source();
    (await main.ensureRuntime()).environmentProvider = resolver;
    launch.mock.mockImplementation(async () => {
      throw new Error("SOFiSTiK refused to start");
    });
    const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
    const external = (await lumine.packages.activatePackage("open-external")).mainModule;

    await external.provideOpenExternal().openExternal(filePath);

    assert.deepEqual(
      launch.mock.calls.map((call) => call.arguments),
      [
        [
          path.join(installPath, "animator.exe"),
          [filePath],
          {
            cwd: directory,
          },
        ],
      ],
    );
    assert.deepEqual(
      warning.mock.calls.map((call) => call.arguments),
      [
        [
          "Cannot open the SOFiSTiK application",
          {
            detail: `${path.join(installPath, "animator.exe")}\n\nSOFiSTiK refused to start`,
          },
        ],
      ],
    );
    assert.equal(lumine.shell.openPath.mock.callCount(), 0);
  });

  it("removes its registrations and invalidates callbacks when the package unloads", async () => {
    install("2026");
    const [previous] = register();
    const filePath = source();
    await lumine.packages.unloadPackage("sofistik-tools");
    assert.deepEqual(choices(filePath), []);
    assert.equal(previous.canOpen(filePath), false);
    assert.equal(await previous.open(filePath), "");
    main = (await lumine.packages.activatePackage("sofistik-tools")).mainModule;
    main.pathOpeners?.dispose();
    register();
    assert.deepEqual(
      choices(filePath).map(({ id }) => id),
      ["sofistik-tools:animator-2026"],
    );
    assert.equal(launch.mock.callCount(), 0);
  });

  it("replaces the dedicated Animator 2018 command with the installed-release choices", () => {
    const retired = "sofistik-tools:open-animator-2018";
    assert.ok(
      !lumine.commands
        .findCommands({ target: lumine.workspace.getElement() })
        .map(({ name }) => name)
        .includes(retired),
    );
    assert.ok(!JSON.stringify(require("../../menus/main.json")).includes(retired));
    assert.ok(
      !fs.readFileSync(path.join(__dirname, "../../keymaps/main.json"), "utf8").includes(retired),
    );
  });
});

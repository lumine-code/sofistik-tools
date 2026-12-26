const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");

describe("SOFiSTiK path opener discovery ownership", () => {
  let pack, main, directory, discoveryCallback, previousDependencyModules;
  const dependency = path.join(__dirname, "../../node_modules/@lumine-code/sofistik-context");
  const dependencyModules = () =>
    Object.values(require.cache).filter(
      (entry) =>
        typeof entry?.filename === "string" && entry.filename.startsWith(dependency + path.sep),
    );
  beforeEach(async (t) => {
    if (lumine.packages.isPackageLoaded("sofistik-tools"))
      await lumine.packages.unloadPackage("sofistik-tools");
    previousDependencyModules = dependencyModules();
    directory = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-discovery-")),
    );
    const onWillResolve = lumine.workspace.onWillResolvePathOpeners.bind(lumine.workspace);
    t.mock.method(lumine.workspace, "onWillResolvePathOpeners", (callback) => {
      discoveryCallback = callback;
      return onWillResolve(callback);
    });
    pack = await lumine.packages.activatePackage("sofistik-tools");
    main = pack.mainModule;
  });
  afterEach(async () => {
    await lumine.packages.unloadPackage("sofistik-tools");
    await lumine.fileWatchClient.settlePendingTeardown();
    const resolved = fs.realpathSync.native(directory);
    if (
      path.dirname(resolved) !== fs.realpathSync.native(os.tmpdir()) ||
      !path.basename(resolved).startsWith("sofistik-discovery-")
    )
      throw new Error("SOFiSTiK discovery fixture escaped its temporary root");
    await fs.promises.rm(resolved, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  });

  function fixture(t) {
    const currentRequire = createRequire(path.join(pack.path, "package.json"));
    const Openers = currentRequire("./lib/path-openers");
    const { SofistikContextResolver } = currentRequire("@lumine-code/sofistik-context");
    const root = path.join(directory, "installed");
    const install = path.join(root, "2026", "SOFiSTiK 2026");
    fs.mkdirSync(install, { recursive: true });
    for (const name of ["wps.exe", "animator.exe"]) fs.writeFileSync(path.join(install, name), "");
    const resolver = new SofistikContextResolver({ root });
    const discover = t.mock.method(resolver, "getInstalledVersions");
    const factory = () => new Openers(main, { resolver });
    const create = t.mock.method(main, "createPathOpeners", factory);
    return { resolver, discover, create, factory };
  }

  const modelPath = () => path.join(directory, "model.cdb");
  const choices = () =>
    lumine.workspace
      .getAvailablePathOpeners(modelPath(), { pathKind: "file" })
      .filter(({ id }) => id.startsWith("sofistik-tools:"));

  it("keeps the resolver and application registrations absent for unrelated paths and directories", (t) => {
    const modulePath = require.resolve(path.join(pack.path, "lib/path-openers.js"));
    const loaded = () =>
      Object.values(require.cache).filter((entry) => typeof entry?.filename === "string");
    const create = t.mock.method(main, "createPathOpeners");
    assert.equal(
      loaded().some(({ filename }) => filename === modulePath),
      false,
    );
    assert.equal(dependencyModules().length, previousDependencyModules.length);
    for (const entry of dependencyModules())
      assert.equal(previousDependencyModules.includes(entry), true, entry.filename);
    for (const extension of [".js", ".md", ".py"])
      lumine.workspace.getAvailablePathOpeners(path.join(directory, "file" + extension), {
        pathKind: "file",
      });
    lumine.workspace.getAvailablePathOpeners(modelPath(), { pathKind: "directory" });
    assert.equal(create.mock.callCount(), 0);
    assert.equal(main.pathOpeners, null);
    assert.equal(
      loaded().some(({ filename }) => filename === modulePath),
      false,
    );
    assert.equal(dependencyModules().length, previousDependencyModules.length);
    for (const entry of dependencyModules())
      assert.equal(previousDependencyModules.includes(entry), true, entry.filename);
  });

  it("discovers installed choices synchronously once at the first matching query", (t) => {
    const { discover, create } = fixture(t);
    assert.equal(discover.mock.callCount(), 0);
    assert.deepEqual(
      choices().map(({ label }) => label),
      ["Animator 2026"],
    );
    assert.deepEqual(
      choices().map(({ id }) => id),
      ["sofistik-tools:animator-2026"],
    );
    assert.equal(discover.mock.callCount(), 1);
    assert.equal(create.mock.callCount(), 1);
    assert.equal(main.runtime, null);
  });

  it("supports an explicit version ID before any chooser has enumerated the registry", (t) => {
    const { discover } = fixture(t);
    const opener = lumine.workspace.resolvePathOpener(modelPath(), {
      opener: "sofistik-tools:animator-2026",
      pathKind: "file",
    });
    assert.equal(opener.id, "sofistik-tools:animator-2026");
    assert.equal(discover.mock.callCount(), 1);
    assert.equal(main.runtime, null);
  });

  it("does not repeat discovery when a resolver reenters opener enumeration", (t) => {
    const { resolver, create } = fixture(t);
    const resolve = resolver.resolve.bind(resolver);
    t.mock.method(resolver, "resolve", (context) => {
      choices();
      return resolve(context);
    });
    assert.deepEqual(
      choices().map(({ label }) => label),
      ["Animator 2026"],
    );
    assert.equal(create.mock.callCount(), 1);
  });

  it("permits a clean retry after a failed discovery", (t) => {
    const { create, factory } = fixture(t);
    create.mock.mockImplementation(() => {
      throw new Error("SOFiSTiK discovery failed");
    });
    assert.throws(
      () => choices(),
      (error) => error instanceof Error && error.message === "SOFiSTiK discovery failed",
    );
    assert.equal(main.pathOpeners, null);
    create.mock.mockImplementation(factory);
    assert.deepEqual(
      choices().map(({ label }) => label),
      ["Animator 2026"],
    );
    assert.notEqual(main.pathOpeners, null);
  });

  it("retires a registration returned after discovery deactivates its owner", (t) => {
    fixture(t);
    const add = lumine.workspace.addPathOpener.bind(lumine.workspace);
    let returned;
    t.mock.method(lumine.workspace, "addPathOpener", (descriptor) => {
      const lease = add(descriptor);
      returned = t.mock.method(lease, "dispose");
      main.deactivate();
      return lease;
    });
    assert.deepEqual(choices(), []);
    assert.equal(returned.mock.callCount(), 1);
    assert.equal(main.pathOpeners, null);
    assert.equal(main.runtime, null);
  });

  it("does not let an old discovery callback create a later activation's openers", async (t) => {
    const previousCallback = discoveryCallback;
    await lumine.packages.deactivatePackage("sofistik-tools");
    pack = await lumine.packages.activatePackage("sofistik-tools");
    main = pack.mainModule;
    const create = t.mock.method(main, "createPathOpeners");
    previousCallback({ uri: modelPath(), options: { pathKind: "file" } });
    assert.equal(create.mock.callCount(), 0);
    assert.equal(main.pathOpeners, null);
  });
});

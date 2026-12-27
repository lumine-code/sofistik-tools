const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("SOFiSTiK service and command lifetime", () => {
  let main, hub, consumers, providers, extra, external;
  const definitions = [
    ["tree-view.selection", "consumeTreeViewSelection", "treeView", "1.0.0"],
    ["pdf-view", "consumePdfView", "pdfViewService", "2.0.0"],
    ["launcher", "consumeLauncher", "launcherService", "1.0.0"],
  ];
  beforeEach(async (t) => {
    for (const name of ["openPath", "openExternal", "openApplication", "showItemInFolder"])
      t.mock.method(lumine.shell, name, async () => {});
    t.mock.method(lumine.application, "openWindow", async () => {});
    t.mock.method(require("node:child_process"), "spawn", () => {
      throw new Error("External program boundary was not controlled");
    });
    t.mock.method(require("node:child_process"), "execFileSync", () => {
      throw new Error("External executable lookup was not controlled");
    });
    external = (
      await lumine.packages.activatePackage("open-external")
    ).mainModule.provideOpenExternal();
    main = (await lumine.packages.activatePackage("sofistik-tools")).mainModule;
    hub = new lumine.packages.serviceHub.constructor();
    consumers = [];
    providers = [];
    extra = [];
    globalThis.attachToDOM(lumine.workspace.getElement());
  });
  afterEach(async () => {
    for (const lease of extra) lease.dispose();
    for (const lease of consumers) lease.dispose();
    for (const lease of providers) lease.dispose();
    await lumine.packages.deactivatePackage("sofistik-tools");
    await lumine.packages.deactivatePackage("open-external");
  });
  for (const [name, method, field, version] of definitions) {
    it(`keeps shared ${name} payload while one actual Hub edge remains`, () => {
      const first = hub.consume(name, `^${version}`, (payload) => main[method](payload));
      consumers.push(first);
      const payload = {};
      providers.push(hub.provide(name, version, payload));
      consumers.push(hub.consume(name, `^${version}`, (value) => main[method](value)));
      first.dispose();
      assert.equal(main[field], payload);
    });
    it(`restores the last surviving ${name} edge in actual A-B-A order`, () => {
      consumers.push(hub.consume(name, `^${version}`, (payload) => main[method](payload)));
      const a = {},
        b = {};
      providers.push(hub.provide(name, version, a), hub.provide(name, version, b));
      const newest = hub.provide(name, version, a);
      providers.push(newest);
      newest.dispose();
      assert.equal(main[field], b);
    });
    it(`protects the reacquired ${name} generation from an old manual lease`, async () => {
      const payload = {};
      const old = main[method](payload);
      await lumine.packages.deactivatePackage("sofistik-tools");
      main = (await lumine.packages.activatePackage("sofistik-tools")).mainModule;
      providers.push(main[method](payload));
      old.dispose();
      assert.equal(main[field], payload);
    });
  }
  it("captures the live tree selection before the withdrawing provider finishes cleanup", () => {
    const earlier = { selectedPaths: () => ["project"] };
    const latest = { selectedPaths: () => ["retired"] };
    let paths;
    consumers.push(
      hub.consume("tree-view.selection", "^1", (service) => ({
        dispose() {
          if (service === latest) paths = main.treeView?.selectedPaths();
        },
      })),
      hub.consume("tree-view.selection", "^1", main.consumeTreeViewSelection.bind(main)),
    );
    providers.push(hub.provide("tree-view.selection", "1.0.0", earlier));
    hub.provide("tree-view.selection", "1.0.0", latest).dispose();
    assert.deepEqual(paths, ["project"]);
    assert.equal(main.runtime, null);
  });

  it("accepts only the PDF service major declared by the package manifest", () => {
    const versions = require("../../package.json").consumedServices["pdf-view"].versions;
    for (const [range, method] of Object.entries(versions)) {
      consumers.push(hub.consume("pdf-view", range, (payload) => main[method](payload)));
    }
    providers.push(hub.provide("pdf-view", "1.0.0", {}));
    assert.equal(main.pdfViewService, null);

    const current = {};
    providers.push(hub.provide("pdf-view", "2.0.0", current));
    assert.equal(main.pdfViewService, current);
  });
  it("exposes Launcher 1.0.0 to the runtime until the provider is removed", async () => {
    const versions = require("../../package.json").consumedServices.launcher.versions;
    assert.deepEqual(versions, { "^1.0.0": "consumeLauncher" });
    for (const [range, method] of Object.entries(versions)) {
      consumers.push(hub.consume("launcher", range, (payload) => main[method](payload)));
    }
    assert.equal(main.launcherService, null);

    const current = {};
    const provider = hub.provide("launcher", "1.0.0", current);
    providers.push(provider);
    const runtime = await main.ensureRuntime();
    assert.equal(main.launcherService, current);
    assert.equal(runtime.launcherService, current);

    provider.dispose();
    assert.equal(main.launcherService, null);
    assert.equal(runtime.launcherService, null);
  });
  it("never initializes the runtime from a withdrawn external handler", (t) => {
    const load = t.mock.method(main, "ensureRuntime", async () => null);
    let handler;
    const delivery = { live: true };
    const cleanup = t.mock.fn();
    const lease = main.consumeOpenExternal(
      {
        registerHandler(value) {
          handler = value;
          return { dispose: cleanup };
        },
      },
      delivery,
    );
    extra.push(lease);
    delivery.live = false;
    assert.equal(handler.openExternal("example.dat"), undefined);
    lease.dispose();
    assert.equal(load.mock.callCount(), 0);
    assert.equal(cleanup.mock.callCount(), 1);
  });

  it("cancels an unfinished PDF help operation when its runtime is disposed", async (t) => {
    const runtime = await main.ensureRuntime();
    const open = t.mock.fn((filePath, { signal }) => {
      if (!signal) return Promise.reject(new Error("Missing cancellation signal."));
      return new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    providers.push(main.consumePdfView({ open }));
    const activate = t.mock.method(lumine.packages, "activatePackage");
    const workspaceOpen = t.mock.method(lumine.workspace, "open", async () => {});
    const opening = runtime.getViewer("manual.pdf", "LC", true).then(
      () => ({ resolved: true }),
      (error) => ({ error }),
    );

    assert.equal(open.mock.callCount(), 1);
    const signal = open.mock.calls.at(-1).arguments[1].signal;
    assert.equal(signal, runtime.abortController.signal);
    assert.equal(signal?.aborted, false);

    await lumine.packages.deactivatePackage("sofistik-tools");

    assert.equal(runtime.isActive(), false);
    assert.equal(signal?.aborted, true);
    assert.equal((await opening).error, runtime.abortController.signal.reason);
    assert.equal(activate.mock.callCount(), 0);
    assert.equal(workspaceOpen.mock.callCount(), 0);
  });
  it("does not recreate a native help picker from a copied retired Core command handler", async (t) => {
    const runtime = await main.ensureRuntime();
    t.mock.method(runtime, "resolveEnvironment", () => null);
    const create = t.mock.method(lumine.workspace, "addSelectList");
    extra.push(
      lumine.commands.add("lumine-workspace", "sofistik-tools:toggle-help", () =>
        main.deactivate(),
      ),
    );
    await lumine.commands.dispatch(lumine.workspace.getElement(), "sofistik-tools:toggle-help");
    assert.equal(create.mock.callCount(), 0);
  });
  it("does not create a picker after actual tree selection delivery retires the command owner", async (t) => {
    const runtime = await main.ensureRuntime();
    t.mock.method(runtime, "resolveEnvironment", () => null);
    providers.push(
      main.consumeTreeViewSelection({
        selectedPaths: () => {
          main.deactivate();
          return [];
        },
      }),
    );
    const create = t.mock.method(lumine.workspace, "addSelectList");
    await lumine.commands.dispatch(lumine.workspace.getElement(), "sofistik-tools:toggle-help");
    assert.equal(create.mock.callCount(), 0);
  });
  it("retires a manual handler registered through the actual external registry", async () => {
    const lease = main.consumeOpenExternal(external);
    extra.push(lease);
    await lumine.packages.deactivatePackage("sofistik-tools");
    assert.equal(lease.disposed, true);
  });
  it("disposes a real external registration returned after its owner retires", () => {
    let registration;
    const lease = main.consumeOpenExternal({
      registerHandler(options) {
        registration = external.registerHandler(options);
        main.deactivate();
        return registration;
      },
    });
    extra.push(lease);
    assert.equal(registration.disposed, true);
  });
});

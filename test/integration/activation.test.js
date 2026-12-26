const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const PACKAGE_NAME = "sofistik-tools";
const PACKAGE_PATH = path.join(__dirname, "../..");

describe("sofistik-tools bootstrap activation", () => {
  let pack, mainModule, workspaceElement;

  beforeEach(async () => {
    if (lumine.packages.isPackageLoaded(PACKAGE_NAME)) {
      await lumine.packages.unloadPackage(PACKAGE_NAME);
    }
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    pack = await lumine.packages.startPackage(PACKAGE_PATH);
    mainModule = pack.mainModule;
  });

  afterEach(async () => {
    if (lumine.packages.isPackageLoaded(PACKAGE_NAME)) {
      await lumine.packages.unloadPackage(PACKAGE_NAME);
    }
  });

  it("keeps environment, datasets and list models out of bootstrap", () => {
    assert.equal(lumine.packages.getPackageLifecycleState(PACKAGE_NAME), "active");
    assert.equal(mainModule.runtime, null);
    mainModule.provideCodeLens();
    assert.equal(mainModule.runtime, null);
  });

  it("keeps source context, actions and document parsing unloaded during bootstrap", () => {
    mainModule.provideCodeLens();
    for (const filename of ["command-context.js", "program-actions.js", "document-structure.js"]) {
      assert.equal(
        require.cache[require.resolve(path.join(pack.path, "lib", filename))],
        undefined,
        `${filename} should load when a supported source action needs it`,
      );
    }
  });

  it("registers list openers synchronously and keeps cache commands local", () => {
    const commands = lumine.commands
      .findCommands({ target: workspaceElement })
      .map((command) => command.name);

    assert.ok(commands.includes("sofistik-tools:toggle-help"));
    assert.ok(!commands.includes("sofistik-tools:cache-help"));
    assert.ok(commands.includes("sofistik-tools:toggle-examples"));
    assert.ok(!commands.includes("sofistik-tools:cache-examples"));
    assert.ok(commands.includes("sofistik-tools:change-version"));
    assert.ok(!commands.includes("sofistik-tools:program-all-toggle"));
    assert.ok(!commands.includes("sofistik-tools:clean-1"));
  });
  it("dispatches a shared surface command once from an editor nested in a tree", async (t) => {
    const tree = document.createElement("div");
    tree.className = "tree-view";
    const editor = lumine.workspace.buildTextEditor();
    tree.appendChild(editor.element);
    workspaceElement.appendChild(tree);
    const showVersion = t.mock.fn();
    const runtimeStub = {
      operation: () => ({ showVersionFromContext: showVersion }),
    };
    t.mock.method(mainModule, "ensureRuntime", async () => runtimeStub);
    try {
      await lumine.commands.dispatch(editor.element, "sofistik-tools:check-version");
      assert.equal(showVersion.mock.callCount(), 1);
    } finally {
      editor.destroy();
      tree.remove();
    }
  });
  it("keeps source mutations out of read-only editors while retaining read operations", async () => {
    const language = await lumine.packages.activatePackage(
      path.join(__dirname, "../..", "..", "language-sofistik"),
    );
    await language.resourceLoadPromise;
    const editor = lumine.workspace.buildTextEditor();
    editor.setGrammar(lumine.grammars.grammarForScopeName("source.sofistik"));
    editor.setText("+PROG AQUA\nEND\n");
    editor.setReadOnly(true);
    try {
      for (const command of ["program-current-toggle", "program-all-off", "clear-urs-tags"])
        assert.equal(
          lumine.commands.canDispatch(editor.element, `sofistik-tools:${command}`),
          false,
        );
      assert.equal(
        lumine.commands.canDispatch(editor.element, "sofistik-tools:current-help"),
        true,
      );
      assert.equal(
        lumine.commands.canDispatch(editor.element, "sofistik-tools:calculation-wps"),
        true,
      );
      lumine.commands.dispatch(editor.element, "sofistik-tools:program-all-off");
      assert.equal(editor.getText(), "+PROG AQUA\nEND\n");
    } finally {
      editor.destroy();
    }
  });

  for (const { command, property } of [
    { command: "sofistik-tools:toggle-help", property: "helpList" },
    { command: "sofistik-tools:toggle-examples", property: "exampleList" },
    { command: "sofistik-tools:change-version", property: "versionList" },
  ]) {
    it(`materializes only ${property} when ${command} is used and reuses it`, async (t) => {
      if (property !== "versionList") {
        t.mock.method(await mainModule.ensureRuntime(), "getSofPath", () => undefined);
      }

      await lumine.commands.dispatch(workspaceElement, command);

      const requested = mainModule.runtime[property];
      const firstHost = requested.selectListHost;
      assert.notEqual(firstHost, null);
      assert.equal(firstHost.isVisible(), true);
      for (const other of ["helpList", "exampleList", "versionList"]) {
        if (other !== property) assert.equal(mainModule.runtime[other].selectListHost, null);
      }

      await lumine.commands.dispatch(workspaceElement, command);
      assert.equal(requested.selectListHost, firstHost);
      assert.equal(firstHost.isVisible(), false);
    });
  }

  it("does not handle cache commands from the workspace", () => {
    assert.equal(lumine.commands.dispatch(workspaceElement, "sofistik-tools:cache-help"), null);
    assert.equal(lumine.commands.dispatch(workspaceElement, "sofistik-tools:cache-examples"), null);
    assert.equal(mainModule.runtime, null);
  });

  it("deactivates both before and after a list has been materialized", async () => {
    await assert.doesNotReject(lumine.packages.deactivatePackage(PACKAGE_NAME));

    await lumine.packages.activatePackage(PACKAGE_NAME);
    mainModule = pack.mainModule;
    await lumine.commands.dispatch(workspaceElement, "sofistik-tools:change-version");
    const host = mainModule.runtime.versionList.selectListHost;
    const retiredRuntime = mainModule.runtime;

    await assert.doesNotReject(lumine.packages.deactivatePackage(PACKAGE_NAME));
    assert.equal(host.isDestroyed(), true);
    assert.equal(retiredRuntime.versionList.selectListHost, null);
    assert.equal(retiredRuntime.versionList.selectList, null);
  });
});

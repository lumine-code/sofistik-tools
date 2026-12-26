const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("SOFiSTiK example opening actions", () => {
  let runtime, list, directory, item, registrations;

  beforeEach(async (t) => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    const pack = await lumine.packages.activatePackage("sofistik-tools");
    runtime = await pack.mainModule.ensureRuntime();
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-example-actions-"));
    item = {
      fileName: "example.dat",
      filePath: path.join(directory, "example.dat"),
      title: "example.dat",
      prog: "ASE",
      text: "example.dat ASE",
    };
    fs.writeFileSync(item.filePath, "+PROG ASE\nEND\n");
    registrations = [];
    list = runtime.exampleList;
    const examples = [item];
    t.mock.method(list, "loadItems", async () => examples);
    list.ensureSelectList();
    await list.selectListHost.show();
  });

  afterEach(async () => {
    for (const registration of registrations) registration.dispose();
    await lumine.packages.deactivatePackage("sofistik-tools");
    await lumine.workspace.discardEditorWindows();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  function provideLauncher(open) {
    const lease = lumine.packages.serviceHub.provide("launcher", "1.0.0", {
      open,
      create: async () => {},
    });
    registrations.push(lease);
    return lease;
  }

  for (const pending of [false, true]) {
    it(`uses the configured ${pending ? "pending" : "permanent"} default opening`, async (t) => {
      lumine.config.set("core.allowPendingPaneItems", pending);
      const open = t.mock.method(lumine.workspace, "open", async () => {});

      await list.selectList.confirmSelection();

      assert.equal(open.mock.callCount(), 1);
      const [filePath, options] = open.mock.calls.at(-1).arguments;
      assert.equal(filePath, item.filePath);
      assert.equal(options.pane, list.openingPane);
      assert.equal(options.pending, pending);
      assert.equal(options.opener, undefined);
      assert.equal(list.selectListHost.isVisible(), false);
    });
  }

  it("uses a registered default opener", async (t) => {
    const viewer = t.mock.fn(() => {
      const editor = lumine.workspace.buildTextEditor();
      editor.setText("Opened by the example viewer");
      return editor;
    });
    registrations.push(
      lumine.workspace.addPathOpener({
        id: "sofistik-example-viewer",
        label: "Example Viewer",
        pathKinds: ["file"],
        destinations: ["current"],
        canOpen: (uri) => uri === item.filePath,
        open: viewer,
      }),
    );

    await list.selectList.confirmSelection();

    assert.equal(viewer.mock.callCount(), 1);
    assert.equal(list.openingPane.getActiveItem().getText(), "Opened by the example viewer");
  });

  it("passes the selected path and captured pane to Launcher even when Launcher cancels", async (t) => {
    const open = t.mock.fn(async () => undefined);
    provideLauncher(open);
    const pane = list.openingPane;
    pane.splitRight().activate();

    const result = await list.selectList.runAction("sofistik-tools:open-example-with");

    assert.deepEqual(
      open.mock.calls.map((call) => call.arguments),
      [[{ path: item.filePath, pane }]],
    );
    assert.equal(result.status, "success");
    assert.equal(list.selectListHost.isVisible(), false);
  });

  it("passes the captured pane from a detached editor window to Launcher", async (t) => {
    const open = t.mock.fn(async () => {});
    provideLauncher(open);
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    const detachedList = runtime.listsForWindow(extra).exampleList;
    const examples = [item];
    t.mock.method(detachedList, "loadItems", async () => examples);
    await detachedList.ensureSelectList().show();

    await detachedList.selectList.runAction("sofistik-tools:open-example-with");

    assert.deepEqual(
      open.mock.calls.map((call) => call.arguments),
      [
        [
          {
            path: item.filePath,
            pane: extra.getEditorContainer().getActivePane(),
          },
        ],
      ],
    );
  });

  it("uses replacements and reports a missing Launcher service without activating a package", async (t) => {
    await lumine.packages.deactivatePackage("launcher");
    const activate = t.mock.method(lumine.packages, "activatePackage");
    const dispatch = t.mock.method(lumine.commands, "dispatch");
    const first = t.mock.fn(async () => {});
    const replacement = t.mock.fn(async () => {});
    const firstLease = provideLauncher(first);
    const request = { path: item.filePath, pane: list.openingPane };

    await list.performAction("choose-opener", { item });
    const replacementLease = provideLauncher(replacement);
    firstLease.dispose();
    await list.performAction("choose-opener", { item });
    replacementLease.dispose();

    assert.deepEqual(
      first.mock.calls.map((call) => call.arguments),
      [[request]],
    );
    assert.deepEqual(
      replacement.mock.calls.map((call) => call.arguments),
      [[request]],
    );
    await assert.rejects(
      list.performAction("choose-opener", { item }),
      (error) =>
        error instanceof Error && error.message === "The Launcher package is not available.",
    );
    assert.equal(activate.mock.callCount(), 0);
    assert.equal(dispatch.mock.callCount(), 0);
  });

  it("retains the opening pane when another pane becomes active", async (t) => {
    const pane = list.openingPane;
    const other = pane.splitRight();
    other.activate();
    const open = t.mock.method(lumine.workspace, "open", async () => {});

    await list.selectList.runAction("sofistik-tools:open-example");

    assert.equal(open.mock.calls.at(-1).arguments[1].pane, pane);
    assert.equal(
      open.mock.calls.at(-1).arguments[1].pending,
      lumine.config.get("core.allowPendingPaneItems"),
    );
  });

  for (const [command, modifiers] of [
    ["sofistik-tools:open-example-with", { altKey: true }],
    ["sofistik-tools:open-example-external", { ctrlKey: true, altKey: true }],
    ["sofistik-tools:show-example-in-folder", { altKey: true, shiftKey: true }],
  ]) {
    it(`dispatches only ${command} from its row gesture`, async (t) => {
      const run = t.mock.method(list.selectList, "runAction", async () => {});
      const row = list.selectList.getElement().querySelector("li");

      row.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, ...modifiers }));

      assert.equal(run.mock.callCount(), 1);
      assert.equal(run.mock.calls.at(-1).arguments[0], command);
    });
  }

  for (const [command, key, code, modifiers] of [
    ["sofistik-tools:open-example-with", "Enter", "Enter", { altKey: true }],
    ["sofistik-tools:open-example-external", "Enter", "Enter", { ctrlKey: true, altKey: true }],
    ["sofistik-tools:show-example-in-folder", "Enter", "Enter", { altKey: true, shiftKey: true }],
  ]) {
    it(`dispatches ${command} from the query editor's keymap`, async (t) => {
      const action = t.mock.method(list, "performAction", async () => {});
      const target = list.selectList.getQueryEditor().getElement();
      const event = new KeyboardEvent("keydown", {
        key,
        code,
        bubbles: true,
        cancelable: true,
        ...modifiers,
      });
      Object.defineProperty(event, "target", { value: target });

      lumine.keymaps.handleKeyboardEvent(event);
      await conditionPromise(() => action.mock.callCount() === 1);

      assert.equal(action.mock.calls.at(-1).arguments[1].item, item);
      assert.deepEqual(
        lumine.keymaps.findKeyBindings({ target: lumine.workspace.getElement(), command }),
        [],
      );
    });
  }

  for (const modifiers of [{ shiftKey: true }, { ctrlKey: true, shiftKey: true }]) {
    it(`selects another example without opening it on ${modifiers.ctrlKey ? "Ctrl-Shift" : "Shift"} click`, async (t) => {
      const other = { ...item, fileName: "other.dat", title: "other.dat", text: "other.dat ASE" };
      await list.selectList.setItems([item, other]);
      const run = t.mock.method(list.selectList, "runAction", async () => {});
      const rows = list.selectList.getElement().querySelectorAll("li");

      rows[1].dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, ...modifiers }));

      assert.equal(list.selectList.getSelectedItem(), other);
      assert.equal(run.mock.callCount(), 0);
      assert.equal(list.selectListHost.isVisible(), true);
    });
  }

  for (const [mode, opener] of [
    ["external", "open-external"],
    ["reveal", "open-external:show"],
  ]) {
    it(`uses the registered ${opener} action when available`, async (t) => {
      const open = t.mock.method(lumine.workspace, "open", async () => {});
      const availableOpeners = [{ id: opener }];
      t.mock.method(lumine.workspace, "getAvailablePathOpeners", () => availableOpeners);

      await list.performAction(mode, { item });

      assert.equal(open.mock.callCount(), 1);
      const [filePath, options] = open.mock.calls.at(-1).arguments;
      assert.equal(filePath, item.filePath);
      assert.equal(options.opener, opener);
      assert.equal(options.pane, list.openingPane);
      assert.equal(options.pathKind, "file");
    });
  }

  it("keeps retired and aborted example actions from opening files or Launcher", async (t) => {
    const open = t.mock.method(lumine.workspace, "open", async () => {});
    const chooseOpener = t.mock.fn(async () => {});
    provideLauncher(chooseOpener);
    const controller = new AbortController();
    controller.abort();

    for (const mode of ["open", "choose-opener"]) {
      await assert.rejects(
        list.performAction(mode, { item, signal: controller.signal }),
        (
          (expected) => (error) =>
            isDeepStrictEqual(error, expected)
        )(controller.signal.reason),
      );
    }
    await lumine.packages.deactivatePackage("sofistik-tools");
    await list.performAction("open", { item });
    await list.performAction("choose-opener", { item });

    assert.equal(open.mock.callCount(), 0);
    assert.equal(chooseOpener.mock.callCount(), 0);
  });
});

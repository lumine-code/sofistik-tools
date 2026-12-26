const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("SOFiSTiK manual opening actions", () => {
  let list, directory, item, active, owner, open, chooseOpener;

  beforeEach(async (t) => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    const pack = await lumine.packages.activatePackage("sofistik-tools");
    const HelpList = require(path.join(pack.path, "lib", "help-list"));
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-help-actions-"));
    item = {
      fileName: "aqua_1.pdf",
      filePath: path.join(directory, "aqua_1.pdf"),
      displayName: "AQUA",
      suffix: "",
    };
    fs.writeFileSync(item.filePath, "%PDF-1.7\n");
    active = true;
    open = t.mock.fn(async () => null);
    chooseOpener = t.mock.fn(async () => null);
    owner = {
      isActive: () => active,
      pdfViewService: { open, openerId: "manual-pdf" },
      launcherService: { open: chooseOpener },
    };
    list = new HelpList(owner);
    const manuals = [item];
    t.mock.method(list, "loadItems", async () => manuals);
    list.ensureSelectList();
    await list.selectListHost.show();
    await list.selectList.setQuery("aqua:grp 1");
  });

  afterEach(async () => {
    await list.destroy();
    await lumine.packages.deactivatePackage("sofistik-tools");
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  for (const pending of [false, true]) {
    it(`opens the destination's page with ${pending ? "pending" : "permanent"} PDF service opening`, async (t) => {
      lumine.config.set("core.allowPendingPaneItems", pending);
      const workspaceOpen = t.mock.method(lumine.workspace, "open", async () => {});

      await list.selectList.confirmSelection();

      assert.equal(open.mock.callCount(), 1);
      const [filePath, options] = open.mock.calls.at(-1).arguments;
      assert.equal(filePath, item.filePath);
      assert.equal(options.dest, "GRP1");
      assert.equal(options.pane, list.openingPane);
      assert.equal(options.pending, pending);
      assert.equal(options.destinationMode, "page");
      assert.equal(options.activatePane, true);
      assert.equal(workspaceOpen.mock.callCount(), 0);
    });
  }

  it("passes the cancellation signal and returns the viewer after opening finishes", async () => {
    const controller = new AbortController();
    const viewer = {};
    let finish;
    const openingResult = new Promise((resolve) => (finish = resolve));
    open.mock.mockImplementation(() => openingResult);

    const opening = list.performAction(item, "open-in", "grp 1", {
      signal: controller.signal,
    });

    assert.equal(open.mock.calls.at(-1).arguments[1].signal, controller.signal);
    finish(viewer);
    assert.deepEqual(await opening, viewer);
  });

  it("reports the missing PDF service without activating a provider or using a generic opener", async (t) => {
    owner.pdfViewService = null;
    const workspaceOpen = t.mock.method(lumine.workspace, "open", async () => {});
    const activate = t.mock.method(lumine.packages, "activatePackage", () => {});

    await assert.rejects(
      list.performAction(item, "open-in", "grp 1"),
      (error) =>
        error instanceof Error && error.message === "The PDF view service is not available.",
    );

    assert.equal(open.mock.callCount(), 0);
    assert.equal(workspaceOpen.mock.callCount(), 0);
    assert.equal(activate.mock.callCount(), 0);
  });

  it("propagates asynchronous PDF service failures to the action task", async () => {
    const failure = new Error("Cannot open the manual.");
    open.mock.mockImplementation(async () => {
      throw failure;
    });

    await assert.rejects(list.performAction(item, "open-in", "grp 1"), (caught) =>
      isDeepStrictEqual(caught, failure),
    );
    assert.equal(open.mock.callCount(), 1);
  });

  it("hands the named destination and original pane to the Launcher service", async (t) => {
    const pane = list.openingPane;
    pane.splitRight().activate();
    const dispatch = t.mock.method(lumine.commands, "dispatch", () => {});
    const workspaceOpen = t.mock.method(lumine.workspace, "open", async () => {});

    await list.performAction(item, "choose-opener", "grp 1");

    assert.equal(chooseOpener.mock.callCount(), 1);
    const options = chooseOpener.mock.calls.at(-1).arguments[0];
    assert.equal(options.path, item.filePath);
    assert.equal(options.pane, pane);
    assert.equal(options.uriFragment, "nameddest=GRP1");
    assert.equal(options.openerOverrides.length, 1);
    assert.equal(options.openerOverrides[0].id, "manual-pdf");
    assert.deepEqual(options.openerOverrides[0].destinations, ["current"]);
    assert.equal(typeof options.openerOverrides[0].open, "function");
    assert.equal(open.mock.callCount(), 0);
    assert.equal(workspaceOpen.mock.callCount(), 0);
    assert.equal(dispatch.mock.callCount(), 0);
  });

  for (const pending of [false, true]) {
    it(`uses page navigation with the selected Launcher's ${pending ? "pending" : "permanent"} opening options`, async () => {
      const pane = list.openingPane;
      pane.splitRight().activate();
      const controller = new AbortController();
      const viewer = {};
      const viewerStub = viewer;
      open.mock.mockImplementation(async () => viewerStub);
      lumine.config.set("core.allowPendingPaneItems", !pending);
      await list.performAction(item, "choose-opener", "grp 1");
      const options = chooseOpener.mock.calls.at(-1).arguments[0];

      assert.deepEqual(
        await options.openerOverrides[0].open(options.path, {
          pane: options.pane,
          pending,
          signal: controller.signal,
        }),
        viewer,
      );

      assert.deepEqual(
        open.mock.calls.map((call) => call.arguments),
        [
          [
            item.filePath,
            {
              dest: "GRP1",
              destinationMode: "page",
              pane,
              pending,
              signal: controller.signal,
              activatePane: true,
            },
          ],
        ],
      );
    });
  }

  it("propagates a selected PDF service failure without a generic opener fallback", async (t) => {
    const failure = new Error("Cannot open the selected manual.");
    open.mock.mockImplementation(async () => {
      throw failure;
    });
    const workspaceOpen = t.mock.method(lumine.workspace, "open", async () => {});
    chooseOpener.mock.mockImplementation(({ path, pane, openerOverrides }) =>
      openerOverrides[0].open(path, { pane, pending: false }),
    );

    await assert.rejects(list.performAction(item, "choose-opener", "grp 1"), (caught) =>
      isDeepStrictEqual(caught, failure),
    );

    assert.equal(open.mock.callCount(), 1);
    assert.equal(workspaceOpen.mock.callCount(), 0);
  });

  for (const state of ["removed", "replaced", "retired"]) {
    it(`does not use a captured PDF provider or generic opener after it is ${state}`, async (t) => {
      const manualStub = {};
      const replacement = t.mock.fn(async () => manualStub);
      const workspaceOpen = t.mock.method(lumine.workspace, "open", async () => {});
      await list.performAction(item, "choose-opener", "grp 1");
      const options = chooseOpener.mock.calls.at(-1).arguments[0];
      if (state === "removed") owner.pdfViewService = null;
      if (state === "replaced")
        owner.pdfViewService = { open: replacement, openerId: "replacement-pdf" };
      if (state === "retired") active = false;

      assert.deepEqual(
        await options.openerOverrides[0].open(item.filePath, {
          pane: options.pane,
          pending: false,
        }),
        null,
      );

      assert.equal(open.mock.callCount(), 0);
      assert.equal(replacement.mock.callCount(), 0);
      assert.equal(workspaceOpen.mock.callCount(), 0);
    });
  }

  for (const [state, service] of [
    ["null", null],
    ["missing-open", { openerId: "manual-pdf" }],
    ["missing-id", { open: () => {} }],
    ["empty-id", { open: () => {}, openerId: " " }],
  ]) {
    it(`rejects a ${state} PDF service before choosing a help opener`, async (t) => {
      owner.pdfViewService = service;
      const activate = t.mock.method(lumine.packages, "activatePackage", () => {});
      const workspaceOpen = t.mock.method(lumine.workspace, "open", async () => {});

      await assert.rejects(
        list.performAction(item, "choose-opener", "grp 1"),
        (error) =>
          error instanceof Error && error.message === "The PDF view service is not available.",
      );

      assert.equal(chooseOpener.mock.callCount(), 0);
      assert.equal(open.mock.callCount(), 0);
      assert.equal(activate.mock.callCount(), 0);
      assert.equal(workspaceOpen.mock.callCount(), 0);
    });
  }

  it("reports a missing Launcher service without activating or dispatching to a package", async (t) => {
    owner.launcherService = null;
    const activate = t.mock.method(lumine.packages, "activatePackage", () => {});
    const dispatch = t.mock.method(lumine.commands, "dispatch", () => {});

    await assert.rejects(
      list.performAction(item, "choose-opener", "grp 1"),
      (error) =>
        error instanceof Error && error.message === "The Launcher service is not available.",
    );

    assert.equal(open.mock.callCount(), 0);
    assert.equal(activate.mock.callCount(), 0);
    assert.equal(dispatch.mock.callCount(), 0);
  });

  for (const [command, modifiers] of [
    ["sofistik-tools:open-help-with", { altKey: true }],
    ["sofistik-tools:open-ex", { ctrlKey: true, altKey: true }],
    ["sofistik-tools:show-help-in-folder", { altKey: true, shiftKey: true }],
  ]) {
    it(`dispatches only ${command} from its row gesture`, (t) => {
      const run = t.mock.method(list.selectList, "runAction", async () => {});
      const row = list.selectList.getElement().querySelector("li");

      row.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, ...modifiers }));

      assert.equal(run.mock.callCount(), 1);
      assert.equal(run.mock.calls.at(-1).arguments[0], command);
    });
  }

  for (const [command, modifiers] of [
    ["sofistik-tools:open-help-with", { altKey: true }],
    ["sofistik-tools:open-ex", { ctrlKey: true, altKey: true }],
    ["sofistik-tools:show-help-in-folder", { altKey: true, shiftKey: true }],
  ]) {
    it(`dispatches ${command} from its Enter keymap with the parsed query snapshot`, async (t) => {
      let finish;
      const dispatched = new Promise((resolve) => (finish = resolve));
      const action = t.mock.method(list, "performAction", () => finish());
      const target = list.selectList.getQueryEditor().getElement();
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        bubbles: true,
        cancelable: true,
        ...modifiers,
      });
      Object.defineProperty(event, "target", { value: target });

      lumine.keymaps.handleKeyboardEvent(event);
      await dispatched;

      assert.equal(action.mock.callCount(), 1);
      assert.equal(action.mock.calls.at(-1).arguments[0], item);
      assert.equal(action.mock.calls.at(-1).arguments[3].parsedQuery.data.destination, "grp 1");
      assert.deepEqual(
        lumine.keymaps.findKeyBindings({ target: lumine.workspace.getElement(), command }),
        [],
      );
    });
  }

  for (const modifiers of [{ shiftKey: true }, { ctrlKey: true, shiftKey: true }]) {
    it(`selects a manual without opening it on ${modifiers.ctrlKey ? "Ctrl-Shift" : "Shift"} click`, (t) => {
      const run = t.mock.method(list.selectList, "runAction", async () => {});
      const row = list.selectList.getElement().querySelector("li");

      row.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, ...modifiers }));

      assert.equal(list.selectList.getSelectedItem(), item);
      assert.equal(run.mock.callCount(), 0);
      assert.equal(list.selectListHost.isVisible(), true);
    });
  }

  for (const [mode, opener] of [
    ["open-ex", "open-external"],
    ["reveal", "open-external:show"],
  ]) {
    it(`uses the registered ${opener} with the source path and destination`, async (t) => {
      const open = t.mock.method(lumine.workspace, "open", async () => {});
      const availableOpeners = [{ id: opener }];
      t.mock.method(lumine.workspace, "getAvailablePathOpeners", () => availableOpeners);

      await list.performAction(item, mode, "grp 1");

      assert.equal(open.mock.callCount(), 1);
      const [filePath, options] = open.mock.calls.at(-1).arguments;
      assert.equal(filePath, item.filePath);
      assert.equal(options.pane, list.openingPane);
      assert.equal(options.opener, opener);
      assert.equal(options.uriFragment, "nameddest=GRP1");
    });
  }

  it("does not open a manual from a retired package or aborted source action", async () => {
    active = false;
    await list.performAction(item, "open-in", "grp 1");
    active = true;
    const controller = new AbortController();
    controller.abort();

    await assert.rejects(
      list.performAction(item, "open-in", "grp 1", { signal: controller.signal }),
    );

    assert.equal(open.mock.callCount(), 0);
  });
});

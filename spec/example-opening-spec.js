const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("SOFiSTiK example opening actions", () => {
  let runtime, list, directory, item, registrations;

  beforeEach(async () => {
    jasmine.useRealClock();
    jasmine.attachToDOM(lumine.workspace.getElement());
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
    spyOn(list, "loadItems").and.resolveTo([item]);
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
    it(`uses the configured ${pending ? "pending" : "permanent"} default opening`, async () => {
      lumine.config.set("core.allowPendingPaneItems", pending);
      const open = spyOn(lumine.workspace, "open").and.resolveTo();

      await list.selectList.confirmSelection();

      expect(open).toHaveBeenCalledTimes(1);
      const [filePath, options] = open.calls.mostRecent().args;
      expect(filePath).toBe(item.filePath);
      expect(options.pane).toBe(list.openingPane);
      expect(options.pending).toBe(pending);
      expect(options.opener).toBeUndefined();
      expect(list.selectListHost.isVisible()).toBe(false);
    });
  }

  it("uses a registered default opener", async () => {
    const viewer = jasmine.createSpy("example viewer").and.callFake(() => {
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

    expect(viewer).toHaveBeenCalledTimes(1);
    expect(list.openingPane.getActiveItem().getText()).toBe("Opened by the example viewer");
  });

  it("passes the selected path and captured pane to Launcher even when Launcher cancels", async () => {
    const open = jasmine.createSpy("open Launcher").and.resolveTo(undefined);
    provideLauncher(open);
    const pane = list.openingPane;
    pane.splitRight().activate();

    const result = await list.selectList.runAction("sofistik-tools:open-example-with");

    expect(open).toHaveBeenCalledOnceWith({ path: item.filePath, pane });
    expect(result.status).toBe("success");
    expect(list.selectListHost.isVisible()).toBe(false);
  });

  it("passes the captured pane from a detached editor window to Launcher", async () => {
    const open = jasmine.createSpy("open Launcher").and.resolveTo();
    provideLauncher(open);
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    const detachedList = runtime.listsForWindow(extra).exampleList;
    spyOn(detachedList, "loadItems").and.resolveTo([item]);
    await detachedList.ensureSelectList().show();

    await detachedList.selectList.runAction("sofistik-tools:open-example-with");

    expect(open).toHaveBeenCalledOnceWith({
      path: item.filePath,
      pane: extra.getEditorContainer().getActivePane(),
    });
  });

  it("uses replacements and reports a missing Launcher service without activating a package", async () => {
    await lumine.packages.deactivatePackage("launcher");
    const activate = spyOn(lumine.packages, "activatePackage").and.callThrough();
    const dispatch = spyOn(lumine.commands, "dispatch").and.callThrough();
    const first = jasmine.createSpy("first Launcher").and.resolveTo();
    const replacement = jasmine.createSpy("replacement Launcher").and.resolveTo();
    const firstLease = provideLauncher(first);
    const request = { path: item.filePath, pane: list.openingPane };

    await list.performAction("choose-opener", { item });
    const replacementLease = provideLauncher(replacement);
    firstLease.dispose();
    await list.performAction("choose-opener", { item });
    replacementLease.dispose();

    expect(first).toHaveBeenCalledOnceWith(request);
    expect(replacement).toHaveBeenCalledOnceWith(request);
    await expectAsync(list.performAction("choose-opener", { item })).toBeRejectedWithError(
      "The Launcher package is not available.",
    );
    expect(activate).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("retains the opening pane when another pane becomes active", async () => {
    const pane = list.openingPane;
    const other = pane.splitRight();
    other.activate();
    const open = spyOn(lumine.workspace, "open").and.resolveTo();

    await list.selectList.runAction("sofistik-tools:open-example");

    expect(open.calls.mostRecent().args[1].pane).toBe(pane);
    expect(open.calls.mostRecent().args[1].pending).toBe(
      lumine.config.get("core.allowPendingPaneItems"),
    );
  });

  for (const [command, modifiers] of [
    ["sofistik-tools:open-example-with", { altKey: true }],
    ["sofistik-tools:open-example-external", { ctrlKey: true, altKey: true }],
    ["sofistik-tools:show-example-in-folder", { altKey: true, shiftKey: true }],
  ]) {
    it(`dispatches only ${command} from its row gesture`, async () => {
      const run = spyOn(list.selectList, "runAction").and.resolveTo();
      const row = list.selectList.getElement().querySelector("li");

      row.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, ...modifiers }));

      expect(run).toHaveBeenCalledTimes(1);
      expect(run.calls.mostRecent().args[0]).toBe(command);
    });
  }

  for (const [command, key, code, modifiers] of [
    ["sofistik-tools:open-example-with", "Enter", "Enter", { altKey: true }],
    ["sofistik-tools:open-example-external", "Enter", "Enter", { ctrlKey: true, altKey: true }],
    ["sofistik-tools:show-example-in-folder", "Enter", "Enter", { altKey: true, shiftKey: true }],
  ]) {
    it(`dispatches ${command} from the query editor's keymap`, async () => {
      const action = spyOn(list, "performAction").and.resolveTo();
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
      await conditionPromise(() => action.calls.count() === 1);

      expect(action.calls.mostRecent().args[1].item).toBe(item);
      expect(
        lumine.keymaps.findKeyBindings({ target: lumine.workspace.getElement(), command }),
      ).toEqual([]);
    });
  }

  for (const modifiers of [{ shiftKey: true }, { ctrlKey: true, shiftKey: true }]) {
    it(`selects another example without opening it on ${modifiers.ctrlKey ? "Ctrl-Shift" : "Shift"} click`, async () => {
      const other = { ...item, fileName: "other.dat", title: "other.dat", text: "other.dat ASE" };
      await list.selectList.setItems([item, other]);
      const run = spyOn(list.selectList, "runAction").and.resolveTo();
      const rows = list.selectList.getElement().querySelectorAll("li");

      rows[1].dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, ...modifiers }));

      expect(list.selectList.getSelectedItem()).toBe(other);
      expect(run).not.toHaveBeenCalled();
      expect(list.selectListHost.isVisible()).toBe(true);
    });
  }

  for (const [mode, opener] of [
    ["external", "open-external"],
    ["reveal", "open-external:show"],
  ]) {
    it(`uses the registered ${opener} action when available`, async () => {
      const open = spyOn(lumine.workspace, "open").and.resolveTo();
      spyOn(lumine.workspace, "getAvailablePathOpeners").and.returnValue([{ id: opener }]);

      await list.performAction(mode, { item });

      expect(open).toHaveBeenCalledTimes(1);
      const [filePath, options] = open.calls.mostRecent().args;
      expect(filePath).toBe(item.filePath);
      expect(options.opener).toBe(opener);
      expect(options.pane).toBe(list.openingPane);
      expect(options.pathKind).toBe("file");
    });
  }

  it("keeps retired and aborted example actions from opening files or Launcher", async () => {
    const open = spyOn(lumine.workspace, "open").and.resolveTo();
    const chooseOpener = jasmine.createSpy("open Launcher").and.resolveTo();
    provideLauncher(chooseOpener);
    const controller = new AbortController();
    controller.abort();

    for (const mode of ["open", "choose-opener"]) {
      await expectAsync(
        list.performAction(mode, { item, signal: controller.signal }),
      ).toBeRejectedWith(controller.signal.reason);
    }
    await lumine.packages.deactivatePackage("sofistik-tools");
    await list.performAction("open", { item });
    await list.performAction("choose-opener", { item });

    expect(open).not.toHaveBeenCalled();
    expect(chooseOpener).not.toHaveBeenCalled();
  });
});

const path = require("path");
const fs = require("fs");
const os = require("os");

describe("sofistik-tools item actions", () => {
  let mainModule, helpList, sofDir;

  beforeEach(async () => {
    jasmine.attachToDOM(lumine.views.getView(lumine.workspace));
    const pack = await lumine.packages.activatePackage("sofistik-tools");
    mainModule = await pack.mainModule.ensureRuntime();
    helpList = mainModule.helpList;
    helpList.ensureSelectList();
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("sofistik-tools");
    if (sofDir) {
      try {
        // Retries because Windows keeps a directory non-empty until the last handle on a
        // child closes, and `force` swallows only ENOENT.
        fs.rmSync(sofDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      } catch {
        // Windows can refuse to delete busy directories.
      }
      sofDir = null;
    }
  });

  it("shows the destination example only in the empty help query", () => {
    const list = helpList.selectList;
    expect(list.getQuery()).toBe("");
    expect(list.getQueryEditor().getPlaceholderText()).toBe("Example: aqua:grp");
    expect(list.getInfoMessage()).toContain("name:dest");
    expect(list.getInfoMessage()).not.toContain("aqua:grp");
  });

  it("derives its actions from the command registrations and the keymap", async () => {
    const item = { fileName: "aqua_1.pdf", displayName: "AQUA", suffix: "" };
    helpList.items = [item];
    await helpList.selectListHost.show();
    helpList.selectList.setItems([item]);
    const actions = helpList.selectList.getAvailableActions();
    const byCommand = new Map(actions.map((action) => [action.command, action]));

    expect([...byCommand.keys()].sort()).toEqual([
      "select-list:toggle-keep-open",
      "sofistik-tools:cache-help",
      "sofistik-tools:open-ex",
      "sofistik-tools:open-help-with",
      "sofistik-tools:open-in",
      "sofistik-tools:show-help-in-folder",
    ]);

    const openIn = byCommand.get("sofistik-tools:open-in");
    expect(openIn.name).toBe("Open In");
    expect(openIn.description).toBe("Open the manual in the PDF viewer at the query destination.");
    expect(openIn.primary).toBe(true);
    expect(openIn.context).toBe("item");

    const openEx = byCommand.get("sofistik-tools:open-ex");
    expect(openEx.description).toBe("Open the manual in the system PDF viewer.");
    expect(openEx.keystrokes).toEqual(["ctrl-alt-enter"]);
    expect(openEx.context).toBe("item");

    const cacheHelp = byCommand.get("sofistik-tools:cache-help");
    expect(cacheHelp.description).toBe("Index the manuals again after installing another release.");
    expect(cacheHelp.keystrokes).toEqual(["f5"]);
    expect(cacheHelp.context).toBe("dialog");
    expect(cacheHelp.dispatch).toBe("local");

    // Chrome and global commands stay out.
    expect(byCommand.has("core:confirm")).toBe(false);
    expect(byCommand.has("select-list:actions")).toBe(false);
    expect(byCommand.has("sofistik-tools:toggle-help")).toBe(false);
  });

  it("keeps list actions available without a selected manual", () => {
    helpList.selectList.setItems([]);

    expect(helpList.selectList.getAvailableActions().map((action) => action.command)).toEqual([
      "sofistik-tools:cache-help",
      "select-list:toggle-keep-open",
    ]);
  });

  it("offers a local rebuild action even when the examples list is empty", async () => {
    const list = mainModule.exampleList;
    list.ensureSelectList();
    spyOn(mainModule, "getSofPath").and.returnValue(undefined);
    await list.selectListHost.show();
    list.selectList.setItems([]);

    const actions = list.selectList.getAvailableActions();
    expect(actions.map((action) => action.command)).toEqual([
      "sofistik-tools:cache-examples",
      "select-list:toggle-keep-open",
    ]);
    expect(actions[0].description).toBe(
      "Index the examples again after installing another release.",
    );
    expect(actions[0].keystrokes).toEqual(["f5"]);
    expect(actions[0].context).toBe("dialog");
    expect(actions[0].dispatch).toBe("local");
  });

  for (const { property, command, files } of [
    {
      property: "helpList",
      command: "sofistik-tools:cache-help",
      files: ["aqua_1.pdf", "ase_1.pdf"],
    },
    {
      property: "exampleList",
      command: "sofistik-tools:cache-examples",
      files: [path.join("aqua.dat", "one.dat"), path.join("ase.dat", "two.dat")],
    },
  ]) {
    it(`rebuilds ${property} in place with its captured installation`, async () => {
      const list = mainModule[property];
      const operation = {
        resolveEnvironment: jasmine.createSpy("resolveEnvironment"),
        getSofPath: () => os.tmpdir(),
        getLanguage: () => "en",
      };
      const scan = spyOn(list.index, "scan").and.resolveTo([files[0]]);
      spyOn(mainModule, "operation").and.throwError("Unexpected new installation context");
      await list.toggle(operation);
      await list.selectList.setQuery("a");
      const selected = list.selectList.getSelectedItem();
      scan.and.resolveTo(files);

      await list.selectList.runAction(command);

      expect(scan).toHaveBeenCalledTimes(2);
      expect(list.items.map((item) => item.fileName).sort()).toEqual([...files].sort());
      expect(list.operation).toBe(operation);
      expect(list.selectListHost.isVisible()).toBe(true);
      expect(list.selectList.getQuery()).toBe("a");
      expect(list.selectList.getSelectedItem().fileName).toBe(selected.fileName);
    });

    it(`uses F5 only inside ${property}'s query editor`, async () => {
      const list = mainModule[property];
      const operation = {
        resolveEnvironment: () => {},
        getSofPath: () => os.tmpdir(),
        getLanguage: () => "en",
      };
      spyOn(list.index, "scan").and.resolveTo([files[0]]);
      await list.toggle(operation);
      const refresh = spyOn(list, "refresh").and.callThrough();
      const target = list.selectList.getQueryEditor().getElement();
      const event = new KeyboardEvent("keydown", {
        key: "F5",
        code: "F5",
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(event, "target", { value: target });

      lumine.keymaps.handleKeyboardEvent(event);

      await conditionPromise(() => !list.selectList.isActionPending(command));
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(list.selectListHost.isVisible()).toBe(true);
      expect(
        lumine.keymaps.findKeyBindings({
          target: lumine.workspace.getElement(),
          command,
        }),
      ).toEqual([]);
    });
  }

  it("passes the parsed destination snapshot to the primary action", async () => {
    sofDir = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-item-actions-"));
    const item = { fileName: "aqua_1.pdf", displayName: "AQUA", suffix: "" };
    item.filePath = path.join(sofDir, item.fileName);
    helpList.items = [item];
    await helpList.selectList.setItems([item]);
    await helpList.selectList.setQuery("aqua:grp 1");
    const open = jasmine.createSpy("open PDF").and.resolveTo(null);
    mainModule.owner.consumePdfView({ open });

    await helpList.selectList.runAction("sofistik-tools:open-in");

    expect(open).toHaveBeenCalledTimes(1);
    const [filePath, options] = open.calls.mostRecent().args;
    expect(filePath).toBe(path.join(sofDir, "aqua_1.pdf"));
    expect(options.dest).toBe("GRP1");
    expect(options.pending).toBe(lumine.config.get("core.allowPendingPaneItems"));
    expect(options.destinationMode).toBe("page");
  });

  it("keeps the parsed destination and original pane for the chosen PDF opener", async () => {
    const item = {
      fileName: "aqua_1.pdf",
      filePath: path.join(os.tmpdir(), "aqua_1.pdf"),
      displayName: "AQUA",
      suffix: "",
    };
    spyOn(helpList, "loadItems").and.resolveTo([item]);
    await helpList.selectListHost.show();
    await helpList.selectList.setQuery("aqua:grp 1");
    const pane = helpList.openingPane;
    const open = jasmine.createSpy("open chosen PDF").and.resolveTo(null);
    const choose = jasmine.createSpy("choose help opener").and.resolveTo(null);
    mainModule.owner.consumePdfView({ open, openerId: "manual-pdf" });
    mainModule.owner.consumeLauncher({ open: choose });

    await helpList.selectList.runAction("sofistik-tools:open-help-with");

    expect(choose).toHaveBeenCalledTimes(1);
    const options = choose.calls.mostRecent().args[0];
    expect(options.path).toBe(item.filePath);
    expect(options.pane).toBe(pane);
    expect(options.uriFragment).toBe("nameddest=GRP1");
    expect(open).not.toHaveBeenCalled();
    pane.splitRight().activate();
    const controller = new AbortController();
    await options.openerOverrides[0].open(item.filePath, {
      pane: options.pane,
      pending: false,
      signal: controller.signal,
    });

    expect(open).toHaveBeenCalledOnceWith(item.filePath, {
      dest: "GRP1",
      destinationMode: "page",
      pane,
      pending: false,
      signal: controller.signal,
      activatePane: true,
    });
  });

  it("shows the actions as a flow step and runs one against the master list", async () => {
    // Showing the list scans the installation directory for PDF manuals.
    sofDir = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-item-actions-"));
    fs.writeFileSync(path.join(sofDir, "aqua_1.pdf"), "");
    spyOn(mainModule, "getSofPath").and.returnValue(sofDir);
    await helpList.update();
    helpList.selectListHost.show();

    await helpList.selectListHost.showActions();

    expect(lumine.workspace.getModalTrail()).toEqual(["SOFiSTiK Help", "Actions"]);

    const spy = spyOn(helpList, "performAction");
    const selected = helpList.selectList.getSelectedItem();
    lumine.workspace.popModal();
    await helpList.selectList.runAction("sofistik-tools:open-ex");

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.calls.mostRecent().args[0]).toBe(selected);
    expect(spy.calls.mostRecent().args[1]).toBe("open-ex");
    expect(helpList.selectListHost.isVisible()).toBeFalsy();
  });
});

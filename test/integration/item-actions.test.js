const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const fs = require("fs");
const os = require("os");

describe("sofistik-tools item actions", () => {
  let mainModule, helpList, sofDir;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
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

  it("leaves the help query empty without an extra instruction line", () => {
    const list = helpList.selectList;
    assert.equal(list.getQuery(), "");
    assert.equal(list.getPlaceholderText(), "");
    assert.equal(list.getInfoMessage(), null);
  });

  it("derives its actions from the command registrations and the keymap", async () => {
    const item = { fileName: "aqua_1.pdf", displayName: "AQUA", suffix: "" };
    helpList.items = [item];
    await helpList.selectListHost.show();
    helpList.selectList.setItems([item]);
    const actions = helpList.selectList.getAvailableActions();
    const byCommand = new Map(actions.map((action) => [action.command, action]));

    assert.deepEqual([...byCommand.keys()].sort(), [
      "select-list:toggle-keep-open",
      "sofistik-tools:cache-help",
      "sofistik-tools:open-ex",
      "sofistik-tools:open-help-with",
      "sofistik-tools:open-in",
      "sofistik-tools:show-help-in-folder",
    ]);

    const openIn = byCommand.get("sofistik-tools:open-in");
    assert.equal(openIn.name, "Open In");
    assert.equal(openIn.description, "Open the manual in the PDF viewer at the query destination.");
    assert.equal(openIn.primary, true);
    assert.equal(openIn.context, "item");

    const openEx = byCommand.get("sofistik-tools:open-ex");
    assert.equal(openEx.description, "Open the manual in the system PDF viewer.");
    assert.deepEqual(openEx.keystrokes, ["ctrl-alt-enter"]);
    assert.equal(openEx.context, "item");

    const cacheHelp = byCommand.get("sofistik-tools:cache-help");
    assert.equal(
      cacheHelp.description,
      "Index the manuals again after installing another release.",
    );
    assert.deepEqual(cacheHelp.keystrokes, ["f5"]);
    assert.equal(cacheHelp.context, "dialog");
    assert.equal(cacheHelp.dispatch, "local");

    // Chrome and global commands stay out.
    assert.equal(byCommand.has("core:confirm"), false);
    assert.equal(byCommand.has("select-list:actions"), false);
    assert.equal(byCommand.has("sofistik-tools:toggle-help"), false);
  });

  it("keeps list actions available without a selected manual", () => {
    helpList.selectList.setItems([]);

    assert.deepEqual(
      helpList.selectList.getAvailableActions().map((action) => action.command),
      ["sofistik-tools:cache-help", "select-list:toggle-keep-open"],
    );
  });

  it("offers a local rebuild action even when the examples list is empty", async (t) => {
    const list = mainModule.exampleList;
    list.ensureSelectList();
    t.mock.method(mainModule, "getSofPath", () => undefined);
    await list.selectListHost.show();
    list.selectList.setItems([]);

    const actions = list.selectList.getAvailableActions();
    assert.deepEqual(
      actions.map((action) => action.command),
      ["sofistik-tools:cache-examples", "select-list:toggle-keep-open"],
    );
    assert.equal(
      actions[0].description,
      "Index the examples again after installing another release.",
    );
    assert.deepEqual(actions[0].keystrokes, ["f5"]);
    assert.equal(actions[0].context, "dialog");
    assert.equal(actions[0].dispatch, "local");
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
    it(`rebuilds ${property} in place with its captured installation`, async (t) => {
      const list = mainModule[property];
      const operation = {
        resolveEnvironment: t.mock.fn(),
        getSofPath: () => os.tmpdir(),
        getLanguage: () => "en",
      };
      const scanResults = [files[0]];
      const scan = t.mock.method(list.index, "scan", async () => scanResults);
      t.mock.method(mainModule, "operation", () => {
        throw new Error("Unexpected new installation context");
      });
      await list.toggle(operation);
      await list.selectList.setQuery("a");
      const selected = list.selectList.getSelectedItem();
      const entriesStub = files;
      scan.mock.mockImplementation(async () => entriesStub);

      await list.selectList.runAction(command);

      assert.equal(scan.mock.callCount(), 2);
      assert.deepEqual(list.items.map((item) => item.fileName).sort(), [...files].sort());
      assert.equal(list.operation, operation);
      assert.equal(list.selectListHost.isVisible(), true);
      assert.equal(list.selectList.getQuery(), "a");
      assert.equal(list.selectList.getSelectedItem().fileName, selected.fileName);
    });

    it(`uses F5 only inside ${property}'s query editor`, async (t) => {
      const list = mainModule[property];
      const operation = {
        resolveEnvironment: () => {},
        getSofPath: () => os.tmpdir(),
        getLanguage: () => "en",
      };
      const scanResults = [files[0]];
      t.mock.method(list.index, "scan", async () => scanResults);
      await list.toggle(operation);
      const refresh = t.mock.method(list, "refresh");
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
      assert.equal(refresh.mock.callCount(), 1);
      assert.equal(list.selectListHost.isVisible(), true);
      assert.deepEqual(
        lumine.keymaps.findKeyBindings({
          target: lumine.workspace.getElement(),
          command,
        }),
        [],
      );
    });
  }

  it("passes the parsed destination snapshot to the primary action", async (t) => {
    sofDir = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-item-actions-"));
    const item = { fileName: "aqua_1.pdf", displayName: "AQUA", suffix: "" };
    item.filePath = path.join(sofDir, item.fileName);
    helpList.items = [item];
    await helpList.selectList.setItems([item]);
    await helpList.selectList.setQuery("aqua:grp 1");
    const open = t.mock.fn(async () => null);
    mainModule.owner.consumePdfView({ open });

    await helpList.selectList.runAction("sofistik-tools:open-in");

    assert.equal(open.mock.callCount(), 1);
    const [filePath, options] = open.mock.calls.at(-1).arguments;
    assert.equal(filePath, path.join(sofDir, "aqua_1.pdf"));
    assert.equal(options.dest, "GRP1");
    assert.equal(options.pending, lumine.config.get("core.allowPendingPaneItems"));
    assert.equal(options.destinationMode, "page");
  });

  it("keeps the parsed destination and original pane for the chosen PDF opener", async (t) => {
    const item = {
      fileName: "aqua_1.pdf",
      filePath: path.join(os.tmpdir(), "aqua_1.pdf"),
      displayName: "AQUA",
      suffix: "",
    };
    const choices = [item];
    t.mock.method(helpList, "loadItems", async () => choices);
    await helpList.selectListHost.show();
    await helpList.selectList.setQuery("aqua:grp 1");
    const pane = helpList.openingPane;
    const open = t.mock.fn(async () => null);
    const choose = t.mock.fn(async () => null);
    mainModule.owner.consumePdfView({ open, openerId: "manual-pdf" });
    mainModule.owner.consumeLauncher({ open: choose });

    await helpList.selectList.runAction("sofistik-tools:open-help-with");

    assert.equal(choose.mock.callCount(), 1);
    const options = choose.mock.calls.at(-1).arguments[0];
    assert.equal(options.path, item.filePath);
    assert.equal(options.pane, pane);
    assert.equal(options.uriFragment, "nameddest=GRP1");
    assert.equal(open.mock.callCount(), 0);
    pane.splitRight().activate();
    const controller = new AbortController();
    await options.openerOverrides[0].open(item.filePath, {
      pane: options.pane,
      pending: false,
      signal: controller.signal,
    });

    assert.deepEqual(
      open.mock.calls.map((call) => call.arguments),
      [
        [
          item.filePath,
          {
            dest: "GRP1",
            destinationMode: "page",
            pane,
            pending: false,
            signal: controller.signal,
            activatePane: true,
          },
        ],
      ],
    );
  });

  it("shows the actions as a flow step and runs one against the master list", async (t) => {
    // Showing the list scans the installation directory for PDF manuals.
    sofDir = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-item-actions-"));
    fs.writeFileSync(path.join(sofDir, "aqua_1.pdf"), "");
    t.mock.method(mainModule, "getSofPath", () => sofDir);
    await helpList.update();
    helpList.selectListHost.show();

    await helpList.selectListHost.showActions();

    assert.deepEqual(lumine.workspace.getModalTrail(), ["SOFiSTiK Help", "Actions"]);

    const spy = t.mock.method(helpList, "performAction", () => {});
    const selected = helpList.selectList.getSelectedItem();
    lumine.workspace.popModal();
    await helpList.selectList.runAction("sofistik-tools:open-ex");

    assert.equal(spy.mock.callCount(), 1);
    assert.equal(spy.mock.calls.at(-1).arguments[0], selected);
    assert.equal(spy.mock.calls.at(-1).arguments[1], "open-ex");
    assert.ok(!helpList.selectListHost.isVisible());
  });
});

const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("SOFiSTiK pickers in editor windows", () => {
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("sofistik-tools");
  });
  afterEach(async () => {
    await lumine.packages.deactivatePackage("sofistik-tools");
    await lumine.workspace.discardEditorWindows();
  });
  it("keeps release choices and file targets in their captured windows", async (t) => {
    const workspace = lumine.workspace;
    await workspace.open();
    const extra = await workspace.openEditorWindow({ show: false });
    const second = workspace.buildTextEditor();
    extra.getEditorContainer().getActivePane().activateItem(second, { activatePane: true });
    const main = lumine.packages.getActivePackage("sofistik-tools").mainModule;
    const runtime = await main.ensureRuntime();
    const local = runtime.versionList;
    const remote = runtime.listsForWindow(extra).versionList;
    const item = { version: "2026", filePath: "captured.def" };
    const localChoices = [item];
    t.mock.method(local, "loadItems", () => localChoices);
    const remoteChoices = [item];
    t.mock.method(remote, "loadItems", () => remoteChoices);
    await local.ensureSelectList().show();
    await remote.ensureSelectList().show();
    assert.equal(local.selectListHost.isVisible(), true);
    assert.equal(remote.selectList.getElement().ownerDocument, extra.getDocument());
    await local.selectList.setQuery("local");
    await remote.selectList.setQuery("remote");
    assert.equal(local.selectList.getQuery(), "local");
    assert.equal(runtime.operation({ window: extra, editor: second }).versionList, remote);
    await workspace.attachWindow(extra);
    assert.equal(runtime.windowLists.has(extra), false);
  });
});

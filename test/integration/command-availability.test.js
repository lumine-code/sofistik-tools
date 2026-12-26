const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
describe("SOFiSTiK source command scope", () => {
  let main, editor;
  beforeEach(async () => {
    await lumine.packages.activatePackage(path.resolve(__dirname, "../../../language-sofistik"));
    main = (await lumine.packages.activatePackage("sofistik-tools")).mainModule;
    editor = await lumine.workspace.open();
    globalThis.attachToDOM(lumine.workspace.getElement());
  });
  it("only advertises CADINP source changes for a writable CADINP editor", (t) => {
    const target = editor.getElement();
    const command = "sofistik-tools:program-all-toggle";
    assert.equal(lumine.commands.canDispatch(target, command), false);
    editor.setGrammar(lumine.grammars.grammarForScopeName("source.sofistik"));
    target.component.updateSync();
    const load = t.mock.method(main, "ensureRuntime", () => {
      throw new Error("Availability must stay cold");
    });
    const read = t.mock.method(editor, "getText", () => {
      throw new Error("Availability must not scan source");
    });
    assert.equal(lumine.commands.canDispatch(target, command), true);
    editor.setReadOnly(true);
    target.component.updateSync();
    assert.equal(lumine.commands.canDispatch(target, command), false);
    assert.equal(load.mock.callCount(), 0);
    assert.equal(read.mock.callCount(), 0);
  });
});

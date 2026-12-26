const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const TextView = require("../../lib/text-view");

describe("TextView", () => {
  let textView;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("language-text");
  });

  afterEach(async () => {
    textView?.close();
    await textView?.inputDialogHost.destroy();
  });

  it("presents its modal and confirms the selected text", (t) => {
    const selected = t.mock.fn();
    textView = new TextView("*.cdb", true, "icon-search", "Pattern");

    textView.attach(selected);

    assert.equal(textView.miniEditor.element.contains(document.activeElement), true);
    assert.equal(textView.miniEditor.getGrammar().scopeName, "text.plain");

    lumine.commands.dispatch(textView.element, "core:confirm");

    assert.ok(selected.mock.calls.some((call) => isDeepStrictEqual(call.arguments, ["*.cdb"])));
  });

  it("cleans up when its modal panel is destroyed", async () => {
    textView = new TextView("", false, false, "Pattern");
    textView.attach(() => {});

    textView.panel.destroy();
    await textView.inputDialogHost.destroy();

    assert.equal(textView.closed, true);
    assert.equal(textView.panel, null);
    assert.equal(textView.miniEditor.isDestroyed(), true);
  });

  it("keeps an oversized input editable and checks its metadata before confirming", (t) => {
    const selected = t.mock.fn();
    textView = new TextView("x".repeat(65537), false, false, "Pattern");
    textView.attach(selected);
    const originalGetText = textView.miniEditor.getText;
    const read = t.mock.method(textView.miniEditor, "getText", () => {
      throw new Error("Oversized input read");
    });
    lumine.commands.dispatch(textView.element, "core:confirm");
    assert.equal(read.mock.callCount(), 0);
    assert.equal(selected.mock.callCount(), 0);
    assert.notEqual(textView.closed, true);
    assert.equal(textView.inputDialog.getQueryStatus().available, false);
    read.mock.mockImplementation(originalGetText);
    textView.miniEditor.setText("żółć/😀/*.gra");
    lumine.commands.dispatch(textView.element, "core:confirm");
    assert.ok(
      selected.mock.calls.some((call) => isDeepStrictEqual(call.arguments, ["żółć/😀/*.gra"])),
    );
  });

  it("keeps rejected input open and clears its shared error after an edit", async (t) => {
    const selected = t.mock.fn(() => false);
    textView = new TextView("[", false, false, "Pattern");
    textView.attach(selected);
    lumine.commands.dispatch(textView.miniEditor.element, "core:confirm");
    textView.showError("Invalid cleanup pattern");
    assert.notEqual(textView.closed, true);
    assert.equal(textView.inputDialog.getStatus().message, "Invalid cleanup pattern");
    textView.miniEditor.setText("*.cdb");
    assert.equal(textView.inputDialog.getStatus(), null);
    lumine.commands.dispatch(textView.miniEditor.element, "core:cancel");
    await textView.inputDialogHost.destroy();
    assert.equal(textView.closed, true);
    assert.equal(textView.miniEditor.isDestroyed(), true);
  });
});

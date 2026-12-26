const { describe, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { TextBuffer } = require("lumine");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("SOFiSTiK immutable source boundaries", () => {
  let directory;
  const source = (text) => TextBuffer.createTextSnapshot(text);
  const plain = { scopeDescriptorForBufferPosition: () => ({ scopes: [] }) };
  const records = (snapshot, context = plain) =>
    [...require("../../lib/source-structure").scanSourceDirectives(context, snapshot)].filter(
      Boolean,
    );

  afterEach(() => {
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
    directory = null;
  });

  it(
    "scans a line beyond the native string limit without a whole line or document read",
    { timeout: 30000 },
    async (t) => {
      let body = source("x".repeat(32768));
      while (body.canMaterialize()) body = body.replace(body.length, body.length, body);
      const snapshot = source("+PROG AQUA\r\n")
        .replace(12, 12, body)
        .replace(12 + body.length, 12 + body.length, "\r\n+PROG ASE URS:9; +SYS echo\r\n");
      const prototype = Object.getPrototypeOf(snapshot);
      const read = prototype.slice;
      t.mock.method(prototype, "slice", function (start, end) {
        if (end - start > 65536) throw Error("Unbounded source read");
        return read.call(this, start, end);
      });
      t.mock.method(prototype, "toString", () => {
        throw new Error("No whole source");
      });
      t.mock.method(prototype, "lines", () => {
        throw new Error("No whole line");
      });
      const { collect } = require("../../lib/source-traversal");
      const result = await collect(
        require("../../lib/source-structure").scanSourceDirectives(plain, snapshot),
        snapshot,
      );
      assert.deepEqual(
        result.map((record) => [record.kind, record.module, record.row]),
        [
          ["PROG", "AQUA", 0],
          ["PROG", "ASE", 2],
          ["SYS", "echo", 2],
        ],
      );
      assert.deepEqual(result[1].ursRange, [
        [2, 9],
        [2, 15],
      ]);
    },
  );

  it("keeps macro, text, lexical exclusion and nonoverlapping continuation states", () => {
    const text =
      "#DEFINE macro\r\n+PROG HIDDEN\r\n#ENDDEF\r\n<TEXT>\r\n+PROG HIDDEN\r\n</TEXT>\r\nx $$$\r\n+PROG AQUA\r\nTXAB\r\n+PROG HIDDEN\r\nTXEN\r\n+PROG ASE";
    const context = {
      scopeDescriptorForBufferPosition: ([row, column]) => ({
        scopes: row === 6 && column === 2 ? ["string.single"] : [],
      }),
    };
    assert.deepEqual(
      records(source(text), context).map((record) => record.module),
      ["AQUA", "ASE"],
    );
    assert.deepEqual(
      records(source("+PROG AQUA\r+PROG ASE")).map((record) => record.row),
      [0],
    );
  });

  it("checks identifier metadata before copying and cancels a scan inside one long line", async (t) => {
    const snapshot = source("+PROG " + "a".repeat(65537));
    const prototype = Object.getPrototypeOf(snapshot);
    const read = prototype.slice;
    t.mock.method(prototype, "slice", function (start, end) {
      assert.ok(end - start <= 65536);
      return read.call(this, start, end);
    });
    assert.throws(
      () => records(snapshot),
      (error) => error instanceof Error && /metadata budget/.test(error.message),
    );
    const controller = new AbortController();
    const large = source(" ".repeat(2 * 1024 * 1024) + "+PROG AQUA");
    let checks = 0;
    const reading = require("../../lib/source-traversal").collect(
      require("../../lib/source-structure").scanSourceDirectives(plain, large),
      large,
      {
        signal: controller.signal,
        isCurrent: () => {
          if (++checks === 3) controller.abort();
          return true;
        },
      },
    );
    controller.abort();
    assert.equal(await reading, null);
  });

  it("reads only bounded child paths and manual command tokens around arbitrary source lines", async () => {
    const { scanCalculationFiles, scanManualDestination } = require("../../lib/source-metadata");
    const snapshot = source(
      "@ only-children\r\n@ child: żółć/😀.dat\r\n" + "x".repeat(100000) + "; MAT 1; GRP 2\r\n",
    );
    assert.deepEqual([...scanCalculationFiles(snapshot)].filter(Boolean), [
      { onlyChildren: true },
      { child: "żółć/😀.dat" },
    ]);
    assert.deepEqual(
      [
        ...scanManualDestination(
          plain,
          snapshot,
          ["MAT", "GRP"],
          [
            [0, 0],
            [3, 0],
          ],
        ),
      ].filter(Boolean),
      ["GRP"],
    );
    assert.throws(
      () => [...scanCalculationFiles(source("@ child:" + "x".repeat(65537)))],
      (error) => error instanceof Error && /metadata budget/.test(error.message),
    );
    assert.deepEqual(
      [...scanCalculationFiles(source("x\u2028@ child: a.dat\r@ only-children"))].filter(Boolean),
      [{ child: "a.dat" }, { onlyChildren: true }],
    );
  });

  it("yields dense small scans by elapsed time and cancels before publishing partial metadata", async (t) => {
    let now = 0;
    t.mock.method(performance, "now", () => now++);
    const snapshot = source("+PROG AQUA;".repeat(100));
    const controller = new AbortController();
    const result = require("../../lib/source-traversal").collect(
      require("../../lib/source-structure").scanSourceDirectives(plain, snapshot),
      snapshot,
      { signal: controller.signal },
    );
    assert.equal(typeof result.then, "function");
    controller.abort();
    assert.equal(await result, null);
  });

  it("preserves native WING line rules across chunk boundaries and every JavaScript line ending", async () => {
    const { appendMissingScale } = require("../../lib/wing-source");
    const text =
      "AND " +
      "😀x".repeat(12000) +
      "MSCA !\r\nAND " +
      "y".repeat(32763) +
      "\u2028and tail\rAND z\u2029AND end";
    const expected = text.replace(/^AND (.*)(?<!MSCA .*)$/gim, "AND $1 MSCA NO");
    assert.equal((await appendMissingScale(source(text))).toString(), expected);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(appendMissingScale(source(text), { signal: controller.signal }));
  });

  it("rejects oversized definitions before reading and preserves their exact bytes", (t) => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-definition-budget-"));
    const file = path.join(directory, "sofistik.def");
    const { readDefinitionFile, MAX_BYTES } = require("../../lib/definition-file");
    fs.writeFileSync(file, "SOF_VERSION=2026\r\nżółć😀");
    assert.equal(readDefinitionFile(file), "SOF_VERSION=2026\r\nżółć😀");
    fs.truncateSync(file, MAX_BYTES + 1);
    const reading = t.mock.method(fs, "readSync", () => {
      throw new Error("Oversized definition was read");
    });
    assert.throws(
      () => readDefinitionFile(file),
      (error) => error instanceof Error && /1 MiB/.test(error.message),
    );
    assert.equal(reading.mock.callCount(), 0);
    assert.equal(fs.statSync(file).size, MAX_BYTES + 1);
  });
});

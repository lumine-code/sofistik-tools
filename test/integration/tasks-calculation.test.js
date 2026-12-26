const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");
const { editorContext } = require("../../lib/command-context");

describe("SOFiSTiK SPS and Tasks output reservations", () => {
  let directory, source, output, main, editor, runtime, children, service, spawn;

  beforeEach(async (t) => {
    directory = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "sofistik-tasks-")));
    source = path.join(directory, "fixture.dat");
    output = path.join(directory, "fixture.cdb");
    fs.writeFileSync(source, "+PROG AQUA\nEND\n");
    const language = await lumine.packages.activatePackage("language-sofistik");
    await language.resourceLoadPromise;
    await lumine.packages.activatePackage("tasks");
    main = (await lumine.packages.activatePackage("sofistik-tools")).mainModule;
    runtime = await main.ensureRuntime();
    service = main.tasksService;
    editor = await lumine.workspace.open(source);
    lumine.grammars.assignLanguageMode(editor.getBuffer(), "source.sofistik");
    await editor.getBuffer().getLanguageMode().ready;
    children = [];
    const executable = path.join(directory, "sps.exe");
    const nativeSpawn = childProcess.spawn;
    spawn = t.mock.fn(() => {
      const child = new EventEmitter();
      child.kill = () => child.emit("close", null, "SIGTERM");
      children.push(child);
      return child;
    });
    t.mock.method(childProcess, "spawn", (command, ...args) =>
      command === executable ? spawn(command, ...args) : nativeSpawn(command, ...args),
    );
    const environmentStub = { version: 2026 };
    t.mock.method(runtime, "resolveEnvironment", () => environmentStub);
    t.mock.method(runtime, "getApplicationPath", () => executable);
  });

  afterEach(async () => {
    for (const child of children) child.emit("close", 0, null);
    await lumine.packages.deactivatePackage("sofistik-tools");
    await lumine.packages.deactivatePackage("tasks");
    editor.destroy();
    await lumine.fileWatchClient.settlePendingTeardown();
    const owned = fs.realpathSync.native(directory);
    if (
      path.dirname(owned) !== fs.realpathSync.native(os.tmpdir()) ||
      !path.basename(owned).startsWith("sofistik-tasks-")
    )
      throw new Error("Unsafe SOFiSTiK fixture cleanup");
    fs.rmSync(owned, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it("deduplicates SPS and keeps cleanup waiting while the database is being written", async () => {
    const calculate = () => runtime.operation(editorContext(editor)).runCalc("sps");
    let release;
    const hold = service.withOutputLocks(
      [directory],
      () => new Promise((resolve) => (release = resolve)),
    );
    await conditionPromise(() => Boolean(release), "the calculation directory to be held");
    const target = { providerId: "sofistik-tools", filePath: source };
    let job;
    try {
      await calculate();
      job = service.getJob(target);
      if (!job) throw new Error("The captured editor did not submit an SPS job.");
      const date = new Date(Date.now() - 3000);
      fs.utimesSync(source, date, date);
    } finally {
      release();
      await hold;
    }
    await conditionPromise(
      () => children.length === 1 || job.finishedAt,
      "the SPS process to start",
    );
    if (!children.length) throw new Error(job.error?.message ?? `SPS settled as ${job.state}.`);
    assert.equal(job.state, "running");
    assert.deepEqual(spawn.mock.calls[0].arguments[1], [source]);
    fs.writeFileSync(output, "example result");

    await calculate();
    assert.equal(service.getJob(target), job);
    assert.equal(spawn.mock.callCount(), 1);
    let cleaned = false;
    const cleanup = runtime.cleanByPaths([directory], { level: 3 }).then((result) => {
      cleaned = true;
      return result;
    });
    await timeoutPromise(200);
    assert.equal(cleaned, false);
    assert.equal(fs.existsSync(output), true);
    children[0].emit("close", 0, null);
    assert.equal(
      (await job.completion).artifacts.some((artifact) => artifact.path === output),
      true,
    );
    assert.deepEqual((await cleanup).changed, [output]);
    assert.equal(fs.existsSync(output), false);
  });
});

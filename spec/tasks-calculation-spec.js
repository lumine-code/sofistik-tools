const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");
const { editorContext } = require("../lib/command-context");

describe("SOFiSTiK SPS and Tasks output reservations", () => {
  let directory, source, output, main, editor, runtime, children, service, spawn;

  beforeEach(async () => {
    jasmine.useRealClock();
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
    spawn = jasmine.createSpy("start SPS").and.callFake(() => {
      const child = new EventEmitter();
      child.kill = () => child.emit("close", null, "SIGTERM");
      children.push(child);
      return child;
    });
    spyOn(childProcess, "spawn").and.callFake((command, ...args) =>
      command === executable ? spawn(command, ...args) : nativeSpawn(command, ...args),
    );
    spyOn(runtime, "resolveEnvironment").and.returnValue({ version: 2026 });
    spyOn(runtime, "getApplicationPath").and.returnValue(executable);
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
    expect(job.state).toBe("running");
    expect(spawn.calls.argsFor(0)[1]).toEqual([source]);
    fs.writeFileSync(output, "example result");

    await calculate();
    expect(service.getJob(target)).toBe(job);
    expect(spawn).toHaveBeenCalledTimes(1);
    let cleaned = false;
    const cleanup = runtime.cleanByPaths([directory], { level: 3 }).then((result) => {
      cleaned = true;
      return result;
    });
    await timeoutPromise(200);
    expect(cleaned).toBeFalse();
    expect(fs.existsSync(output)).toBeTrue();
    children[0].emit("close", 0, null);
    expect((await job.completion).artifacts).toContain(jasmine.objectContaining({ path: output }));
    expect((await cleanup).changed).toEqual([output]);
    expect(fs.existsSync(output)).toBeFalse();
  });
});

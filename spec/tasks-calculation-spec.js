const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");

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
    await runtime.runCalc("sps");
    await conditionPromise(() => children.length === 1, "the SPS process to start");
    const target = { providerId: "sofistik-tools", filePath: source };
    const job = service.getJob(target);
    expect(job.state).toBe("running");
    expect(spawn.calls.argsFor(0)[1]).toEqual([source]);
    fs.writeFileSync(output, "example result");

    await runtime.runCalc("sps");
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

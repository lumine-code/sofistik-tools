const fs = require("node:fs");
const path = require("node:path");

const PROVIDER_ID = "sofistik-tools";
const RESULT_EXTENSIONS = [".cdb", ".erg", ".error_positions", ".lst", ".plb", ".prt"];

function versionOf(filePath) {
  try {
    const stat = fs.statSync(filePath, { bigint: true });
    return stat.isFile()
      ? [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":")
      : null;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

function describe(filePath, { command, args, sourceVersion }) {
  if (!command || path.basename(command).toLowerCase() !== "sps.exe")
    throw new Error("The SOFiSTiK SPS executable is unavailable.");
  const cwd = path.dirname(filePath);
  const stem = path.basename(filePath, path.extname(filePath));
  return {
    name: `SOFiSTiK SPS: ${path.basename(filePath)}`,
    cmd: command,
    args: [filePath, ...args],
    cwd,
    shell: false,
    outputLocks: [cwd],
    sourceVersion,
    artifacts: RESULT_EXTENSIONS.map((extension) => ({
      kind: extension.slice(1),
      path: path.join(cwd, stem + extension),
    })),
  };
}

function createBatchProvider(main, owner) {
  function current() {
    return main.owner === owner && !owner.retired && !owner.disposables.disposed;
  }
  return {
    id: PROVIDER_ID,
    name: "SOFiSTiK SPS",
    supports: (filePath) =>
      typeof filePath === "string" && /\.(?:dat|gra|grb|results|include)$/i.test(filePath),
    async describeExecution({ filePath, parameters }, signal) {
      signal.throwIfAborted();
      if (parameters) return describe(filePath, parameters);
      const runtime = await main.ensureRuntime();
      signal.throwIfAborted();
      if (!current() || !runtime) throw new Error("SOFiSTiK is shutting down.");
      const environment = runtime.resolveEnvironment(null, filePath);
      return describe(filePath, {
        command: runtime.getApplicationPath("sps.exe", environment),
        args: [],
        sourceVersion: versionOf(filePath),
      });
    },
    prepare({ filePath, execution }, signal) {
      signal.throwIfAborted();
      if (!execution.sourceVersion || versionOf(filePath) !== execution.sourceVersion)
        throw new Error("The SOFiSTiK source changed before calculation. Run it again.");
      return {
        previousOutputs: new Map(
          execution.artifacts.map(({ path: output }) => [output, versionOf(output)]),
        ),
      };
    },
    collectResult({ plan }, signal) {
      signal.throwIfAborted();
      return {
        artifacts: plan.artifacts.filter(({ path: output }) => {
          const currentVersion = versionOf(output);
          return currentVersion && currentVersion !== plan.previousOutputs.get(output);
        }),
      };
    },
  };
}

function runBatchCalculation(runtime, { command, args: [source, ...args] }) {
  const service = runtime.owner.tasksService;
  if (!service) {
    lumine.notifications.addWarning("Enable the current Tasks package to run SOFiSTiK SPS.");
    return null;
  }
  const filePath = path.resolve(source);
  return service.run({
    providerId: PROVIDER_ID,
    filePath,
    reason: "manual",
    parameters: { command, args, sourceVersion: versionOf(filePath) },
  });
}

module.exports = { createBatchProvider, runBatchCalculation };

const { BufferedProcess } = require("lumine");
const path = require("node:path");
const fs = require("node:fs");
const { editorContext } = require("./command-context");
const { documentStructure, nearestDirective, programHeaders } = require("./document-structure");

const { sourceSnapshot, sourceMatches } = require("./source-snapshot");
const { collect } = require("./source-traversal");
const { scanCalculationFiles } = require("./source-metadata");
function calculationFiles(context) {
  const source = sourceSnapshot(context.editor, context.snapshot);
  return (
    source && collect(scanCalculationFiles(source), source, { isCurrent: () => unchanged(context) })
  );
}

function sameSource(context) {
  const { editor, filePath } = context;
  return (
    !!editor &&
    !editor.isDestroyed() &&
    editor.getGrammar() !== lumine.grammars.nullGrammar &&
    (!context.isSourceCurrent || context.isSourceCurrent()) &&
    editor.getPath() === filePath
  );
}

function unchanged(context) {
  return (
    sameSource(context) &&
    (context.isCurrent ? context.isCurrent() : sourceMatches(context.editor, context.snapshot))
  );
}

function saved(context) {
  return sameSource(context) && context.editor.getBuffer().getFileState() === "unmodified";
}

module.exports = {
  async saveCalculationSource(context, active = () => this.isActive()) {
    if (!active() || !unchanged(context)) return false;
    await context.editor.save();
    return active() && saved(context);
  },

  async saveProgramSource(context, row, active) {
    const marker = context.editor.markBufferPosition([row, 0], {
      invalidate: "never",
      exclusive: true,
    });
    try {
      if (!(await this.saveCalculationSource(context, active))) return null;
      return marker.getStartBufferPosition().row;
    } finally {
      marker.destroy();
    }
  },

  async runCalc(parser, parameters = [], version) {
    const context = this.context || editorContext(this.getEditor());
    if (!sameSource(context) || !this.isActive()) return;
    if (!context.filePath) {
      if (context.editor)
        lumine.notifications.addWarning("Save this file before running a SOFiSTiK calculation.");
      return;
    }
    const operation = this.context ? this : this.operation(context);
    let metadata = calculationFiles(context);
    if (metadata?.then) metadata = await metadata;
    if (!metadata || !operation.isActive() || !unchanged(context)) return;
    const sources = metadata.some((record) => record.onlyChildren) ? [] : [context.filePath];
    for (const record of metadata)
      if (record.child !== undefined)
        sources.push(path.resolve(path.dirname(context.filePath), record.child));
    const uniqueSources = [...new Set(sources)];
    // Every child keeps its own adjacent definition; freeze those identities
    // before saving any editor, including open child buffers.
    const tasks = uniqueSources.map((filePath) => ({
      filePath,
      environment: operation.resolveEnvironment(version, filePath, context.editor),
      source: filePath === context.filePath ? context : null,
    }));
    for (const task of tasks) {
      if (!task.source) {
        const editor = lumine.workspace
          .getTextEditors()
          .find((candidate) => candidate.getPath() === task.filePath);
        if (editor) task.source = editorContext(editor);
      }
    }
    if (!(await operation.saveCalculationSource(context))) return;
    for (const task of tasks) {
      if (!operation.isActive()) return;
      if (
        task.source &&
        task.source !== context &&
        !(await operation.saveCalculationSource(task.source))
      )
        return;
    }
    if (!saved(context) || tasks.some((task) => task.source && !saved(task.source))) {
      lumine.notifications.addWarning(
        "A calculation source changed while saving the other files. Run the action again.",
      );
      return;
    }
    for (const task of tasks) {
      if (!operation.isActive()) return;
      if (!fs.existsSync(task.filePath)) {
        operation.reportMissingFile(task.filePath);
        continue;
      }
      const command = operation.getApplicationPath(`${parser}.exe`, task.environment);
      if (!command) continue;
      const calculation = operation.createCalculationProcess({
        command,
        args: [task.filePath, ...parameters],
        options: { cwd: path.dirname(task.filePath) },
      });
      if (parser === "sps") await calculation;
    }
  },

  async runCalcCurrentNow(parser, version) {
    const context = this.context || editorContext(this.getEditor());
    if (!sameSource(context) || !this.isActive()) return;
    if (!context.editor) return;
    if (!context.filePath) {
      lumine.notifications.addWarning("Save this file before running a SOFiSTiK program.");
      return;
    }
    let metadata = calculationFiles(context);
    if (metadata?.then) metadata = await metadata;
    if (!metadata || !this.isActive() || !unchanged(context)) return;
    if (metadata.some((record) => record.onlyChildren)) {
      lumine.notifications.addWarning("Cannot run a program in a file declaring @ only-children.");
      return;
    }
    const operation = this.context ? this : this.operation(context);
    const environment = operation.resolveEnvironment(version, context.filePath, context.editor);
    const mode = context.editor.getBuffer().getLanguageMode();
    await mode.ready;
    if (!operation.isActive() || !unchanged(context)) return;
    await mode.atTransactionEnd?.();
    if (!operation.isActive() || !unchanged(context)) return;
    const structure = await documentStructure(context.editor, context.snapshot);
    if (!structure || !operation.isActive() || !unchanged(context)) return;
    const directives = structure.filter((directive) =>
      ["PROG", "SYS", "APPLY"].includes(directive.kind),
    );
    const directive = nearestDirective(directives, context.position);
    if (!directive) {
      lumine.notifications.addWarning("No calculation directive above the cursor.");
      return;
    }
    if (!directive.active) {
      lumine.notifications.addWarning("Enable this SOFiSTiK directive before running it.");
      return;
    }
    if (directives.filter((item) => item.row === directive.row).length > 1) {
      lumine.notifications.addWarning(
        "Separate calculation directives onto different lines before running one.",
      );
      return;
    }
    const row = await operation.saveProgramSource(context, directive.row);
    if (row === null) return;
    const command = operation.getApplicationPath(`${parser}.exe`, environment);
    if (!command) return;
    return operation.createCalculationProcess({
      command,
      args: [context.filePath, `-run:${row + 1}`, "-e"],
      options: { cwd: path.dirname(context.filePath) },
    });
  },

  async runProgramAt(editor, row, snapshot, filePath) {
    const provider = this.owner.codeLensProvider;
    const revision = provider?.revision;
    const active = () =>
      this.isActive() && provider?.enabledFor(editor) && provider.revision === revision;
    if (!active()) return;
    if (!filePath) {
      lumine.notifications.addWarning("Save this file before running a SOFiSTiK program.");
      return;
    }
    const context = editorContext(editor, Object.freeze([row, 0]));
    let headers =
      sourceMatches(editor, snapshot) && context.filePath === filePath
        ? programHeaders(editor, snapshot)
        : null;
    if (headers?.then) headers = await headers;
    if (!active()) return;
    if (
      !sourceMatches(editor, snapshot) ||
      context.filePath !== filePath ||
      !unchanged(context) ||
      !headers?.some((header) => header.row === row)
    ) {
      lumine.notifications.addWarning(
        "This program changed. Wait for Code Lens to refresh before running it.",
      );
      return;
    }
    let metadata = calculationFiles(context);
    if (metadata?.then) metadata = await metadata;
    if (!metadata || !active() || !unchanged(context)) return;
    if (metadata.some((record) => record.onlyChildren)) {
      lumine.notifications.addWarning("Cannot run a program in a file declaring @ only-children.");
      return;
    }
    const operation = this.operation(context);
    const environment = operation.resolveEnvironment(null, filePath, editor);
    const savedRow = await operation.saveProgramSource(context, row, active);
    if (savedRow === null) return;
    const command = operation.getApplicationPath("wps.exe", environment);
    if (!command) return;
    return operation.createCalculationProcess({
      command,
      args: [filePath, `-run:${savedRow + 1}`, "-e"],
      options: { cwd: path.dirname(filePath) },
    });
  },

  createCalculationProcess(options) {
    if (path.basename(options.command).toLowerCase() === "sps.exe")
      return require("./batch-calculation").runBatchCalculation(this, options);
    return new BufferedProcess(options);
  },
};

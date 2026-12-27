const { CompositeDisposable, Disposable, ServiceSelection } = require("lumine");
const { registerCommands } = require("./commands");
const { ProgramCodeLensProvider } = require("./program-code-lens");
const APPLICATION_FILE = /\.(?:cdb|dat|gra|plb|sofistik|results|dwg)$/i;

module.exports = {
  activate() {
    this.treeSelection = new ServiceSelection();
    this.launchers = new ServiceSelection();
    this.disposables = new CompositeDisposable(this.treeSelection, this.launchers);
    this.owner = {
      disposables: this.disposables,
      edges: {
        pdfViewService: new Set(),
        tasksService: new Set(),
      },
      taskRegistrations: new Map(),
      retired: false,
      runtimePromise: null,
      discoveringPathOpeners: false,
    };
    const owner = this.owner;
    this.runtime = null;
    this.pdfViewService = null;
    this.tasksService = null;
    this.pathOpeners = null;
    registerCommands(this);
    if (this.owner !== owner || owner.disposables.disposed) return;
    const registration = lumine.workspace.onWillResolvePathOpeners(({ uri, options }) => {
      if (options.pathKind !== "file" || typeof uri !== "string" || !APPLICATION_FILE.test(uri))
        return;
      this.ensurePathOpeners(owner);
    });
    if (this.owner === owner && !owner.disposables.disposed) owner.disposables.add(registration);
    else registration.dispose();
  },

  ensurePathOpeners(owner = this.owner) {
    const current = () =>
      owner && this.owner === owner && !owner.retired && !owner.disposables.disposed;
    if (!current() || owner.discoveringPathOpeners) return null;
    if (this.pathOpeners) return this.pathOpeners;
    owner.discoveringPathOpeners = true;
    try {
      const openers = this.createPathOpeners(owner);
      if (!openers) return null;
      if (!current() || openers.disposed) {
        openers.dispose();
        return null;
      }
      this.pathOpeners = openers;
      return openers;
    } finally {
      owner.discoveringPathOpeners = false;
    }
  },

  createPathOpeners(owner) {
    const VersionedPathOpeners = require("./path-openers");
    if (this.owner !== owner || owner.retired || owner.disposables.disposed) return null;
    return new VersionedPathOpeners(this);
  },

  importRuntime() {
    return import("./runtime.js").then((namespace) => namespace.default ?? namespace);
  },

  async ensureRuntime() {
    const owner = this.owner;
    const current = () =>
      owner && this.owner === owner && !owner.retired && !owner.disposables.disposed;
    if (!current()) return null;
    if (this.runtime) return this.runtime;
    owner.runtimePromise ||= this.importRuntime()
      .then((ToolsRuntime) => {
        if (!current()) return null;
        const runtime = new ToolsRuntime(this);
        if (!current()) {
          runtime.dispose();
          return null;
        }
        this.runtime = runtime;
        return runtime;
      })
      .catch((error) => {
        owner.runtimePromise = null;
        throw error;
      });
    const runtime = await owner.runtimePromise;
    return current() ? runtime : null;
  },

  deactivate() {
    const owner = this.owner;
    const disposables = this.disposables;
    const provider = this.codeLensProvider;
    const runtime = this.runtime;
    this.owner = null;
    this.codeLensProvider = null;
    this.runtime = null;
    this.treeSelection = this.launchers = null;
    this.pdfViewService = null;
    this.tasksService = null;
    this.pathOpeners = null;
    if (owner) {
      owner.retired = true;
      for (const edges of Object.values(owner.edges)) {
        for (const edge of edges) edge.value = null;
        edges.clear();
      }
    }
    disposables?.dispose();
    provider?.dispose();
    return runtime?.dispose();
  },

  provideCodeLens() {
    this.codeLensProvider ||= new ProgramCodeLensProvider(this);
    return this.codeLensProvider;
  },

  provideBackgroundTips() {
    return {
      packageName: "sofistik-tools",
      tips: [
        "You can run a SOFiSTiK calculation on the current file with {{ 'sofistik-tools:calculation-wps' | keystroke }}",
      ],
    };
  },

  consumePdfView(service) {
    return this.consumeService("pdfViewService", service);
  },

  get launcherService() {
    return this.launchers?.current ?? null;
  },

  consumeLauncher(service, delivery) {
    return this.launchers?.add(service, delivery) ?? new Disposable();
  },

  consumeTasks(service) {
    const owner = this.owner;
    if (
      !owner ||
      owner.retired ||
      owner.disposables.disposed ||
      !service?.supportsExecutionParameters ||
      typeof service.withOutputLocks !== "function"
    )
      return new Disposable();
    let record = owner.taskRegistrations.get(service);
    if (!record) {
      const provider = require("./batch-calculation").createBatchProvider(this, owner);
      const registration = service.registerProvider(provider);
      if (this.owner !== owner || owner.retired || owner.disposables.disposed) {
        registration.dispose();
        return new Disposable();
      }
      record = { count: 0, registration };
      owner.taskRegistrations.set(service, record);
    }
    record.count++;
    const edge = this.consumeService("tasksService", service);
    const lease = new Disposable(() => {
      edge.dispose();
      if (--record.count === 0) {
        owner.taskRegistrations.delete(service);
        record.registration.dispose();
      }
      owner.disposables.remove(lease);
      lumine.commands.invalidateAvailability();
    });
    owner.disposables.add(lease);
    lumine.commands.invalidateAvailability();
    return lease;
  },

  get treeView() {
    return this.treeSelection?.current ?? null;
  },

  consumeTreeViewSelection(service, delivery) {
    return this.treeSelection?.add(service, delivery) ?? new Disposable();
  },

  consumeService(field, value) {
    const owner = this.owner;
    if (!owner || owner.retired || owner.disposables.disposed) return new Disposable();
    const edges = owner.edges[field];
    const edge = { value };
    edges.add(edge);
    this[field] = value;
    const lease = new Disposable(() => {
      edge.value = null;
      if (!edges.delete(edge)) return;
      owner.disposables.remove(lease);
      if (this.owner === owner && !owner.retired)
        this[field] = Array.from(edges).at(-1)?.value ?? null;
    });
    owner.disposables.add(lease);
    return lease;
  },

  consumeOpenExternal(service, delivery) {
    const owner = this.owner;
    const activation = this.disposables;
    const current = () =>
      owner &&
      this.owner === owner &&
      !owner.retired &&
      !activation.disposed &&
      delivery?.live !== false;
    if (!current()) return new Disposable();
    let registration = null;
    const lease = new Disposable(() => {
      activation.remove(lease);
      const resource = registration;
      registration = null;
      resource?.dispose();
    });
    activation.add(lease);
    try {
      const resource = service.registerHandler({
        priority: 10,
        openExternal: (filePath) => {
          if (!current()) return;
          const open = (runtime) => {
            if (!current() || lease.disposed || !runtime) return;
            return runtime.openExternal(filePath);
          };
          return this.runtime ? open(this.runtime) : this.ensureRuntime().then(open);
        },
      });
      if (!current() || lease.disposed) resource.dispose();
      else registration = resource;
    } catch (error) {
      lease.dispose();
      throw error;
    }
    return lease;
  },
};

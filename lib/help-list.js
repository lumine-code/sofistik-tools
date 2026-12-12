const InstallationList = require("./installation-list");
const path = require("path");
const { pathToFileURL } = require("url");
const { MANUAL, suffixForLanguage } = require("./manuals");

module.exports = class HelpList extends InstallationList {
  constructor(owner, window = lumine.workspace.getMainWindow()) {
    super(owner, "*.pdf", window);
    this.openingPane = null;
  }

  ensureSelectList() {
    if (this.selectListHost) return this.selectListHost;

    this.selectListHost = lumine.workspace.addSelectList(
      {
        emptyMessage: "No matches found",
        // The colon-query syntax is the one thing the rows cannot explain.
        placeholderText: "Example: aqua:grp",
        infoMessage: "Use name:dest to open the manual at a named destination.",
        getItemId: (item) => item.fileName,
        search: {
          algorithm: "fuzzaldrin", // General text matching
          getFilterText: (item) => item.displayName,
          parseQuery: (query) => {
            const colon = query.indexOf(":");
            return {
              text: colon === -1 ? query : query.slice(0, colon),
              data: { destination: colon === -1 ? null : query.substring(colon + 1) },
            };
          },
        },
        source: { mode: "snapshot", load: () => this.loadItems() },
        renderItem: (item, { filterKey, highlight }) => ({
          primary: highlight(filterKey),
        }),
        commands: {
          "sofistik-tools:open-in": {
            description: "Open the manual in the PDF viewer at the query destination.",
            didDispatch: (event) =>
              this.performAction(
                event.detail.item,
                "open-in",
                event.detail.parsedQuery?.data?.destination,
                event.detail,
              ),
          },
          "sofistik-tools:open-ex": {
            description: "Open the manual in the system PDF viewer.",
            didDispatch: ({ detail }) =>
              this.performAction(
                detail.item,
                "open-ex",
                detail.parsedQuery?.data?.destination,
                detail,
              ),
          },
          "sofistik-tools:open-help-with": {
            description: "Choose how and where to open the manual at the query destination.",
            didDispatch: ({ detail }) =>
              this.performAction(
                detail.item,
                "choose-opener",
                detail.parsedQuery?.data?.destination,
                detail,
              ),
          },
          "sofistik-tools:show-help-in-folder": {
            description: "Show the selected manual in the system file manager.",
            didDispatch: ({ detail }) => this.performAction(detail.item, "reveal", null, detail),
          },
          "sofistik-tools:cache-help": {
            description: "Index the manuals again after installing another release.",
            didDispatch: () => this.refresh(),
          },
        },
        actions: [
          {
            command: "sofistik-tools:open-in",
            context: "item",
            primary: true,
            group: "Open",
            disposition: "close",
            dispatch: "local",
          },
          {
            command: "sofistik-tools:open-ex",
            context: "item",
            group: "Open",
            disposition: "close",
            dispatch: "local",
          },
          ...["sofistik-tools:open-help-with", "sofistik-tools:show-help-in-folder"].map(
            (command) => ({
              command,
              context: "item",
              group: "Open",
              disposition: "close",
              dispatch: "local",
            }),
          ),
          {
            command: "sofistik-tools:cache-help",
            context: "dialog",
            group: "Index",
            disposition: "stay",
            dispatch: "local",
          },
        ],
      },
      { window: this.window, className: "sofistik-tools help-list", crumb: "SOFiSTiK Help" },
    );
    this.selectList = this.selectListHost.getModel();
    this.openingSubscription = this.selectListHost.onDidOpen(() => {
      this.openingPane = this.window.getEditorContainer().getActivePane();
    });
    return this.selectListHost;
  }

  destroy() {
    this.openingSubscription?.dispose();
    this.openingSubscription = null;
    this.openingPane = null;
    return super.destroy();
  }

  buildItems(files, directory, lang) {
    const wanted = suffixForLanguage(lang);
    // One row per manual, keyed by the name without its language suffix. The
    // configured language wins where both exist; where only one does, that one
    // is still listed rather than being dropped for being the wrong language.
    const byName = new Map();
    for (const fileName of files) {
      const match = fileName.match(MANUAL);
      if (!match) {
        continue;
      }
      const displayName = match[1].toUpperCase();
      const suffix = match[2] ?? "";
      const chosen = byName.get(displayName);
      const rank = (value) => (value === wanted ? 2 : value === "" ? 1 : 0);
      if (
        !chosen ||
        rank(suffix) > rank(chosen.suffix) ||
        (rank(suffix) === rank(chosen.suffix) && fileName.localeCompare(chosen.fileName) < 0)
      ) {
        byName.set(displayName, {
          fileName,
          filePath: path.join(directory, fileName),
          displayName,
          suffix,
        });
      }
    }

    // ripgrep walks in parallel, so its output order differs between runs.
    return [...byName.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  async performAction(item, mode, destination = null, { signal } = {}) {
    if (!item) {
      return;
    }

    if (!mode) {
      mode = "open-in";
    }

    const filePath = item.filePath;
    if (!this.owner.isActive() || this.window.isDestroyed() || !filePath) return;
    signal?.throwIfAborted();
    const pane = this.openingPane ?? this.window.getEditorContainer().getActivePane();
    if (pane.isDestroyed()) return;
    const dest = destination ? destination.toUpperCase().trim().replace(/ /g, "") : null;
    if (mode === "open-in") {
      const service = this.owner.pdfViewService;
      if (!service?.open) throw new Error("The PDF view service is not available.");
      return service.open(filePath, {
        dest,
        destinationMode: "page",
        pane,
        activatePane: true,
        pending: lumine.config.get("core.allowPendingPaneItems"),
        signal,
      });
    }
    const uri = pathToFileURL(filePath);
    if (dest) uri.hash = `nameddest=${dest}`;
    if (mode === "choose-opener") {
      const service = this.owner.pdfViewService;
      if (
        typeof service?.open !== "function" ||
        typeof service.openerId !== "string" ||
        !service.openerId.trim()
      ) {
        throw new Error("The PDF view service is not available.");
      }
      const launcher = this.owner.launcherService;
      if (typeof launcher?.open !== "function")
        throw new Error("The Launcher service is not available.");
      return launcher.open({
        path: filePath,
        pane,
        ...(uri.hash ? { uriFragment: uri.hash.slice(1) } : {}),
        openerOverrides: [
          {
            id: service.openerId,
            destinations: ["current"],
            open: async (filePath, { pane, pending, signal }) => {
              if (!this.owner.isActive() || this.owner.pdfViewService !== service) return null;
              return service.open(filePath, {
                dest,
                destinationMode: "page",
                pane,
                pending,
                signal,
                activatePane: true,
              });
            },
          },
        ],
      });
    }
    if (mode === "open-ex" || mode === "reveal") {
      const opener = mode === "open-ex" ? "open-external" : "open-external:show";
      if (
        lumine.workspace
          .getAvailablePathOpeners(filePath, { pane, pathKind: "file" })
          .some((entry) => entry.id === opener)
      ) {
        return lumine.workspace.open(filePath, {
          pane,
          pathKind: "file",
          ...(uri.hash ? { uriFragment: uri.hash.slice(1) } : {}),
          opener,
          signal,
        });
      }
      return mode === "open-ex"
        ? lumine.shell.openPath(filePath)
        : lumine.shell.showItemInFolder(filePath);
    }
  }
};

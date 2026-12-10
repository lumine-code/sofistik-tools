# sofistik-tools

Commands and integrations for SOFiSTiK structural analysis workflows.

> **NOTE**: This package is not an official SOFiSTiK product and is not affiliated with or endorsed by SOFiSTiK AG.

## Features

- **Help system**: open PDF manuals through a PDF viewer service at the top of the page containing a program or include fragment's command.
- **Calculation**: run WPS/SPS directly from the editor.
- **Inline Run**: run an active PROG block in WPS from its Code Lens action, independently of the cursor position.
- **Native applications**: choose an installed SOFiSTiK release in [Launcher Open](docs/2_Architecture.md#native-application-opening) while preserving automatic external file handling.
- **Program control**: toggle programs on/off in `.dat` files.
- **Clean commands**: delete temporary files from tree-view.
- **Child files**: run multiple files with `@ child:filename.dat` directive.

![Toggle individual SOFiSTiK program blocks and see their inline Run actions.](.github/demo.png)

## Installation

To install `sofistik-tools` search for it in the Install pane of the Lumine settings, or run the command `lumine --install lumine-code/sofistik-tools`.

Install [code-lens](https://github.com/lumine-code/code-lens) to display the Run links above active `+PROG` headers.

## Commands

Commands available in `lumine-text-editor:not([mini])`:

- `sofistik-tools:current-help`: open help for current module in PDF view (reuses pane),
- `sofistik-tools:separately-help`: open help for current module in new pane,
- `sofistik-tools:calculation-wps`: open WPS with current file,
- `sofistik-tools:calculation-wps-immediately`: run calculation in WPS,
- `sofistik-tools:calculation-wps-current`: run calculation of current program only,
- `sofistik-tools:calculation-sps`: run calculation in SPS,
- `sofistik-tools:export-plb-to-docx`: convert `.plb` to `.docx` (2020+).

Commands available in `lumine-text-editor:not([mini]):not([readonly])`:

- `sofistik-tools:program-current-toggle`: toggle current program on/off,
- `sofistik-tools:program-all-toggle`: toggle all programs,
- `sofistik-tools:program-all-on`: turn ON all programs,
- `sofistik-tools:program-all-off`: turn OFF all programs,
- `sofistik-tools:program-above-toggle`: toggle programs above cursor,
- `sofistik-tools:program-above-on`: turn ON programs above cursor,
- `sofistik-tools:program-above-off`: turn OFF programs above cursor,
- `sofistik-tools:program-below-toggle`: toggle programs below cursor,
- `sofistik-tools:program-below-on`: turn ON programs below cursor,
- `sofistik-tools:program-below-off`: turn OFF programs below cursor,
- `sofistik-tools:clear-urs-tags`: remove all URS tags from programs.

Commands available in `lumine-text-editor:not([mini]):not(.tree-view lumine-text-editor)` and `.tree-view`:

- `sofistik-tools:open-animator`: open `.cdb` in Animator,
- `sofistik-tools:open-report`: open `.plb` file in Report Viewer,
- `sofistik-tools:save-report-as-pdf`: export report to PDF,
- `sofistik-tools:save-pictures-as-pdf`: export pictures from report to PDF,
- `sofistik-tools:open-protocol`: open `.prt` protocol file in editor,
- `sofistik-tools:open-viewer`: open `.cdb` in Viewer (2024+) or FEA Viewer (2020-2023),
- `sofistik-tools:open-dbinfo`: open `.cdb` in Database Info,
- `sofistik-tools:open-ssd`: open `.sofistik` file in SSD,
- `sofistik-tools:open-wingraf`: open `.gra` file in WinGRAF,
- `sofistik-tools:open-result-viewer`: open `.results` file in Result Viewer,
- `sofistik-tools:open-teddy`: open file in Teddy,
- `sofistik-tools:open-teddy-single`: open file in Teddy (single instance),
- `sofistik-tools:open-sofiplus`: open `.dwg` file in SOFiPLUS,
- `sofistik-tools:export-cdb`: open CDB export dialog,
- `sofistik-tools:open-teddy-1`: open file in Teddy slot 1,
- `sofistik-tools:open-teddy-2`: open file in Teddy slot 2,
- `sofistik-tools:open-teddy-3`: open file in Teddy slot 3,
- `sofistik-tools:open-teddy-4`: open file in Teddy slot 4,
- `sofistik-tools:check-version`: show the resolved SOFiSTiK version.

Commands available in `lumine-workspace`:

- `sofistik-tools:toggle-help`: open help selection list,
- `sofistik-tools:toggle-examples`: open examples selection list,
- `sofistik-tools:change-version`: change SOFiSTiK version,
- `sofistik-tools:ifc-export`: open IFC export dialog,
- `sofistik-tools:ifc-import`: open IFC import dialog,
- `sofistik-tools:open-cdbase`: open database description (CDBASE.CHM),
- `sofistik-tools:open-daten`: open `sofistik_daten.py` from the installation.

Actions shown for `.sofistik-tools.help-list`:

- `sofistik-tools:open-in`: open the selected manual in the PDF viewer at the query destination,
- `sofistik-tools:open-ex`: open the selected manual in the system PDF viewer,
- `sofistik-tools:open-help-with`: choose how and where to open the manual at the query destination,
- `sofistik-tools:show-help-in-folder`: reveal the selected manual in the system file manager,
- `sofistik-tools:cache-help`: rebuild the help cache.

Actions shown for `.sofistik-tools.example-list`:

- `sofistik-tools:open-example`: open the selected example with its default file opener,
- `sofistik-tools:open-example-with`: choose how and where to open the selected example,
- `sofistik-tools:open-example-external`: open the selected example in its default external program,
- `sofistik-tools:show-example-in-folder`: reveal the selected example in the system file manager,
- `sofistik-tools:cache-examples`: rebuild the examples cache.

Cache actions keep their list open and rescan its selected installation.

Commands available in `.tree-view`:

- `sofistik-tools:clean-glob`: use custom glob pattern,
- `sofistik-tools:clean-1`: clean directory from files with extensions `.erg` `.prt` `.lst` `.urs` `.sdb` `.db-2` `.pl` `.$*` `.#*` `.grb` `.err` `.error_positions` `.dwl` `.dwl2` `.cfg`,
- `sofistik-tools:clean-1-recursively`: clean selected folders recursively at level 1,
- `sofistik-tools:clean-2`: above + `.cdi` `.cde`,
- `sofistik-tools:clean-2-recursively`: clean selected folders recursively at level 2,
- `sofistik-tools:clean-3`: above + `.cdb` `.sqlite`,
- `sofistik-tools:clean-3-recursively`: clean selected folders recursively at level 3,
- `sofistik-tools:clean-4`: above + `.plb` `.bak` `_csm.dat` `_csmlf.dat`,
- `sofistik-tools:clean-4-recursively`: clean selected folders recursively at level 4,
- `sofistik-tools:wing-fix`: fix MSCA issues in `.gra` files,
- `sofistik-tools:wing-fix-recursively`: fix MSCA issues recursively,
- `sofistik-tools:open-viewer-2025`: open selected `.cdb` in Viewer 2025.

Each `clean-n` command also has a `clean-n-recursively` variant that descends into subdirectories.

## Documentation

- [SOFiSTiK workflows](docs/1_Workflows.md): setup, include files, project definitions, language intelligence, static linting, calculations, manuals, model views and migration.
- [Architecture](docs/2_Architecture.md): module ownership, library composition, operation lifetime and validation.
- [Language servers](https://github.com/lumine-code/ide/blob/master/docs/language-servers.md): client, frontend and server management setup.

## Customization

The examples list can be restyled from your `styles.css`, e.g.:

```css
.example-list .tag {
  color: var(--accent-link-color);
}
```

## Services

- `code-lens.provider`: provided to code-lens to display Run actions above active PROG headers.
- `background-tips.provider`: provided to background-tips to explain calculation commands.
- `tree-view.selection`: consumed to read the selected paths for the tree-view commands (open, clean, wing-fix).
- `open-external`: consumed to resolve automatic native application releases from the adjacent `sofistik.def` or installed-release fallback, independently of explicit Launcher choices.
- `pdf-view` (2.0): consumed to open and reuse PDF manual viewers at the top of named destinations' pages; a provider must be active for help to open in the editor.
- `launcher` (1.0.0): consumed to choose an opener and destination for examples and manuals. Manual choices preserve page-top navigation through the active PDF service.
- `tasks` (1.0): consumed to run SPS calculations and coordinate access to result files during cleanup.

## Contributing

Got ideas to make this package better, found a bug, or want to help add new features? Just drop your thoughts on GitHub. Any feedback is welcome!

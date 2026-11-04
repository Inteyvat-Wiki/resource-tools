# Sources, authorship and license boundaries

Original contributions and copyrightable modifications in this package are
Copyright (c) 2026 Inteyvat-Wiki, under the MIT license in LICENSE. This grant
does not replace another author's notice or license and does not license game
content. Git authorship must be retained when importing this working tree.

## Reused resource tooling

The following existing, project-authored routines were extracted rather than
reimplemented from inferred game behavior. Source trees were consulted on
2026-11-01; the working copies can include changes newer than their last commit.

| Package component | Existing source | Last recorded source path history |
| --- | --- | --- |
| `lib/images.cjs`, PNG candidate selection in `lib/import.cjs` | `Inteyvat-Wiki/wiki-data` (`Inteyvat-Wiki-data` checkout), `scripts/import_misc_images.cjs`, `scripts/import_miliastra_resource_images.cjs`, `src/utils/images.ts` | `0d797bad1e63e22638a93e7a7509333ed54f33a7` for misc importer |
| XML layout, Sprite-first candidate selection, map loading and split-input guard | Same checkout, `scripts/prepare_misc_images.ps1` | Working-copy source, including its verified XML whitespace requirement |
| Image batching, exact XML/CLI invocation and map-entry shape | `Inteyvat-Wiki/GenshinData-scripts`, `resources/extract-miliastra-images.js`, `resources/asset-map/Program.cs` | `3a570cbd5b3a4c5b41de34b9399f758fec9d561f` for resources history |

The originating Wiki project identifies its own code as MIT, Copyright (c)
2026 Inteyvat-Wiki. The resource extraction additions are maintained by
Inteyvat-Wiki in a derivative of
<https://github.com/theBowja/GenshinData-scripts>. The broader upstream is by
theBowja, not Inteyvat-Wiki. Its package declares ISC; an original complete
upstream license/copyright notice has not been located by the source project's
provenance review. `LICENSES/ISC-reference.txt` preserves that caveat and the
reference permission/disclaimer text, not a newly fabricated upstream notice.
This package does not import the upstream raw table parsers, game ID rules,
version-specific layouts, or Razmoth audio implementation. Their licenses and
outstanding provenance checks remain with their respective source projects.

## External AnimeStudio installation

AnimeStudio is separately installed and is neither bundled nor installed by
this package. Its local CLI help and public assembly interfaces were inspected;
the package does not invent Lua command-line switches. The installed root MIT
notice is retained verbatim in `LICENSES/MIT-AnimeStudio.txt`:

- Copyright (c) 2016 Radu
- Copyright (c) 2016-2020 Perfare
- Copyright (c) 2022-2024 Razmoth
- Copyright (c) 2024-2026 Escartem

That root notice is not a license audit of every external DLL. AnimeStudio,
.NET, Node.js and their dependencies retain their own notices.
Redistributing those programs or binaries requires their applicable notices;
this npm tarball contains no third-party executable or DLL.

The one distributed DLL, `dist/bridge/ResourceTools.Bridge.dll`, is compiled
from this project's MIT-licensed `helpers/AnimeStudio/Program.cs`, not copied
from AnimeStudio. It replaces the initial PowerShell adapter. Its source and
build/hash manifest are included; it has no third-party NuGet package or
AnimeStudio build reference. The .NET runtime and SDK are not redistributed.

## Game and generated content

Genshin Impact / 原神 is by miHoYo / HoYoverse. Game text, images, audio, Lua,
resource indexes, names and trademarks remain subject to their rights holders'
rights. Extraction, hashing and validation do not grant redistribution rights
or relicense game content under MIT or ISC. No game content, formal caches,
source Lua, asset maps, game binaries or generated images are included here. Tests
generate synthetic fixtures. This is an unofficial community tool; attribution
does not imply affiliation or endorsement.

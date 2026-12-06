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
or relicense game content under MIT or ISC. The bundled composite,
`assets/region-intros/UI_Activity_Fontaine_Panorama.png`, is a composite of
the 4.0 Fontaine activity's Bg03, Bg01 and Bg02 sprites (client blocks
00315107.blk and 00589288.blk). Their prefab places them at x=0, 678 and 2726
on a 4812 × 1000 canvas. The game artwork is not covered by the code license.
Six separately verified historical backgrounds that are absent from the 7.2
client asset index are also bundled under `assets/region-intros/`:

- `UI_Activity_Michiae_Bg.png`: the [2.4 texture archive at a6c2ee3](https://github.com/umaichanuwu/gi-2.4-tex-patch/tree/a6c2ee39c1b2694145a9af02b9b69b844276eb54/Texture2D/UI/Activity/Michiae/Bg).
- `UI_Activity_Chasm_Bg.png`: the Windows 2.6 client, block `04181462.blk`, Sprite `-8273932862068094548` used by `Activity_TheChasm`.
- `UI_Activity_Sumeru_Bg.png`: the [3.0 texture archive at f72cd86](https://github.com/TGSRedStone/GenshinTextures/tree/f72cd86d67aaafe76c3bd587ca939cb09c540000/Texture2D/UI/Activity/Sumeru/Bg).
- `UI_Activity_Sumeru_CWSM_Bg.png`: the [3.1 texture archive at 70b12a7](https://github.com/TGSRedStone/GenshinTextures/tree/70b12a7806214a2142a8a449e6c26c5f2aec16db/Texture2D/UI/Activity/Sumeru/Bg).
- `UI_Activity_Sumeru_QHSD_Bg.png`: the [3.4 texture archive at 7349c30](https://github.com/umaichanuwu/Genshin3.4/tree/7349c30f91f736f8fe1abc125f07c5f8189650dd/Texture2D/UI/Activity/Sumeru/Bg).
- `UI_Activity_Sumeru_TMHY_Bg.png`: the [3.6 texture archive at 81b8fc8](https://github.com/umaichanuwu/3.6-3.7textures/tree/81b8fc87a6308d65a356ecfb971cdae2aab67912/Texture2D/UI/Activity/Sumeru/Bg).

No other game images, formal caches, source Lua, asset maps or game binaries are included. Tests
generate synthetic fixtures. This is an unofficial community tool; attribution
does not imply affiliation or endorsement.

# @inteyvat-wiki/resource-tools

Version 0.1.0. Synchronous CommonJS/ESM library and CLI for exact
AnimeStudio image extraction, raw Lua/config/Unity-object extraction and PNG validation.
Zero npm runtime dependencies; no install/postinstall hooks or extraction on
import. No default sibling repository, Wiki directory, game installation,
asset map, cache or output path is consulted.

See [the end-to-end pipeline](docs/pipeline.md) for image, Lua and map inputs,
repository ownership, cache invalidation, and the remaining map research gaps.

This package has not been published to the npm registry. For the current
working version, install from the local repository or an `npm pack` tarball:

```sh
npm install file:../Inteyvat-Wiki-resource-tools
# or: npm install /path/to/inteyvat-wiki-resource-tools-0.1.0.tgz
npm exec -- resource-tools --help
```

After a registry release, `npm install @inteyvat-wiki/resource-tools` will be
the normal published-package installation command; it is not available yet.

Node.js 20+ and a separately installed AnimeStudio are required for extraction.
There is no PowerShell dependency. Asset-map reading and raw extraction run a small,
project-owned C# bridge through the .NET runtime required by that AnimeStudio
installation. The npm tarball includes the compiled bridge; consumers need
neither a .NET SDK nor a build step. Installation does not download external
tools, compile code or extract assets. Parent work directories must exist.

The bridge targets .NET 8 and runs with the selected installation's
`bin/AnimeStudio.CLI.runtimeconfig.json` (.NET 8+). The verified local AnimeStudio
requires .NET 10. This reuses its runtime requirement, rather than bundling a
runtime or claiming support for every AnimeStudio release/platform. Native
dependencies and image CLI support still depend on the chosen distribution.

Host selection: explicit `dotnet` option / `--dotnet`, then
`RESOURCE_TOOLS_DOTNET`, `DOTNET_HOST_PATH`, .NET installation variables and
standard locations, then PATH. An explicit executable path works with an
empty PATH. No PowerShell or SDK fallback is attempted when a runtime is missing.

For a **source checkout**, run `npm run build:helper` once in this repository
using a .NET SDK with the .NET 8 targeting pack. `npm pack` builds it via
`prepack`; normal installation of the resulting tarball does not. The build
has no AnimeStudio references or third-party NuGet packages. `dist/` and
intermediate build files are ignored by Git; only the explicitly allowlisted
own bridge DLL and its hash/source manifest enter the npm package.

## Library

```js
// CommonJS
const { extractResources, importResourceImages } = require('@inteyvat-wiki/resource-tools');
// ESM (also provides a default API object)
// import { extractResources, importResourceImages } from '@inteyvat-wiki/resource-tools';

const report = extractResources({
  studio: '/explicit/AnimeStudio', game: 'GI', output: '/work/new-extraction',
  entries: [{
    Name: 'UI_Exact', Type: 'Sprite', Container: 'exact-container',
    Source: '/inputs/block.blk', PathID: '139585122173975821', Offset: 3218531
  }],
  inputs: ['/work/image-plan.json'],
  selection: 'preserve', timeoutMs: 120000
});
```

Entries are supplied by the caller's upstream resource resolver. This package
does not resolve game table IDs, resource hashes, version-specific index
layouts, Miliastra/profile-frame fields or Wiki image references. `PathID` is a
decimal **string** to preserve Int64 precision. Extraction plans normalize it before
deduplication and hashing (for example, `"-00042"` becomes `"-42"` and `"-0"`
becomes `"0"`); reports, raw metadata and map ID filters use that same spelling.
Inventory objects and lookup references require canonical strings.
`Offset` is a safe nonnegative integer: optional for image conversion, required
for serialized, payload, Lua, mesh and sprite-object extraction. Only serialized
extraction accepts `includeTypeTree: true`. Inputs are read-only. Relative input/output configuration is resolved
from the caller's working directory; exact entry `Source` must be absolute.

**Image XML precision:** the existing, locally verified AnimeStudio XML path
serializes `Name`, `Container`, `Type`, `PathID`, and `Source` only. It does not
serialize or enforce `Offset`. For images, Offset is provenance, not an extra
CLI discriminator. Both `assetMapXml` and image extraction reject supplied
entries with identical Name/Type/PathID/Source but different Offset (including
missing versus present Offset), instead of silently mixing them. This check
compares PathID losslessly by integer value and Source by normalized path
(case-insensitive on Windows), so equivalent ID/path spellings cannot hide
an offset conflict. Standalone `assetMapXml` retains the supplied field values;
XML produced from an extraction plan uses its normalized entries. The caller's
upstream resolver must establish that these XML identity fields uniquely
identify the requested image in the source; this package cannot prove the
absence of undisclosed same-identity objects at other offsets. A single-entry
plan is not proof of offset-level precision. Raw Lua uses a separate assembly
path with explicit `OffsetData` plus a mandatory check of each loaded
serialized file's original source and Offset before matching Type/PathID.
Some installed loaders read a whole source block despite OffsetData; that
does not authorize selecting an object from a different offset.

### Public API

| Export | Contract |
| --- | --- |
| `imageName(value)` | `{name?, reason?}`; normalizes an image basename and flags unresolved numeric/hash names or unsafe output names. It does not resolve game resource keys. |
| `crc32(bytes)` | Unsigned CRC-32 number. |
| `validatePng(Buffer\|Uint8Array)` | `{width,height,bytes,sha256}`; complete structural/CRC checks, bounded zlib inflation, scanline lengths and filters, including Adam7. Throws on invalid data. |
| `readPngHeader(file)` | `{width,height,pixels,bytes}`; reads only 24 bytes. Deliberately accepts header-only selection fixtures; not a full validity check. |
| `preferImage(candidate,current)` | Boolean, using pixel area, then encoded bytes, then lexical path as tie-break. Uses the fast header reader. |
| `selectImageEntries(entries)` | All exact-name Sprite candidates if any, otherwise all Texture2D candidates. Accepts type names or numeric class IDs 213/28. Caller supplies the exact-name subset. |
| `assetMapXml(entries)` | Indented XML with escaped values; preserves the installed parser's required whitespace. |
| `importResourceImages(options)` | Validates and reports named PNG candidates; copies only with explicit `apply:true`. |
| `extractResources(options)` | Runs exact image batches, validates resulting PNGs, returns/writes a provenance report. |
| `readAssetMap(options)` | Exports a supplied asset map using the external assembly; returns `{map,sha256,entries}`. Requires `studio,map,output`; `types` defaults to `['Sprite','Texture2D']`. Optional `names: string[]` and `pathIDs: string[]` intersect as exact filters before JSON output; IDs remain lossless strings. Missing entries do not prove absence from the game. |
| `extractLuaResources(options)` | Reads exact TextAsset/MiHoYoBinData payloads, requires raw Lua signature, writes byte-for-byte `.luac` candidates and a report. Requires `Offset`; real positive/negative samples verified, not a full production migration. |
| `extractRawResources(options)` | Requires explicit `format: 'payload'` (TextAsset/MiHoYoBinData contents) or `'serialized'` (Unity object bytes). Exact source/Offset/Type/PathID; numbered files, serialized-file/external-reference metadata and hashes. Optional `includeTypeTree: true` only for serialized objects; unavailable embedded trees are reported explicitly. |
| `inspectResourceFiles(options)` | Reads object tables from an explicit `sources: string[]` block list, without class decoding or following dependencies. Requires `studio,game,output` (new directory). Returns `{report,inventory}` and writes hashed provenance; includes unnamed objects omitted from `.map`. |
| `createResourceIndex(inventory)` | Builds an in-memory index of one inventory snapshot. `resolve({Source,Offset,fileID,PathID})` follows an already-known PPtr through the ordered external CAB table. Returns a resolved exact entry, null pointer, or explicit missing/ambiguous status; never chooses a first candidate. |

TypeScript declarations are included. All functions are synchronous; run large
extractions in a worker or separate process when integrating into a server.

### Candidate selection and import

```js
const imported = importResourceImages({
  directories: ['/work/new-extraction'],
  wanted: ['UI_Exact'],
  selection: 'largest', // explicit decision; preserve is the default
  apply: true,
  output: '/work/new-images',
  reportFile: '/work/new-import-report.json',
  inputs: ['/work/image-plan.json']
});
```

`directories` also accepts `{directory,kind}` entries. `wanted` may be an array
of names, `{name,kind}` entries, or a `Map<name,kind|null>`. Optional
`validateCandidate({name,kind,file})` allows a business adapter to enforce its
own source evidence. A thrown callback error becomes a diagnostic.

The default `preserve` strategy keeps every valid candidate. Byte-identical
duplicates can share one selected image; different hashes for the same name
are reported as `ambiguous_candidates`, with no silently chosen image. An
`apply` operation refuses missing or ambiguous selections. Explicit `largest`
uses the original pixel/byte/path ordering without deleting any candidate.
The result contains `images`, grouped `candidates: [{name,images}]`,
`diagnostics`, `ignoredPngs`, input hashes and `imported` count. This is the
library report shape; historical wrappers may keep their own flat report.

## CLI plans

```sh
resource-tools extract-images --plan plan.json --output NEW_DIR --studio STUDIO --game GI
resource-tools extract-lua --plan lua-plan.json --output NEW_DIR --studio STUDIO --game GI
resource-tools extract-raw --plan config-plan.json --output NEW_DIR --studio STUDIO --game GI --format payload
resource-tools extract-raw --plan object-plan.json --output NEW_DIR --studio STUDIO --game GI --format serialized --type-tree
resource-tools inspect-resources --plan source-plan.json --output NEW_DIR --studio STUDIO --game GI
resource-tools read-asset-map --map MAP --output NEW_JSON --studio STUDIO --types TextAsset,MiHoYoBinData
resource-tools import-images --plan import-plan.json --output NEW_DIR --apply --selection largest
resource-tools validate-png image.png
```

Image/Lua/raw plans contain an `entries` array with the shape above and optional
`inputs: [path,...]`, `selection`, and `timeoutMs`. CLI options override plan
fields; the plan itself is hashed. The CLI does not accept a game-specific
`resources` cache shape: legacy cache interpretation belongs to its upstream
adapter. Import plans use the `importResourceImages` options. Utility commands
`image-names`, `select-image-entries`, `asset-map-xml` accept a JSON file or `-`
for stdin. Unknown CLI flags fail. `--timeout-ms` is 1..3600000 milliseconds
(default 120000 per subprocess). `--dotnet` selects the runtime host for map/Lua
operations. Map commands accept `--names-file FILE`, a JSON string array; large
filters are passed to the bridge through stdin, not command-line arguments.
`--ids-file FILE` likewise takes a JSON array of decimal strings (not numbers).
The unpublished initial `powershell` option has been removed.

Inspection plans contain `sources: [absoluteBlockPath,...]` instead of entries;
the optional `inputs`, `timeoutMs` and `dotnet` work the same way. The CLI prints
only the report; the complete object table is written to `inventory.json`.

## Safety and reports

- Existing extraction/import directories are always refused, including empty
  directories. All new files use exclusive creation. Parent directories must
  already exist; the package never merges, cleans or deletes old work.
- Exact image entries are grouped by source/type, at most 80 per batch and with
  bounded name-pattern length. Same-name entries are isolated in separate
  batches to prevent exporter filename collisions. Names are regex/XML escaped.
- Extraction rejects split-file source directories to prevent AnimeStudio
  merge side effects. Outputs cannot overlap source directories. The package
  rejects symlinks/junctions in input/output ancestry and file trees, unsafe
  names, path escapes and case-insensitive import collisions. Use a private
  work directory: these checks do not provide OS-level protection against a
  hostile process concurrently replacing directories or files.
- PNGs are limited to 64 MiB encoded, 128 MiB inflated, and 16384 per dimension.
  Validation checks structure, CRC, compressed-stream exhaustion and scanline
  filters; it is not a color-managed image renderer.
- `extraction-plan.json` records normalized exact entries and input SHA-256s.
  `extraction-report.json` includes source/input hashes, the normalized-entry
  hash, external tool/assembly identity, batch arguments, candidates and PNG or
  Lua hashes. Inputs/tools are rehashed before success. Exit code zero without
  requested, valid output is a failure. Logs and partial files remain on error;
  an error report records failure after the extraction directory is created.
- Subprocesses do not use a shell and have bounded timeouts. Timeout/failure
  never triggers fallback extraction, deletes inputs, or overwrites old work.
  Synchronous input hashing is not part of the subprocess timeout. Validation
  and help failures before creating output do not create a failure directory.

## Raw Lua is not execution or decompilation

The helper reads `TextAsset.m_Script` or `MiHoYoBinData.RawData` from an exact
source/offset/PathID selection. It never invokes Lua, a game VM, a Lua
decompiler, or an invented AnimeStudio Lua CLI flag. Only payloads beginning
with `1B 4C 75 61` are accepted; encrypted/wrapped/non-Lua payloads fail without
guessing decryption. The bytes are not modified. Numbered files such as
`0001.luac` avoid unsafe/hash-based filename assumptions; reports preserve the
original asset name and identity. Game script-name/ID interpretation stays
upstream. No dependency on successful source decompilation exists.

The installed assembly exposes `MiHoYoBinDataType` values `None`, `Bytes`,
`JSON`, not a Lua subtype. The C# helper uses case-sensitive member access,
including the base `type` field and distinct `Type` property. Entries sharing a
source block are loaded together, but each loaded object's original source,
serialized-file Offset, Type and PathID are checked independently. Output order
follows the plan, not the loader's enumeration order.

On 2026-11-01 a single real MiHoYoBinData negative sample (`6ce32e09`, PathID
`3`, Offset `421654` in `00010731.blk`) was resolved with the additional source
and serialized-file Offset check. Its raw header began
`03-97-CD-8C-CD-09-01-CB`, not the Lua signature. The helper rejected it and
retained only the extraction plan, failure report and log, with no `.luac`
output.

On the same date, real Lua `000567bc` (PathID `7067`, Offset `0`, persistent
`35323818.blk`) was extracted: 1,396 bytes, SHA-256
`2db41f0881e27e0f349eede6dbff86a27d357b2d561689bf6ecce3986c388f83`,
identical to the earlier Lua research sample. A two-entry batch including
PathID `3` (3,772 bytes) preserved plan order with PATH empty. A wrong-Offset
request and a non-Lua payload both failed without emitting bytecode. No full
game extraction, source decompilation or replacement of production Lua inputs
was performed.

## Binary payloads and Unity objects

`payload` writes unchanged `TextAsset.m_Script` / `MiHoYoBinData.RawData` to
`0001.bin`; it does not XOR, decrypt, parse or require a Lua signature.
`serialized` reads the object table without invoking individual class parsers,
then uses a base object reader's `GetRawData()` to write `0001.serialized.bin`, including
the Unity serialization wrapper. They are **different formats**, never an
automatic fallback for one another. The supported serialized types are
GameObject, Transform, RectTransform, MonoBehaviour, MonoScript, Material,
Shader, Mesh, Sprite, Texture2D, TextAsset and MiHoYoBinData.

Each raw result includes a hashed `0001.metadata.json` with the exact entry,
format, length, CAB filename, Unity/serialization versions, byte order, platform and ordered external-reference
table (`fileID` is 1-based; 0 denotes the same serialized file). Embedded type
trees can optionally be dumped as text, retaining decimal Int64 references;
`unavailable` means no embedded schema, not an empty decoded object. Unnamed
components are accepted (`Name: ''`); generated filenames never use asset
names. Serialized objects are limited to 256 MiB before copying; a short read
fails. No referenced object is automatically followed, fetched or executed.

Raw Texture2D/Mesh/Shader object bytes may refer to separate stream resources;
this is not a self-contained texture/model/shader export. PNG conversion still
uses `extractResources`. A `.map` may omit component types such as Transform;
an absent map entry is not proof of an absent object. `inspectResourceFiles`
fills this gap by reading every object table in the explicitly supplied blocks;
`createResourceIndex` resolves known PPtrs against that inventory, not scene-tree
order or similarly named objects. It does not discover/decode PPtr fields or
search the disk for missing dependency blocks. A complete automatic map-dependency
resolver is not implemented.

### Inventory and reference resolution

```js
const {inventory, report} = inspectResourceFiles({
  sources: ['/inputs/explicit-block.blk'],
  studio: '/tools/AnimeStudio', game: 'GI', output: '/work/new-inventory'
});
const index = createResourceIndex(inventory);
const result = index.resolve({
  Source: '/inputs/explicit-block.blk', Offset: 123,
  fileID: 0, PathID: '-4012989001982442076'
});
if (result.status === 'resolved') {
  // result.entry can be passed to serialized extraction; its Name is empty.
  // These illustrative numbers must be replaced with verified references.
}
```

Inventories preserve `PathID` and object `byteStart` as decimal strings, class ID,
type name and size, including unsupported types. No display name is inferred.
`Offset` is the containing serialized file's offset, **not** object `byteStart`.
Inspection writes `inspection-plan.json`, `inventory.json`, a log and
`inspection-report.json`; source/tool hashes are checked before success.
At least one serialized file must be loaded for every requested source. The
inventory describes the files AnimeStudio loaded, not a proof that its loader
supports every container version; consult its log for loader diagnostics.

The index is a copied snapshot. For `fileID=0` it uses the exact originating
Source/Offset; positive IDs select the 1-based external-reference table. Only
standard CAB hex names are case-normalized. Duplicate CABs across base/update
inputs are **ambiguous**, even if an object happens to exist in only one of them;
the caller must choose a verified revision, never an implicit latest/first file.
Missing origin/file/object, invalid file IDs and ambiguous origin/file/object
have distinct statuses; malformed or lossy IDs throw. A null PathID returns
`status: 'null'`. Resolution reads no files and follows no recursive references.

On 2026-11-01, inspection of `15224338.blk` yielded 1,257 serialized files and
7,262 object-table entries. It found RectTransform `-4012989001982442076`, absent
from the selected `.map` index, and extracted its 108 serialized bytes. Three
prior map-object exports remained byte-identical after switching to table-based
raw extraction. No game-specific IDs are hard-coded into the implementation.
An independently installed npm tarball repeated this with PATH empty, followed
the RectTransform's actual local GameObject pointer and exported its 75-byte
target, and rejected an incorrect serialized-file Offset. The known Unity
pointer layout was used only in that verification, not as a speculative scan
of arbitrary raw bytes.

Live map checks on 2026-11-01 extracted ConfigMapArea as a 14,077-byte payload
and a distinct 14,084-byte serialized object. The material
`Eff_UI_Map_Deshret_32_05`, a MonoMapArea component and MultilayerMapUIConfig
were exported with their CAB/external-reference metadata (2,828 / 256 / 100
bytes). All three reported unavailable embedded type trees. This verifies
resource acquisition, **not** automatic interpretation of map visibility,
layout or material rendering. Existing map data and frontend remain unchanged.

## Compatibility-adapter boundary

Wiki's preparation entry is now `scripts/prepare_misc_images.cjs`, replacing
the old `.ps1`. It delegates map reading with a name filter to this package, so
no full map JSON or PowerShell adapter is needed. It keeps Wiki manifest checks,
legacy report shapes and explicit extraction plans; it never starts extraction.
Existing importers delegate PNG validation, candidate selection and copying.
The legacy upstream asset-map executable remains a thin launcher for the same
npm map reader. Game tables, ID semantics and version rules remain upstream;
this package has no Wiki-directory default.

## Verification and scope

```sh
npm run build:helper
npm test
npm pack --dry-run
```

Tests create synthetic fixtures only: PNG/Adam7, corrupt/truncated streams,
24-byte headers, candidate ties, safe paths, subprocess timeouts, mock exact
image batches, raw byte-preservation and CommonJS/ESM exports. They do not
require AnimeStudio or a game installation. A symlink test is explicitly
skipped if the OS disallows creating links. Fixture directories are private
temporary directories and are removed after their tests.

On 2026-11-01 the local AnimeStudio CLI help was checked and a parent-task live
test extracted `UI_AvatarFrameIcon_000` at 305×305 with the same SHA-256 as the
previous verified extraction. Asset-map export of TextAsset/MiHoYoBinData was
also tested. The C# replacement was separately verified with PATH empty:
filtered map reading and real non-Lua rejection passed; Wiki's full manifest
produced 20 preparation batches without extraction. An independent tarball
consumer ran the packed bridge without PowerShell or a compilation step.
Those checks do not establish compatibility with all AnimeStudio
versions, platforms, encrypted assets, or game revisions. No bulk real-game
extraction is performed by the test suite or by npm installation.

The npm allowlist contains entrypoints, source, types, README/license notices,
and this project's compiled bridge with its hash/source manifest. It excludes
fixtures, game data, all third-party DLLs, executables, node_modules and other
repositories. See [NOTICES.md](NOTICES.md) for original
sources, preserved third-party notices and licensing boundaries.

## Map-resource mechanics added on 2026-11-01

`readAssetMap` accepts exact `containers: string[]` as well as names/PathIDs.
These are opaque map fields: game-specific path hashing remains upstream.
`inspectResourceFiles` optionally reads `nameTypes: ['GameObject','MonoScript']`
using the installed AnimeStudio classes at verified object-table offsets.
Unreadable names carry `nameError`; names never replace Source/Offset/PathID.

`extractRawResources({format:'payload', ...})` also accepts Texture2D, reading
its exact encoded image bytes through AnimeStudio's ResourceReader. Metadata
records dimensions, format, mip count, filter/wrap modes, anisotropy and bias.
This is useful for proving duplicate texture payloads at distinct CAB origins;
it is not a same-name or same-PathID equivalence rule. Color-space information
not retained by the installed public Texture2D object is not invented.

`extractMeshResources(options)` takes explicit Mesh entries and writes verified
`*.mesh.json` files plus metadata/source hashes. It returns vertex positions,
triangle indices, colors, UV0/UV1, normals and submesh ranges/topology as read
by AnimeStudio. It does not project coordinates, assign a game scene, interpret
material parameters, or decide whether a mesh is a playable-region boundary.

Real bounded checks read the current GlobalOpenArea7_0 mesh (2,077 vertices,
6,225 indices), original map images, and four pairs of duplicate Texture2D
payloads. All four pairs had equal payload bytes and layout. The tests remain
synthetic and do not scan or extract a game installation automatically.

`extractSpriteResources(options)` reads exact Sprite objects to `*.sprite.json`,
including original rect, textureRect/offset, uvTransform and lossless texture
PPtrs. It does not infer custom MeshImage runtime UV behavior. This distinction
caught a 32x32 source Sprite whose ordinary PNG export is cropped to 14x32;
map consumers now retain the full texture separately and report the unresolved
runtime remapping rather than silently applying the cropped image to raw UVs.

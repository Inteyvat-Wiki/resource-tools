export function resolveBundledImage(reference: string): string | undefined;
export interface PngHeader {width: number; height: number; pixels: number; bytes: number}
export interface ValidatedPng {width: number; height: number; bytes: number; sha256: string}
export type AssetType = 'Sprite' | 'Texture2D' | 'TextAsset' | 'MiHoYoBinData' | 'GameObject' | 'Transform' | 'RectTransform'
    | 'MonoBehaviour' | 'MonoScript' | 'Material' | 'Shader' | 'Mesh';
/** Maps/inventories can contain other types; each extractor validates its supported subset. */
export interface AssetEntry {Name: string; Container?: string; Type: string; PathID: string; Source: string; Offset?: number}
export interface ExactAssetEntry extends AssetEntry {Offset: number}
export interface InputHash {file: string; bytes: number; sha256: string}
export interface ImageCandidate extends ValidatedPng {name: string; kind?: string; file: string; pixels: number}
export interface Diagnostic {name?: string; kind?: string; file?: string; reason: string; detail?: string}
export interface ImportOptions {
    /** If supplied, only the exact archived bytes are eligible, even in largest mode. */
    expectedSha256?: Record<string, string>;
    directories: Array<string | {directory: string; kind?: string}>;
    wanted: string[] | Array<{name: string; kind?: string}> | Map<string, string | null | undefined>;
    selection?: 'preserve' | 'largest'; apply?: boolean; output?: string; reportFile?: string; inputs?: string[];
    validateCandidate?: (candidate: {name: string; kind?: string; file: string}) => void;
}
export interface ImportReport {schema: number; selection: string; mode: string; output?: string; inputs: InputHash[];
    images: ImageCandidate[]; candidates: Array<{name: string; images: ImageCandidate[]}>;
    diagnostics: Diagnostic[]; ignoredPngs: number; imported: number}
export interface ExtractOptions {entries: AssetEntry[]; output: string; studio: string; game: string;
    selection?: 'preserve' | 'largest'; timeoutMs?: number; inputs?: string[]; dotnet?: string; includeTypeTree?: false}
export interface ExactExtractOptions extends ExtractOptions {entries: ExactAssetEntry[]}
export type RawExtractOptions = Omit<ExactExtractOptions, 'selection' | 'includeTypeTree'> & (
    {format: 'serialized'; includeTypeTree?: boolean} | {format: 'payload'; includeTypeTree?: false});
export interface RawMetadata {schema: number; format: 'serialized' | 'payload' | 'mesh' | 'sprite'; entry: ExactAssetEntry; bytes: number;
    typeTree: {status: 'not-requested' | 'unavailable' | 'exported'; file?: string};
    serializedFile: SerializedFileMetadata}
export interface SerializedFileMetadata {name: string; unityVersion: string; formatVersion: number; endianness: number; targetPlatform: string;
    externals: Array<{fileID: number; fileName: string; pathName: string; guid: string; type: number}>}
export interface InventoryObject {Name?: string; nameError?: string; PathID: string; Type: string; classID: number; byteStart: string; bytes: number}
export interface ResourceInventory {schema: 1; files: Array<{Source: string; Offset: number; metadata: SerializedFileMetadata; objects: InventoryObject[]}>}
export interface InspectOptions {nameTypes?: Array<'GameObject' | 'MonoScript'>; sources: string[]; studio: string; game: string; output: string; inputs?: string[]; timeoutMs?: number; dotnet?: string}
export interface InspectionReport {schema: number; kind: 'inventory'; status: string; output: string; sources: string[];
    inputs: InputHash[]; inventory: InputHash; fileCount: number; objectCount: number; [key: string]: unknown}
export interface ObjectReference {Source: string; Offset: number; fileID: number; PathID: string}
export type ReferenceResolution = {status: 'resolved'; entry: ExactAssetEntry; object: InventoryObject; serializedFile: string}
    | {status: 'null' | 'missing-origin' | 'ambiguous-origin' | 'invalid-file-id' | 'missing-file' | 'ambiguous-file' | 'missing-object' | 'ambiguous-object'};
export function inspectResourceFiles(options: InspectOptions): {report: InspectionReport; inventory: ResourceInventory};
export function createResourceIndex(inventory: ResourceInventory): {resolve(reference: ObjectReference): ReferenceResolution};
export interface ExtractionReport<Entry extends AssetEntry = AssetEntry> {schema: number; kind: 'images' | 'lua' | 'raw'; status: string; output: string; entries: Entry[];
    inputs: InputHash[]; entries_sha256: string; validation?: ImportReport; resources?: Array<ExactAssetEntry & InputHash & {metadata?: InputHash; typeTree?: InputHash}>;
    [key: string]: unknown}
export function imageName(value: unknown): {name?: string; reason?: string};
export function crc32(bytes: Uint8Array): number;
export function validatePng(bytes: Uint8Array): ValidatedPng;
export function readPngHeader(file: string): PngHeader;
export function preferImage(candidatePath: string, currentPath: string): boolean;
export function selectImageEntries<T extends {Type: string | number}>(candidates: T[]): T[];
export function assetMapXml(entries: AssetEntry[]): string;
export function importResourceImages(options: ImportOptions): ImportReport;
export function extractResources(options: ExtractOptions): ExtractionReport;
export function extractLuaResources(options: ExactExtractOptions): ExtractionReport<ExactAssetEntry>;
export function extractRawResources(options: RawExtractOptions): ExtractionReport<ExactAssetEntry>;
export function extractMeshResources(options: ExactExtractOptions): ExtractionReport<ExactAssetEntry>;
export function extractSpriteResources(options: ExactExtractOptions): ExtractionReport<ExactAssetEntry>;
export function readAssetMap(options: {studio: string; map: string; output: string; types?: string[]; names?: string[]; pathIDs?: string[]; containers?: string[]; timeoutMs?: number; dotnet?: string}): {map: string; sha256: string; entries: ExactAssetEntry[]};
export interface ImagePathRequest {path: string; type?: 'Sprite' | 'Texture2D'}
export interface ImagePathOptions extends Omit<ExtractOptions, 'entries' | 'selection' | 'includeTypeTree'> {
    map: string; resourceRoot: string; requests: Array<string | ImagePathRequest>;
    /** Verified full-path evidence for AssetMaps that store hashed containers. */
    bindings?: ReadonlyMap<string, ExactAssetEntry[]>;
}
export interface ImagePathResult {file: string; images: Array<{path: string; entry: ExactAssetEntry; image: ImageCandidate; serializedFile: string}>}
export function normalizeImageResourcePath(path: string): string;
export function compareImageSize(a: Pick<ImageCandidate, 'width' | 'height' | 'bytes' | 'file'>, b: Pick<ImageCandidate, 'width' | 'height' | 'bytes' | 'file'>): number;
export function findExportedImageCandidates(
    batches: Array<{entries: AssetEntry[]; output?: string; validation: Pick<ImportReport, 'candidates' | 'images'>}>,
    entry: AssetEntry, options?: {name?: string; serializedFile?: string}): ImageCandidate[];
export function extractImagesByPath(options: ImagePathOptions): ImagePathResult;
declare const api: {imageName: typeof imageName; crc32: typeof crc32; validatePng: typeof validatePng;
    readPngHeader: typeof readPngHeader; preferImage: typeof preferImage; selectImageEntries: typeof selectImageEntries;
    assetMapXml: typeof assetMapXml; importResourceImages: typeof importResourceImages; extractResources: typeof extractResources;
    extractSpriteResources: typeof extractSpriteResources; extractMeshResources: typeof extractMeshResources; extractLuaResources: typeof extractLuaResources; extractRawResources: typeof extractRawResources; readAssetMap: typeof readAssetMap;
    inspectResourceFiles: typeof inspectResourceFiles; createResourceIndex: typeof createResourceIndex;
    normalizeImageResourcePath: typeof normalizeImageResourcePath; compareImageSize: typeof compareImageSize;
    findExportedImageCandidates: typeof findExportedImageCandidates; extractImagesByPath: typeof extractImagesByPath};
export default api;

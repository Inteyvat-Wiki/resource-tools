'use strict';
// XML batching/CLI arguments adapted from GenshinData-scripts resources scripts.
// Copyright (c) 2026 Inteyvat-Wiki; see NOTICES.md for provenance.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {imageName} = require('./images.cjs');
const {importResourceImages} = require('./import.cjs');
const {sha256, hashFile, assertNoSymlinks, within, newDirectory, files, writeJson, runProcess} = require('./safety.cjs');
const {runBridge} = require('./bridge.cjs');
const {canonicalPathID} = require('./path-id.cjs');
const escapeXml = value => String(value).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'}[c]));
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function assertXmlIdentity(entries) {
    const offsets = new Map();
    for (const entry of entries) {
        // Standalone XML keeps the caller's spelling but compares semantic identity.
        const source = path.resolve(entry.Source);
        const identity = JSON.stringify([entry.Name, entry.Type, canonicalPathID(entry.PathID),
            process.platform === 'win32' ? source.toLowerCase() : source]);
        if (offsets.has(identity)) assert.equal(entry.Offset, offsets.get(identity),
            'Ambiguous image Offset: AnimeStudio XML cannot distinguish identical Name/Type/PathID/Source at different offsets');
        else offsets.set(identity, entry.Offset);
    }
}
function assetMapXml(entries) {
    assertXmlIdentity(entries);
    // The installed forward-only XML parser needs whitespace between fields.
    return '<?xml version="1.0" encoding="utf-8"?>\n<Assets>\n' + entries.map(entry => '  <Asset>\n'
        + ['Name', 'Container', 'Type', 'PathID', 'Source'].map(field => `    <${field}>${escapeXml(entry[field] ?? '')}</${field}>`).join('\n')
        + '\n  </Asset>').join('\n') + '\n</Assets>\n';
}
function prepare(options, allowedTypes, raw = false) {
    const {entries, studio, game, output, selection = 'preserve', timeoutMs = 120000, inputs = []} = options;
    assert(studio && game && output, 'studio, game and new output directory are required (no implicit paths)');
    assert(Array.isArray(entries) && entries.length, 'nonempty exact entries required');
    assert(['preserve', 'largest'].includes(selection), 'selection must be preserve or largest');
    assert(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 3600000, 'invalid timeoutMs');
    assertNoSymlinks(output); assert(!fs.existsSync(output), 'Extraction output already exists; use a new directory');
    const normalized = [], identities = new Set();
    for (const entry of entries) {
        assert(allowedTypes.includes(entry.Type), `unsupported type: ${entry.Type}`);
        // Raw outputs are numbered, not named from assets. Components may have no name.
        if (raw) assert(typeof entry.Name === 'string' && entry.Name.length <= 4096 && !entry.Name.includes('\0'), 'invalid raw asset name');
        else {
            const parsed = imageName(entry.Name);
            assert(parsed.name === entry.Name && !parsed.reason, 'unsafe exact asset name');
        }
        const PathID = canonicalPathID(entry.PathID);
        assert(typeof entry.Source === 'string' && path.isAbsolute(entry.Source), 'Source must be absolute');
        const source = assertNoSymlinks(entry.Source);
        assert(fs.statSync(source).isFile(), 'Source must be a regular file');
        assert(!within(path.dirname(source), output) && !within(output, source), 'output must be outside source directory');
        assert(!fs.readdirSync(path.dirname(source)).some(n => /\.split/i.test(n)), 'Refuse split-file merging');
        const row = {...entry, Source: source, PathID};
        if (raw) assert(row.Offset !== undefined, 'Raw resource extraction requires exact Offset');
        if (row.Offset !== undefined) assert(Number.isSafeInteger(row.Offset) && row.Offset >= 0, 'Offset must be a safe nonnegative integer');
        const id = JSON.stringify([row.Source, row.Type, row.PathID, row.Offset, row.Name, row.Container]);
        if (!identities.has(id)) { identities.add(id); normalized.push(row); }
    }
    const inputFiles = [...new Set([...normalized.map(e => e.Source), ...inputs].map(f => path.resolve(f)))];
    if (!raw) assertXmlIdentity(normalized);
    for (const file of inputFiles) assert(!within(output, file), 'output overlaps input');
    return {entries: normalized, studio: path.resolve(studio), game, output: path.resolve(output), selection, timeoutMs,
        inputs: inputFiles.map(hashFile), entries_sha256: sha256(JSON.stringify(normalized))};
}
function unchanged(inputs) {
    for (const input of inputs) assert.equal(hashFile(input.file).sha256, input.sha256, `Input changed: ${input.file}`);
}
function batches(entries) {
    const result = [];
    for (const entry of entries) {
        let batch = result.find(rows => rows[0].Source === entry.Source && rows[0].Type === entry.Type
            && rows.length < 80 && !rows.some(r => r.Name === entry.Name)
            && rows.reduce((n,r) => n + r.Name.length + 2, 0) + entry.Name.length < 6000);
        if (!batch) result.push(batch = []);
        batch.push(entry);
    }
    return result;
}
function extractResources(options = {}) {
    checkTypeTree(options.includeTypeTree, 'images');
    const plan = prepare(options, ['Sprite', 'Texture2D']);
    const executable = path.join(plan.studio, 'AnimeStudio.CLI.exe');
    const tool = hashFile(executable);
    const assembly = hashFile(path.join(plan.studio, 'bin', 'AnimeStudio.dll'));
    const cli = hashFile(path.join(plan.studio, 'bin', 'AnimeStudio.CLI.dll'));
    const help = runProcess(executable, ['--help'], {timeoutMs: Math.min(plan.timeoutMs, 30000)});
    for (const flag of ['--map_op', '--map_type', '--map_name', '--types', '--names', '--group_assets', '--export_type']) {
        assert(help.includes(flag), `Installed AnimeStudio does not advertise ${flag}`);
    }
    newDirectory(plan.output);
    writeJson(path.join(plan.output, 'extraction-plan.json'), plan);
    const report = {schema: 1, kind: 'images', status: 'failed', ...plan, tool, assembly, cli, batches: []};
    try {
        for (const [index, entries] of batches(plan.entries).entries()) {
            const label = String(index + 1).padStart(4, '0');
            const xml = path.join(plan.output, label + '.xml'), output = path.join(plan.output, label);
            fs.writeFileSync(xml, assetMapXml(entries), {flag: 'wx'});
            const types = entries[0].Type === 'Sprite' ? ['Texture2D:Parse', 'Sprite:Both'] : ['Texture2D:Both', 'Sprite:Parse'];
            const args = [xml, output, '--game', plan.game, '--map_op', 'Load,AssetMap', '--map_type', 'XML', '--map_name', xml,
                '--types', ...types, '--names', '\\A(?:' + entries.map(e => escapeRegex(e.Name)).join('|') + ')\\z',
                '--group_assets', 'BySource', '--export_type', 'Convert'];
            report.batches.push({label, entries, xml, output, arguments: args});
            runProcess(executable, args, {timeoutMs: plan.timeoutMs, log: path.join(plan.output, label + '.log')});
            // A zero exit code is insufficient: validate each batch's exact named output.
            const validated = importResourceImages({directories: [output], wanted: entries.map(e => e.Name), selection: plan.selection,
                validateCandidate({file}) {
                    assert(file.split(path.sep).includes(path.basename(entries[0].Source) + '_export'), 'PNG from unexpected source block');
                }});
            assert.equal(validated.candidates.length, new Set(entries.map(e => e.Name)).size, `Incomplete extraction batch ${label}`);
            assert(!validated.diagnostics.some(d => d.reason === 'invalid_png'), `Invalid PNG in batch ${label}`);
            report.batches.at(-1).validation = validated;
        }
        report.validation = importResourceImages({directories: report.batches.map(b => b.output),
            wanted: [...new Set(plan.entries.map(e => e.Name))], selection: plan.selection});
        unchanged([...plan.inputs, tool, assembly, cli]);
        report.status = 'complete';
    } catch (error) {
        report.error = {code: error.code, message: error.message};
        writeJson(path.join(plan.output, 'extraction-report.json'), report);
        throw error;
    }
    writeJson(path.join(plan.output, 'extraction-report.json'), report);
    return report;
}
function readAssetMap({studio, map, output, types = ['Sprite', 'Texture2D'], names, pathIDs, containers, timeoutMs = 120000, dotnet} = {}) {
    assert(studio && map && output, 'studio, map, output are required');
    assert(Array.isArray(types) && types.length && types.every(t => /^[A-Za-z][A-Za-z0-9]*$/.test(t)), 'invalid types');
    assert(names === undefined || Array.isArray(names) && names.every(n => typeof n === 'string' && n.length), 'invalid names');
    assert(pathIDs === undefined || Array.isArray(pathIDs), 'pathIDs must be an array of lossless Int64 strings');
    if (pathIDs) pathIDs = pathIDs.map(canonicalPathID);
    assert(containers === undefined || Array.isArray(containers) && containers.every(value => typeof value === 'string' && value.length), 'invalid containers');
    assertNoSymlinks(output); assert(!fs.existsSync(output), 'Map output already exists');
    const input = hashFile(map), tool = hashFile(path.join(studio, 'bin', 'AnimeStudio.dll'));
    runBridge({mode: 'map', studio: path.resolve(studio), map: path.resolve(map), output: path.resolve(output), types, names, pathIDs, containers}, {timeoutMs, dotnet});
    unchanged([input, tool]);
    const result = JSON.parse(fs.readFileSync(output, 'utf8').replace(/^\uFEFF/, ''));
    assert.equal(result.sha256, input.sha256, 'Map input hash mismatch');
    return result;
}
const serializedTypes = ['GameObject', 'Transform', 'RectTransform', 'MonoBehaviour', 'MonoScript',
    'Material', 'Shader', 'Mesh', 'Sprite', 'Texture2D', 'TextAsset', 'MiHoYoBinData'];
function extractLuaResources(options = {}) { return extractBytes(options, 'lua'); }
function extractMeshResources(options = {}) { return extractBytes(options, 'mesh'); }
function extractSpriteResources(options = {}) { return extractBytes(options, 'sprite'); }
function extractRawResources(options = {}) {
    assert(['serialized', 'payload'].includes(options.format), 'Raw format must explicitly be serialized or payload');
    return extractBytes(options, options.format);
}
function checkTypeTree(includeTypeTree, format) {
    assert(includeTypeTree === undefined || typeof includeTypeTree === 'boolean', 'includeTypeTree must be boolean');
    assert(!includeTypeTree || format === 'serialized', 'includeTypeTree requires serialized format');
}
function extractBytes(options, format) {
    checkTypeTree(options.includeTypeTree, format);
    const plan = {...prepare(options, format === 'sprite' ? ['Sprite'] : format === 'mesh' ? ['Mesh'] : format === 'serialized' ? serializedTypes : format === 'payload' ? ['TextAsset', 'MiHoYoBinData', 'Texture2D'] : ['TextAsset', 'MiHoYoBinData'], true),
        format, includeTypeTree: options.includeTypeTree === true};
    const tool = hashFile(path.join(plan.studio, 'bin', 'AnimeStudio.dll'));
    newDirectory(plan.output);
    const request = path.join(plan.output, 'extraction-plan.json');
    writeJson(request, plan);
    const report = {schema: 1, kind: format === 'lua' ? 'lua' : 'raw', ...plan, tool, status: 'failed', resources: []};
    try {
        const bridge = runBridge({mode: format === 'lua' ? 'lua' : 'raw', studio: plan.studio, request, output: plan.output},
            {timeoutMs: plan.timeoutMs, dotnet: options.dotnet, log: path.join(plan.output, 'raw-extract.log')});
        report.bridge = bridge.bridge; report.runtime = bridge.runtime;
        const payload = JSON.parse(fs.readFileSync(path.join(plan.output, 'raw-resources.json'), 'utf8').replace(/^\uFEFF/, ''));
        assert.equal(payload.length, plan.entries.length, 'Incomplete raw extraction');
        for (let index = 0; index < payload.length; index++) {
            const item = payload[index], entry = plan.entries[index];
            assert.equal(item.Name, entry.Name); assert.equal(item.PathID, entry.PathID);
            const label = String(index + 1).padStart(4, '0');
            assert.equal(item.file, `${label}.${format === 'lua' ? 'luac' : format === 'payload' ? 'bin' : format === 'mesh' ? 'mesh.json' : format === 'sprite' ? 'sprite.json' : 'serialized.bin'}`, 'Unexpected raw output path');
            const file = path.join(plan.output, item.file), identity = hashFile(file);
            if (format === 'lua') {
                const handle = fs.openSync(file, 'r'), header = Buffer.alloc(4);
                try { fs.readSync(handle, header, 0, 4, 0); } finally { fs.closeSync(handle); }
                assert(header.equals(Buffer.from([0x1b, 0x4c, 0x75, 0x61])), 'Not raw Lua bytecode');
            }
            const resource = {...entry, ...identity};
            if (format !== 'lua') {
                assert.equal(item.metadata, `${label}.metadata.json`, 'Unexpected metadata output path');
                resource.metadata = hashFile(path.join(plan.output, item.metadata));
                const metadata = JSON.parse(fs.readFileSync(resource.metadata.file, 'utf8'));
                for (const field of ['Name', 'Type', 'Source', 'Offset', 'PathID']) assert.equal(metadata.entry[field], entry[field], `Raw metadata ${field} mismatch`);
                assert.equal(metadata.format, format); assert.equal(metadata.bytes, identity.bytes);
                if (metadata.typeTree.status === 'exported') {
                    assert(plan.includeTypeTree, 'Unrequested type tree');
                    assert.equal(metadata.typeTree.file, `${label}.typetree.txt`, 'Unexpected type tree output path');
                    resource.typeTree = hashFile(path.join(plan.output, metadata.typeTree.file));
                } else assert.equal(metadata.typeTree.status, plan.includeTypeTree ? 'unavailable' : 'not-requested', 'Unexpected type tree status');
            }
            report.resources.push(resource);
        }
        unchanged([...plan.inputs, tool]); report.status = 'complete';
    } catch (error) {
        report.error = {code: error.code, message: error.message};
        writeJson(path.join(plan.output, 'extraction-report.json'), report); throw error;
    }
    writeJson(path.join(plan.output, 'extraction-report.json'), report); return report;
}
module.exports = {assetMapXml, extractResources, extractLuaResources, extractRawResources, extractMeshResources, extractSpriteResources, readAssetMap};

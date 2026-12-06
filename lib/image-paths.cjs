'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {readAssetMap, extractRawResources, extractResources} = require('./extract.cjs');
const {compareImageSize, validatePng} = require('./images.cjs');
const {hashFile, assertNoSymlinks, within, newDirectory, writeJson} = require('./safety.cjs');
const imageTypes = ['Sprite', 'Texture2D'];
const source = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
const exactKey = entry => JSON.stringify([source(entry.Source), entry.Offset, entry.PathID, entry.Type]);
const xmlKey = entry => JSON.stringify([source(entry.Source), entry.PathID, entry.Type, entry.Name]);

function normalizeImageResourcePath(value) {
    assert(typeof value === 'string' && value === value.trim() && value.length <= 1024, 'Expected a full image resource path');
    const full = value.replaceAll('\\', '/'), parts = full.split('/');
    assert(parts.length >= 2 && parts.every(part => part && part !== '.' && part !== '..')
        && !/[:\x00-\x1f<>?*#|"']/.test(full), 'Expected a full image resource path without traversal');
    return full;
}

// An XML batch by itself proves a requested name and source block, not the
// serialized file at the requested offset. Verify the CAB recorded by a raw read.
function findExportedImageCandidates(batches, entry, {name = entry.Name, serializedFile} = {}) {
    const key = exactKey(entry), sourceFolder = path.basename(entry.Source) + '_export';
    const candidates = new Map();
    for (const batch of batches) {
        if (!batch.entries.some(row => row.Name === name && exactKey(row) === key)) continue;
        const report = batch.validation;
        const images = report.candidates
            ? report.candidates.filter(row => row.name === name).flatMap(row => row.images) : report.images;
        for (const image of images) {
            const file = path.resolve(image.file), folder = path.dirname(file);
            if (image.name !== name || path.basename(path.dirname(folder)) !== sourceFolder
                || (serializedFile && path.basename(folder).toLowerCase() !== serializedFile.toLowerCase())
                || (batch.output && !within(batch.output, file))) continue;
            candidates.set(file, image);
        }
    }
    return [...candidates.values()];
}

// The port's XML cannot represent Offset. Keep conflicting XML identities in
// separate invocations and reject any PNG that still came from the wrong CAB.
function extractionGroups(entries) {
    const groups = [];
    for (const entry of entries) {
        const key = xmlKey(entry);
        let group = groups.find(group => !group.keys.has(key));
        if (!group) groups.push(group = {keys: new Set(), entries: []});
        group.keys.add(key); group.entries.push(entry);
    }
    return groups.map(group => group.entries);
}

/** Full paths (not names) select assets. Bindings are optional caller-verified
 * full-path evidence for maps with hashed Container values. Never match a
 * truncated path hash by itself. All native objects still get CAB validation. */
function extractImagesByPath({requests, map, bindings, resourceRoot, output, inputs = [], ...options} = {},
    tools = {readAssetMap, extractRawResources, extractResources}) {
    assert(Array.isArray(requests) && requests.length, 'Expected nonempty image path requests');
    const queries = requests.map(request => {
        if (typeof request === 'string') request = {path: request};
        assert(request && typeof request === 'object', 'Invalid image path request');
        assert(Object.keys(request).every(key => key === 'path' || key === 'type'), 'Image path requests accept only path and type');
        const {type} = request;
        assert(type === undefined || imageTypes.includes(type), 'Invalid image path object type');
        return {path: normalizeImageResourcePath(request.path), ...(type && {type})};
    });
    assert(map && output && resourceRoot, 'map, resourceRoot and new output directory are required');
    assert(bindings === undefined || bindings instanceof Map, 'Expected caller-verified path bindings');
    const root = assertNoSymlinks(resourceRoot), origin = hashFile(map);
    assert(!within(root, output) && !within(output, root), 'Image path output overlaps client resources');
    output = newDirectory(output);
    const literal = [...new Set(queries.map(row => row.path))].filter(value => !bindings?.has(value));
    const evidence = [...inputs, map];
    let entries = [];
    if (literal.length) {
        const file = path.join(output, 'asset-map.json');
        const containers = [...new Set(literal.flatMap(path => [path, path.replaceAll('/', '\\')]))];
        const report = tools.readAssetMap({...options, map, output: file, containers, types: imageTypes});
        assert.equal(source(report.map), source(map), 'Wrong image path asset map');
        assert.equal(report.sha256, origin.sha256, 'Image path asset map changed');
        entries = report.entries;
        evidence.push(file);
    }
    const all = new Map();
    const plans = queries.map(query => {
        const matches = new Map();
        for (const row of bindings?.get(query.path) || entries.filter(row => row.Container?.replaceAll('\\', '/') === query.path)) {
            if (!imageTypes.includes(row.Type) || query.type && query.type !== row.Type) continue;
            assert(typeof row.Source === 'string' && path.isAbsolute(row.Source)
                && Number.isSafeInteger(row.Offset) && row.Offset >= 0, 'Expected an exact asset-map source and offset');
            const file = assertNoSymlinks(row.Source);
            assert(file !== root && within(root, file), 'Image path source outside configured resourceRoot: ' + file);
            const key = exactKey(row), prior = all.get(key);
            assert(!prior || prior.Name === row.Name, 'Inconsistent name for an exact image object');
            all.set(key, row); matches.set(key, row);
        }
        assert(matches.size, 'Image path not found: ' + query.path + (query.type ? ' (' + query.type + ')' : ''));
        return {query, entries: [...matches.values()]};
    });
    const raw = tools.extractRawResources({...options, entries: [...all.values()], inputs: evidence,
        output: path.join(output, 'serialized'), format: 'serialized'});
    assert.equal(raw.status, 'complete', 'Incomplete image path source read');
    const origins = new Map(raw.resources.map(row => [exactKey(row), row]));
    const batches = extractionGroups([...all.values()]).flatMap((entries, index) => {
        const result = tools.extractResources({...options, entries, inputs: evidence, selection: 'preserve',
            output: path.join(output, 'images-' + index)});
        assert.equal(result.status, 'complete', 'Incomplete image path extraction');
        return result.batches;
    });
    const verified = new Map();
    for (const [key, entry] of all) {
        const row = origins.get(key);
        assert(row?.metadata, 'Missing exact image path source metadata');
        assert.equal(hashFile(row.metadata.file).sha256, row.metadata.sha256, 'Image path source metadata changed');
        const metadata = JSON.parse(fs.readFileSync(row.metadata.file, 'utf8'));
        assert.equal(exactKey(metadata.entry), key, 'Wrong serialized image path identity');
        const cab = metadata.serializedFile?.name;
        assert(cab, 'Missing serialized image path CAB');
        const candidates = findExportedImageCandidates(batches, entry, {serializedFile: cab});
        assert(candidates.length, 'No PNG from the exact serialized CAB for ' + entry.Name);
        verified.set(key, candidates.map(image => ({entry, image, serializedFile: cab})));
    }
    const images = plans.map(({query, entries}) => {
        const candidates = entries.flatMap(entry => verified.get(exactKey(entry)));
        candidates.sort((a, b) => compareImageSize(a.image, b.image));
        const best = candidates[0];
        const checked = validatePng(fs.readFileSync(best.image.file));
        assert.equal(checked.sha256, best.image.sha256, 'Selected image path PNG changed');
        return {path: query.path, ...best};
    });
    assert.equal(hashFile(map).sha256, origin.sha256, 'Image path asset map changed');
    const file = path.join(output, 'image-paths.json');
    writeJson(file, {schema: 1, requests: queries, images});
    return {file, images};
}

module.exports = {normalizeImageResourcePath, findExportedImageCandidates, extractImagesByPath};

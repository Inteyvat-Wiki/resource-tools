'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {hashFile, assertNoSymlinks, within, newDirectory, writeJson} = require('./safety.cjs');
const {runBridge} = require('./bridge.cjs');
const sourceKey = source => process.platform === 'win32' ? path.resolve(source).toLowerCase() : path.resolve(source);
const fileKey = file => JSON.stringify([sourceKey(file.Source), file.Offset]);
const cabKey = name => /^cab-[0-9a-f]{32}$/i.test(name) ? name.toLowerCase() : name;
function int64(value) {
    assert(typeof value === 'string' && /^(?:0|-?[1-9]\d*)$/.test(value)
        && BigInt(value) >= -(1n << 63n) && BigInt(value) < (1n << 63n), 'PathID must be a canonical lossless Int64 string');
}
function location(value) {
    assert(typeof value.Source === 'string' && path.isAbsolute(value.Source), 'Source must be absolute');
    assert(Number.isSafeInteger(value.Offset) && value.Offset >= 0, 'Offset must be a safe nonnegative integer');
}
function validateInventory(inventory) {
    assert(inventory?.schema === 1 && Array.isArray(inventory.files), 'Unsupported inventory schema');
    for (const file of inventory.files) {
        location(file);
        assert(typeof file.metadata?.name === 'string' && file.metadata.name.length, 'Missing serialized-file name');
        assert(Array.isArray(file.metadata.externals) && Array.isArray(file.objects), 'Missing object/reference table');
        for (const [index, ref] of file.metadata.externals.entries()) {
            assert(ref.fileID === index + 1 && typeof ref.fileName === 'string' && ref.fileName.length, 'Invalid ordered external-reference table');
        }
        for (const object of file.objects) {
            int64(object.PathID);
            if (object.Name !== undefined) assert(typeof object.Name === 'string', 'Invalid inventory object name');
            if (object.nameError !== undefined) assert(typeof object.nameError === 'string', 'Invalid inventory name error');
            assert(typeof object.Type === 'string' && object.Type.length && Number.isInteger(object.classID), 'Invalid object type');
            assert(typeof object.byteStart === 'string' && /^(?:0|[1-9]\d*)$/.test(object.byteStart), 'byteStart must be a nonnegative decimal string');
            assert(Number.isSafeInteger(object.bytes) && object.bytes >= 0, 'Invalid object byte size');
        }
    }
    return inventory;
}
function inspectResourceFiles({sources, studio, game, output, inputs = [], timeoutMs = 120000, dotnet, nameTypes = []} = {}) {
    assert(Array.isArray(nameTypes) && nameTypes.every(type => ['GameObject','MonoScript'].includes(type)), 'Unsupported inventory name type');
    assert(studio && game && output, 'studio, game and new output directory are required');
    assert(Array.isArray(sources) && sources.length, 'Explicit nonempty source file list required');
    assert(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 3600000, 'Invalid timeoutMs');
    output = assertNoSymlinks(output); assert(!fs.existsSync(output), 'Inventory output already exists');
    const normalized = new Map();
    for (const source of sources) {
        assert(typeof source === 'string' && path.isAbsolute(source), 'Source must be absolute');
        const file = assertNoSymlinks(source);
        assert(fs.statSync(file).isFile(), 'Source must be a regular file');
        assert(!within(path.dirname(file), output) && !within(output, file), 'output overlaps source directory');
        assert(!fs.readdirSync(path.dirname(file)).some(n => /\.split/i.test(n)), 'Refuse split-file merging');
        normalized.set(sourceKey(file), file);
    }
    const inputFiles = [...new Set([...normalized.values(), ...inputs].map(file => path.resolve(file)))];
    for (const file of inputFiles) assert(!within(output, file), 'output overlaps input');
    const plan = {sources:[...normalized.values()], studio:path.resolve(studio), game, output,
        inputs:inputFiles.map(hashFile), timeoutMs, nameTypes};
    const tool = hashFile(path.join(plan.studio, 'bin/AnimeStudio.dll'));
    newDirectory(output); writeJson(path.join(output, 'inspection-plan.json'), plan);
    const report = {schema:1, kind:'inventory', status:'failed', ...plan, tool};
    let inventory;
    try {
        const inventoryPath = path.join(output, 'inventory.json');
        const bridge = runBridge({mode:'inspect', sources:plan.sources, studio:plan.studio, game, output:inventoryPath, nameTypes},
            {dotnet, timeoutMs, log:path.join(output, 'inspection.log')});
        report.bridge = bridge.bridge; report.runtime = bridge.runtime;
        report.inventory = hashFile(inventoryPath);
        inventory = validateInventory(JSON.parse(fs.readFileSync(inventoryPath, 'utf8')));
        const seenSources = new Set();
        for (const file of inventory.files) {
            assert(normalized.has(sourceKey(file.Source)), 'Inventory includes an unrequested source');
            seenSources.add(sourceKey(file.Source));
        }
        assert.equal(seenSources.size, normalized.size, 'Incomplete source inventory');
        for (const input of [...plan.inputs, tool]) assert.equal(hashFile(input.file).sha256, input.sha256, 'Inventory input changed');
        report.fileCount = inventory.files.length;
        report.objectCount = inventory.files.reduce((sum, file) => sum + file.objects.length, 0);
        report.status = 'complete';
    } catch (error) {
        report.error = {code:error.code, message:error.message};
        writeJson(path.join(output, 'inspection-report.json'), report); throw error;
    }
    writeJson(path.join(output, 'inspection-report.json'), report);
    return {report, inventory};
}
function createResourceIndex(inventory) {
    // Capture an immutable snapshot, not references that callers can mutate after validation.
    const {files} = validateInventory(structuredClone(inventory));
    const locations = new Map(), names = new Map(), objects = new Map();
    const add = (map, key, value) => { if (!map.has(key)) map.set(key, []); map.get(key).push(value); };
    for (const file of files) {
        add(locations, fileKey(file), file); add(names, cabKey(file.metadata.name), file);
        const byID = new Map(); for (const object of file.objects) add(byID, object.PathID, object);
        objects.set(file, byID);
    }
    return Object.freeze({resolve({Source, Offset, fileID, PathID}) {
        location({Source, Offset}); int64(PathID);
        assert(Number.isSafeInteger(fileID) && fileID >= 0, 'fileID must be a nonnegative integer');
        if (PathID === '0') return {status:'null'};
        const origin = locations.get(fileKey({Source, Offset})) || [];
        if (origin.length !== 1) return {status:origin.length ? 'ambiguous-origin' : 'missing-origin'};
        let targets = origin;
        if (fileID !== 0) {
            const external = origin[0].metadata.externals[fileID - 1];
            if (!external) return {status:'invalid-file-id'};
            targets = names.get(cabKey(external.fileName)) || [];
        }
        if (targets.length !== 1) return {status:targets.length ? 'ambiguous-file' : 'missing-file'};
        const file = targets[0], matches = objects.get(file).get(PathID) || [];
        if (matches.length !== 1) return {status:matches.length ? 'ambiguous-object' : 'missing-object'};
        const object = matches[0];
        return {status:'resolved', entry:{Name:'', Source:file.Source, Offset:file.Offset, Type:object.Type, PathID},
            object:{...object}, serializedFile:file.metadata.name};
    }});
}
module.exports = {inspectResourceFiles, createResourceIndex};

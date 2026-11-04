'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const child = require('node:child_process');
const {extractRawResources} = require('../index.cjs');
const {extraction} = require('./fixtures.cjs');

function setup(t, format = 'serialized') {
    const options = {...extraction(t, ['']), format, dotnet: 'synthetic-dotnet'};
    options.entries[0].Type = format === 'payload' ? 'MiHoYoBinData' : 'RectTransform';
    options.entries[0].PathID = '-4012989001982442076';
    return options;
}
function emit(options, {treeStatus = 'not-requested', treeFile = '0001.typetree.txt', change = () => {}} = {}) {
    const file = options.format === 'payload' ? '0001.bin' : '0001.serialized.bin';
    fs.writeFileSync(path.join(options.output, file), Buffer.from([3, 0, 255, 128]));
    const metadata = {schema:1, format:options.format, entry:options.entries[0], bytes:4,
        typeTree:{status:treeStatus, ...(treeStatus === 'exported' ? {file:treeFile} : {})},
        serializedFile:{name:'CAB-synthetic', unityVersion:'fixture', externals:[{fileID:1,fileName:'CAB-other',pathName:'archive:/CAB-other',guid:'fixture',type:0}]}};
    change(metadata);
    fs.writeFileSync(path.join(options.output, '0001.metadata.json'), JSON.stringify(metadata));
    if (treeStatus === 'exported' && treeFile === '0001.typetree.txt') fs.writeFileSync(path.join(options.output, treeFile), 'm_PathID = -4012989001982442076');
    fs.writeFileSync(path.join(options.output, 'raw-resources.json'), JSON.stringify([
        {Name:options.entries[0].Name,PathID:options.entries[0].PathID,file,metadata:'0001.metadata.json'}]));
    return {status:0};
}
test('serialized objects preserve unnamed component identity and external-reference metadata', t => {
    const options = setup(t); options.includeTypeTree = true;
    t.mock.method(child, 'spawnSync', (_, args, spawnOptions) => {
        assert.equal(JSON.parse(spawnOptions.input).mode, 'raw');
        return emit(options, {treeStatus:'exported'});
    });
    const report = extractRawResources(options);
    assert.equal(report.status, 'complete'); assert.equal(report.kind, 'raw');
    assert.equal(report.resources[0].PathID, '-4012989001982442076');
    assert.equal(report.resources[0].bytes, 4);
    assert(report.resources[0].metadata.sha256); assert(report.resources[0].typeTree.sha256);
});
test('missing type trees are explicit, not empty successful decodings', t => {
    const options = setup(t); options.includeTypeTree = true;
    t.mock.method(child, 'spawnSync', () => emit(options, {treeStatus:'unavailable'}));
    const report = extractRawResources(options);
    assert.equal(report.status, 'complete'); assert.equal(report.resources[0].typeTree, undefined);
    assert.equal(JSON.parse(fs.readFileSync(report.resources[0].metadata.file)).typeTree.status, 'unavailable');
});
test('payload extraction is explicit, binary preserving and not a Lua claim', t => {
    const options = setup(t, 'payload');
    t.mock.method(child, 'spawnSync', () => emit(options));
    const report = extractRawResources(options);
    assert.equal(report.format, 'payload'); assert.match(report.resources[0].file, /0001\.bin$/);
    assert.deepEqual(fs.readFileSync(report.resources[0].file), Buffer.from([3,0,255,128]));
});
test('raw format, type, exact offset and Int64 are validated before extraction', t => {
    const options = setup(t);
    assert.throws(() => extractRawResources({...options,format:undefined}), /explicitly/);
    assert.throws(() => extractRawResources({...options,format:'payload'}), /unsupported type/);
    assert.throws(() => extractRawResources({...options,entries:[{...options.entries[0],Offset:undefined}]}), /exact Offset/);
    assert.throws(() => extractRawResources({...options,entries:[{...options.entries[0],PathID:-4012989001982442076}]}), /lossless/);
    assert.throws(() => extractRawResources({...options,format:'payload',includeTypeTree:true}), /not payloads/);
    assert(!fs.existsSync(options.output));
});
test('raw metadata mismatches and output traversal fail with retained reports', t => {
    const options = setup(t);
    t.mock.method(child, 'spawnSync', () => emit(options, {change:meta => {meta.entry = {...meta.entry, Offset:999};}}));
    assert.throws(() => extractRawResources(options), /Offset mismatch/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(options.output,'extraction-report.json'))).status, 'failed');
    const other = setup(t); other.includeTypeTree = true;
    t.mock.method(child, 'spawnSync', () => emit(other, {treeStatus:'exported',treeFile:'../escape.txt'}));
    assert.throws(() => extractRawResources(other), /type tree output path/);
});

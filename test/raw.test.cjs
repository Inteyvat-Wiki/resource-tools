'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const child = require('node:child_process');
const {extractRawResources, extractLuaResources, extractMeshResources, extractSpriteResources, extractResources,
    createResourceIndex} = require('../index.cjs');
const {sha256} = require('../lib/safety.cjs');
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
test('raw plan, bridge metadata, result and inventory share one signed Int64 identity', t => {
    const options = setup(t), id = '-9223372036854775808', alias = '-0' + id.slice(1);
    const entry = {...options.entries[0], PathID:alias};
    options.entries = [entry, {...entry, PathID:id}];
    t.mock.method(child, 'spawnSync', (_, args, opts) => {
        const plan = JSON.parse(fs.readFileSync(JSON.parse(opts.input).request));
        assert.deepEqual(plan.entries, [{...entry, PathID:id}]);
        assert.equal(plan.entries_sha256, sha256(JSON.stringify(plan.entries)));
        return emit(plan); // Like the bridge, write the plan entry and a canonical result ID.
    });
    const report = extractRawResources(options);
    const [resource] = report.resources, meta = JSON.parse(fs.readFileSync(resource.metadata.file));
    const index = createResourceIndex({schema:1,files:[{Source:entry.Source,Offset:entry.Offset,
        metadata:meta.serializedFile,objects:[{Type:entry.Type,PathID:id,classID:224,byteStart:'0',bytes:4}]}]});
    assert.equal(report.entries[0].PathID, id);
    assert.equal(resource.PathID, id);
    assert.equal(index.resolve({...meta.entry,fileID:0}).entry.PathID, id);
    assert.equal(entry.PathID, alias); // Never rewrite caller-owned inputs.
});
test('an adjacent negative Int64 in the bridge result is a different resource', t => {
    const options = setup(t);
    t.mock.method(child, 'spawnSync', () => emit({...options,
        entries:[{...options.entries[0], PathID:'-4012989001982442075'}]}));
    assert.throws(() => extractRawResources(options), /-4012989001982442075/);
    const failed = JSON.parse(fs.readFileSync(path.join(options.output,'extraction-report.json')));
    assert.equal(failed.status, 'failed');
    assert.deepEqual(failed.resources, []);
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
    assert.throws(() => extractRawResources({...options,format:'payload',includeTypeTree:true}), /requires serialized/);
    assert(!fs.existsSync(options.output));
});
test('each extractor enforces its Offset and type-tree contract before running a tool', t => {
    const options = setup(t);
    t.mock.method(child,'spawnSync',()=>assert.fail('must not spawn'));
    for (const [extract, Type, format] of [[extractResources,'Sprite','images'],[extractLuaResources,'TextAsset','lua'],
        [extractMeshResources,'Mesh','mesh'],[extractSpriteResources,'Sprite','sprite'],
        [extractRawResources,'Texture2D','payload'],[extractRawResources,'RectTransform','serialized']]) {
        const row = {...options.entries[0],Name:'UI_Test',Type}, plan = {...options,format,entries:[row]};
        assert.throws(()=>extract({...plan,includeTypeTree:'false'}), /must be boolean/);
        if (format !== 'serialized') assert.throws(()=>extract({...plan,includeTypeTree:true}), /requires serialized/);
        if (format !== 'images') assert.throws(()=>extract({...plan,entries:[{...row,Offset:undefined}]}), /exact Offset/);
        for (const Offset of [-1,1.5,2**53]) assert.throws(()=>extract({...plan,entries:[{...row,Offset}]}), /safe nonnegative/);
        assert(!fs.existsSync(options.output));
    }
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

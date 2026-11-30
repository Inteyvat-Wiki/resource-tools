'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const child = require('node:child_process');
const {inspectResourceFiles, createResourceIndex} = require('../index.cjs');
const {extraction} = require('./fixtures.cjs');
const cabA = 'CAB-0123456789abcdef0123456789abcdef', cabB = 'CAB-fedcba9876543210fedcba9876543210';
function object(id = '-4012989001982442076') { return {PathID:id, Type:'RectTransform', classID:224, byteStart:'9007199254740993', bytes:128}; }
function file(source, name = cabA, offset = 10) {
    return {Source:source,Offset:offset,metadata:{name,unityVersion:'fixture',formatVersion:17,endianness:0,targetPlatform:'fixture',externals:[]},objects:[object()]};
}
function fixture(t) {
    const options = extraction(t), source = options.entries[0].Source;
    return {options:{...options,sources:[source],dotnet:'synthetic-dotnet'}, inventory:{schema:1,files:[file(source)]}};
}
test('inventory includes unnamed objects with lossless IDs, hashes and immutable output', t => {
    const {options,inventory} = fixture(t);
    t.mock.method(child, 'spawnSync', (_, args, opts) => {
        const request = JSON.parse(opts.input); assert.equal(request.mode,'inspect'); assert.deepEqual(request.sources,options.sources);
        fs.writeFileSync(request.output,JSON.stringify(inventory)); return {status:0};
    });
    const result = inspectResourceFiles(options);
    assert.equal(result.report.status,'complete'); assert.equal(result.report.objectCount,1);
    assert.equal(result.inventory.files[0].objects[0].byteStart,'9007199254740993');
    assert(result.report.inventory.sha256); assert.throws(()=>inspectResourceFiles(options),/already exists/);
});
test('inventory refuses unsafe sources and partial, unexpected or changed inputs', t => {
    const {options,inventory} = fixture(t);
    assert.throws(()=>inspectResourceFiles({...options,sources:['relative.blk']}),/absolute/);
    assert.throws(()=>inspectResourceFiles({...options,sources:[]}),/nonempty/);
    assert.throws(()=>inspectResourceFiles({...options,output:path.join(path.dirname(options.sources[0]),'out')}),/overlaps/);
    t.mock.method(child,'spawnSync',(_,args,opts)=>{
        fs.writeFileSync(JSON.parse(opts.input).output,JSON.stringify({schema:1,files:[]})); return {status:0};
    });
    assert.throws(()=>inspectResourceFiles(options),/Incomplete/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(options.output,'inspection-report.json'))).status,'failed');
    t.mock.method(child,'spawnSync',(_,args,opts)=>{
        const unexpected=structuredClone(inventory); unexpected.files[0].Source=path.join(path.dirname(options.sources[0]),'other.blk');
        fs.writeFileSync(JSON.parse(opts.input).output,JSON.stringify(unexpected)); return {status:0};
    });
    assert.throws(()=>inspectResourceFiles({...options,output:options.output+'-unexpected'}),/unrequested/);
    const changed = {...options,output:options.output+'-changed'};
    t.mock.method(child,'spawnSync',(_,args,opts)=>{
        fs.writeFileSync(JSON.parse(opts.input).output,JSON.stringify(inventory)); fs.appendFileSync(options.sources[0],'changed'); return {status:0};
    });
    assert.throws(()=>inspectResourceFiles(changed),/input changed/);
    fs.writeFileSync(options.sources[0]+'.split0','piece');
    assert.throws(()=>inspectResourceFiles({...options,output:options.output+'-split'}),/split/);
});
test('PPtr resolution uses local origin or ordered external CAB, never name/tree order', t => {
    const {options,inventory} = fixture(t), first = inventory.files[0];
    const other = file(options.sources[0],cabB,20); inventory.files.push(other);
    first.metadata.externals = [{fileID:1,fileName:cabB.toLowerCase()}];
    const index = createResourceIndex(inventory), pointer = {Source:first.Source,Offset:10,fileID:1,PathID:object().PathID};
    assert.equal(index.resolve(pointer).entry.Offset,20);
    assert.equal(index.resolve({...pointer,fileID:0}).entry.Offset,10);
    assert.equal(index.resolve({...pointer,PathID:'0'}).status,'null');
    assert.equal(index.resolve({...pointer,fileID:2}).status,'invalid-file-id');
    assert.equal(index.resolve({...pointer,PathID:'42'}).status,'missing-object');
    assert.equal(index.resolve({...pointer,Offset:99}).status,'missing-origin');
    other.objects.length=0; // Index is a snapshot, not mutable input.
    assert.equal(index.resolve(pointer).status,'resolved');
    const result=index.resolve(pointer); result.entry.PathID='1';
    assert.equal(index.resolve(pointer).entry.PathID,object().PathID);
});
test('ambiguous or missing CABs and objects remain explicit, including duplicated versions', t => {
    const {options,inventory}=fixture(t), first=inventory.files[0];
    first.metadata.externals=[{fileID:1,fileName:cabB}];
    const p={Source:first.Source,Offset:10,fileID:1,PathID:object().PathID};
    assert.equal(createResourceIndex(inventory).resolve(p).status,'missing-file');
    inventory.files.push(file(options.sources[0],cabB,20),file(options.sources[0],cabB,30));
    assert.equal(createResourceIndex(inventory).resolve(p).status,'ambiguous-file');
    inventory.files.pop(); inventory.files[1].objects.push(object());
    assert.equal(createResourceIndex(inventory).resolve(p).status,'ambiguous-object');
    inventory.files.push(structuredClone(first));
    assert.equal(createResourceIndex(inventory).resolve({...p,fileID:0}).status,'ambiguous-origin');
});
test('same offsets and PathIDs in different bundles resolve by full source or external CAB identity', t => {
    const {options,inventory}=fixture(t), first=inventory.files[0];
    const second=file(path.join(path.dirname(options.sources[0]),'other-version',path.basename(first.Source)),cabB,first.Offset);
    inventory.files.unshift(second); // The unrelated same-offset file comes first.
    first.metadata.externals=[{fileID:1,fileName:cabB}];
    const pointer={Source:first.Source,Offset:first.Offset,fileID:0,PathID:object().PathID};
    const index=createResourceIndex(inventory);
    assert.equal(index.resolve(pointer).entry.Source,first.Source);
    assert.equal(index.resolve({...pointer,Source:second.Source}).entry.Source,second.Source);
    assert.equal(index.resolve({...pointer,fileID:1}).entry.Source,second.Source);
    assert.equal(index.resolve({...pointer,Source:first.Source+'.missing'}).status,'missing-origin');
    inventory.files.push(file(first.Source+'.duplicate',cabB,first.Offset));
    assert.equal(createResourceIndex(inventory).resolve({...pointer,fileID:1}).status,'ambiguous-file');
    inventory.files.push({...structuredClone(first),metadata:{...first.metadata,name:'CAB-other'}});
    assert.equal(createResourceIndex(inventory).resolve(pointer).status,'ambiguous-origin');
});
test('malformed or lossy references and reordered external tables are rejected', t => {
    const {inventory}=fixture(t), first=inventory.files[0], index=createResourceIndex(inventory);
    const p={Source:first.Source,Offset:10,fileID:0,PathID:'1'};
    for (const PathID of [123,'01','9223372036854775808']) assert.throws(()=>index.resolve({...p,PathID}),/Int64/);
    assert.throws(()=>index.resolve({...p,fileID:-1}),/fileID/);
    first.metadata.externals=[{fileID:2,fileName:cabB}];
    assert.throws(()=>createResourceIndex(inventory),/ordered/);
});

test('optional inventory names are exact strings and unsupported name types are rejected', t => {
    const {options,inventory} = fixture(t);
    assert.throws(()=>inspectResourceFiles({...options,nameTypes:['UnknownObject']}),/Unsupported/);
    inventory.files[0].objects[0].Name = 'LayeredMap_35102';
    t.mock.method(child,'spawnSync',(_,args,opts)=>{
        const request=JSON.parse(opts.input); assert.deepEqual(request.nameTypes,['GameObject','MonoScript']);
        fs.writeFileSync(request.output,JSON.stringify(inventory)); return {status:0};
    });
    const result=inspectResourceFiles({...options,nameTypes:['GameObject','MonoScript']});
    assert.equal(result.inventory.files[0].objects[0].Name,'LayeredMap_35102');
    const invalid=structuredClone(inventory); invalid.files[0].objects[0].Name=123;
    assert.throws(()=>createResourceIndex(invalid),/Invalid inventory object name/);
});

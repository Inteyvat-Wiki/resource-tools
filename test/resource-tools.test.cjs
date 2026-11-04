'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const child = require('node:child_process');
const api = require('../index.cjs');
const {runProcess} = require('../lib/safety.cjs');
const {png, workspace, extraction} = require('./fixtures.cjs');

test('CJS and ESM expose the same pure API', async () => {
    const esm = await import('../index.mjs');
    for (const name of Object.keys(api)) assert.equal(esm[name], api[name]);
    assert.equal(api.crc32(Buffer.from('123456789')), 0xcbf43926);
});
test('name safety and exact candidate priority retain original rules', () => {
    assert.deepEqual(api.imageName('folder\\UI_Exact.png'), {name:'UI_Exact'});
    for(const name of ['123','folder/123.png','0x1234','abcdef0123456789']) assert.equal(api.imageName(name).reason,'numeric_or_hash_not_resolved');
    for(const name of ['CON','nul.png','bad?.png','foo.','..','a\0b']) assert.equal(api.imageName(name).reason,'unsafe_filename');
    const entries = [{Type:28},{Type:213},{Type:'Sprite'}];
    assert.deepEqual(api.selectImageEntries(entries), entries.slice(1));
    assert.deepEqual(api.selectImageEntries([{Type:28}]), [{Type:28}]);
});
test('fast header selection accepts exactly 24 bytes; full validation refuses them', t => {
    const root = workspace(t), a=path.join(root,'a.png'), b=path.join(root,'b.png');
    fs.writeFileSync(a,png(8,8).subarray(0,24)); fs.writeFileSync(b,png(4,4).subarray(0,24));
    assert.deepEqual(api.readPngHeader(a), {width:8,height:8,pixels:64,bytes:24});
    assert(api.preferImage(a,b)); assert.throws(()=>api.validatePng(fs.readFileSync(a)),/truncated/);
    fs.writeFileSync(b,png(8,8).subarray(0,24)); assert(api.preferImage(a,b)); assert(!api.preferImage(b,a));
    fs.appendFileSync(b,Buffer.from([0])); assert(api.preferImage(b,a));
});
test('full PNG checks CRC, zlib, row filters, trailing bytes and Adam7', () => {
    assert.equal(api.validatePng(png()).height,3);
    assert.deepEqual(api.validatePng(new Uint8Array(png())), api.validatePng(png()));
    const padded = new Uint8Array(png().length + 7); padded.set(png(), 3);
    assert.deepEqual(api.validatePng(padded.subarray(3, -4)), api.validatePng(png()));
    assert.equal(api.validatePng(png(9,7,{interlace:1})).width,9);
    const corrupted=png(); corrupted[40]^=1; assert.throws(()=>api.validatePng(corrupted),/CRC/);
    assert.throws(()=>api.validatePng(png(2,3,{filter:5})),/filter/);
    assert.throws(()=>api.validatePng(Buffer.concat([png(),Buffer.from([1])])),/trailing/);
    assert.throws(()=>api.validatePng(png(2,3,{trailing:true})),/trailing compressed/);
    assert.throws(()=>api.validatePng(png().subarray(0,-1)),/truncated/);
});
test('default keeps conflicting candidates; largest explicitly selects pixels before bytes', t => {
    const root=workspace(t), a=path.join(root,'small'), b=path.join(root,'large'), output=path.join(root,'out');
    fs.mkdirSync(a); fs.mkdirSync(b);
    const small=png(52,64,{level:0}), large=png(206,248,{level:9}); assert(small.length>large.length);
    fs.writeFileSync(path.join(a,'UI_Test.png'),small); fs.writeFileSync(path.join(b,'UI_Test.png'),large);
    const options={directories:[a,b],wanted:['UI_Test']};
    const report=api.importResourceImages(options);
    assert.equal(report.candidates[0].images.length,2); assert.equal(report.images.length,0);
    assert.throws(()=>api.importResourceImages({...options,apply:true,output}),/ambiguous/);
    assert(!fs.existsSync(output));
    const applied=api.importResourceImages({...options,selection:'largest',apply:true,output});
    assert.equal(applied.imported,1); assert.deepEqual(fs.readFileSync(path.join(output,'UI_Test.png')),large);
    assert.throws(()=>api.importResourceImages({...options,selection:'largest',apply:true,output}),/new output/);
    assert.deepEqual(fs.readFileSync(path.join(a,'UI_Test.png')),small);
});
test('identical candidates coalesce without discarding provenance', t => {
    const root=workspace(t), dirs=['one','two'].map(n=>path.join(root,n));
    for(const dir of dirs) {fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'UI_Test.png'),png());}
    const report=api.importResourceImages({directories:dirs,wanted:['UI_Test']});
    assert.equal(report.images.length,1); assert.equal(report.candidates[0].images.length,2);
});
test('import rejects escape, case collisions, symlinks and incomplete extraction before copy', t => {
    const root=workspace(t), source=path.join(root,'input');fs.mkdirSync(source);
    const base={directories:[source],wanted:['UI_Test'],apply:true,output:path.join(root,'out')};
    assert.throws(()=>api.importResourceImages(base),/Incomplete/); assert(!fs.existsSync(base.output));
    assert.throws(()=>api.importResourceImages({...base,wanted:['../escape']}),/unsafe/);
    fs.writeFileSync(path.join(source,'UI_Test.png'),png());
    const second=path.join(root,'second'); fs.mkdirSync(second); fs.writeFileSync(path.join(second,'ui_test.png'),png());
    assert.throws(()=>api.importResourceImages({...base,directories:[source,second],wanted:['UI_Test','ui_test']}),/collision/);
});
test('symlink/junction inputs and output ancestors are refused', t => {
    const root=workspace(t), source=path.join(root,'input'); fs.mkdirSync(source);
    const base={directories:[source],wanted:['UI_Test'],apply:true,output:path.join(root,'out')};
    const link=path.join(root,'link');
    try {fs.symlinkSync(source,link,process.platform==='win32'?'junction':'dir');}
    catch(e) {if(['EPERM','EACCES'].includes(e.code)) {t.skip('OS disallows symlinks');return;} throw e;}
    assert.throws(()=>api.importResourceImages({...base,directories:[link]}),/symlink/);
    assert.throws(()=>api.importResourceImages({...base,output:path.join(link,'out')}),/symlink/);
});
const help='--map_op --map_type --map_name --types --names --group_assets --export_type';
function mockStudio(t, onExtract) {
    t.mock.method(child,'spawnSync',(_exe,args)=>{
        if(args[0]==='--help') return {status:0,stdout:help};
        return onExtract(args) || {status:0};
    });
}
function emitImages(args) {
    const xml=fs.readFileSync(args[0],'utf8');
    const names=[...xml.matchAll(/<Name>(.*?)<\/Name>/g)].map(m=>m[1].replaceAll('&amp;','&'));
    const folder=path.join(args[1],'block.blk_export'); fs.mkdirSync(folder,{recursive:true});
    for(const name of names) fs.writeFileSync(path.join(folder,name+'.png'),png());
}
test('precise image extraction escapes regex/XML and isolates same-name candidates', t => {
    const options=extraction(t,['UI.[x]+&','UI.[x]+&']); let calls=0;
    mockStudio(t,args=>{calls++;assert(args.includes('\\A(?:UI\\.\\[x\\]\\+&)\\z'));emitImages(args);});
    const report=api.extractResources(options);
    assert.equal(calls,2); assert.equal(report.status,'complete');
    assert.equal(report.validation.candidates[0].images.length,2);
    assert.equal(report.inputs.length,1); assert.match(report.entries_sha256,/^[0-9a-f]{64}$/);
    assert(fs.readFileSync(path.join(options.output,'0001.xml'),'utf8').includes('container&amp;value'));
    assert.throws(()=>api.extractResources(options),/already exists/);
});
test('split inputs, unsafe names and lossy IDs are refused without starting an extractor', t => {
    const options=extraction(t);
    assert.throws(()=>api.extractResources({...options,entries:[{...options.entries[0],Name:'../escape'}]}),/unsafe/);
    assert.throws(()=>api.extractResources({...options,entries:[{...options.entries[0],PathID:1}]}),/lossless/);
    fs.writeFileSync(options.entries[0].Source+'.split0','piece');
    assert.throws(()=>api.extractResources(options),/split/); assert(!fs.existsSync(options.output));
});
test('XML image identity refuses ambiguous offsets rather than claiming offset precision', t => {
    const options=extraction(t);
    const entries=[options.entries[0],{...options.entries[0],Offset:20}];
    assert.throws(()=>api.assetMapXml(entries),/Ambiguous image Offset/);
    assert.throws(()=>api.extractResources({...options,entries}),/Ambiguous image Offset/);
    assert(!fs.existsSync(options.output));
    const missing={...options.entries[0]};delete missing.Offset;
    assert.throws(()=>api.assetMapXml([entries[0],missing]),/Ambiguous image Offset/);
    assert(!api.assetMapXml([entries[0]]).includes('<Offset>'));
});
test('zero exit without PNG is a failure with an audit report', t => {
    const options=extraction(t);mockStudio(t,()=>({status:0}));
    assert.throws(()=>api.extractResources(options),/Incomplete/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(options.output,'extraction-report.json'))).status,'failed');
    assert.throws(()=>api.extractResources(options),/already exists/);
});
test('external timeout preserves logs and failure report', t => {
    const options=extraction(t);
    mockStudio(t,()=>({error:Object.assign(new Error('synthetic timeout'),{code:'ETIMEDOUT'})}));
    assert.throws(()=>api.extractResources(options),/timeout/);
    const report=JSON.parse(fs.readFileSync(path.join(options.output,'extraction-report.json')));
    assert.equal(report.error.code,'ETIMEDOUT');assert(fs.existsSync(path.join(options.output,'0001.log')));
});
test('source changes after extraction invalidate the report', t => {
    const options=extraction(t);mockStudio(t,args=>{emitImages(args);fs.appendFileSync(options.entries[0].Source,'changed');});
    assert.throws(()=>api.extractResources(options),/Input changed/);
});
test('real child timeout is bounded and invalid timeout is rejected', () => {
    const started=Date.now();
    assert.throws(()=>runProcess(process.execPath,['-e','setInterval(()=>{},1000)'],{timeoutMs:50}),e=>e.code==='ETIMEDOUT');
    assert(Date.now()-started<5000);
    assert.throws(()=>runProcess(process.execPath,[],{timeoutMs:0}),/timeoutMs/);
});
test('raw bytecode is copied without interpreting it, with lossless resource identity', t => {
    const options=extraction(t,['1234']);options.entries[0].Type='TextAsset';
    options.dotnet = 'synthetic-dotnet';
    const payload=Buffer.from([0x1b,0x4c,0x75,0x61,0x53,0,1,255,128]);
    t.mock.method(child,'spawnSync',(exe,args,spawnOptions)=>{
        assert.equal(exe, 'synthetic-dotnet'); assert.equal(args[0], 'exec');
        assert(!args.some(x=>/pwsh|powershell|\.ps1$/i.test(x)));
        assert.equal(JSON.parse(spawnOptions.input).mode,'lua');
        fs.writeFileSync(path.join(options.output,'0001.luac'),payload);
        fs.writeFileSync(path.join(options.output,'raw-resources.json'),JSON.stringify([{Name:'1234',PathID:'1',file:'0001.luac'}]));
        return {status:0};
    });
    const report=api.extractLuaResources(options);
    assert.equal(report.status,'complete'); assert.equal(report.resources[0].PathID,'1');
    assert.deepEqual(fs.readFileSync(report.resources[0].file),payload);
});
test('raw helper output path traversal is refused', t => {
    const options=extraction(t,['1234']);options.entries[0].Type='TextAsset';
    options.dotnet = 'synthetic-dotnet';
    t.mock.method(child,'spawnSync',()=>{
        fs.writeFileSync(path.join(options.output,'raw-resources.json'),JSON.stringify([{Name:'1234',PathID:'1',file:'../escape.luac'}]));return {status:0};
    });
    assert.throws(()=>api.extractLuaResources(options),/output path/);
});
test('CLI help requires no installation paths and unknown flags fail', () => {
    const cli=path.resolve(__dirname,'../bin/resource-tools.cjs');
    assert.equal(child.spawnSync(process.execPath,[cli,'--help']).status,0);
    const result=child.spawnSync(process.execPath,[cli,'extract-images','--made-up','x'],{encoding:'utf8'});
    assert.equal(result.status,1);assert.match(result.stderr,/Unknown option/);
});

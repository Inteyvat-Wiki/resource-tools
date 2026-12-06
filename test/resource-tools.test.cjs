'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const child = require('node:child_process');
const api = require('../index.cjs');
const {runProcess} = require('../lib/safety.cjs');
const {png, workspace, extraction} = require('./fixtures.cjs');

test('candidate I/O and caller failures are not invalid PNGs', t => {
    const directory = workspace(t), file = path.join(directory, 'UI_One.png');
    fs.writeFileSync(file, png(2,2));
    const options = {directories: [directory], wanted: ['UI_One']};
    const error = Object.assign(new Error('read denied'), {code: 'EACCES'});
    assert.throws(() => api.importResourceImages({...options, validateCandidate() { throw error; }}), e => e === error);
    const read = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (target, ...args) => {
        if (target === file) throw error;
        return read(target, ...args);
    });
    assert.throws(() => api.importResourceImages(options), e => e === error);
});
test('report failures retain the extraction cause and the secondary filesystem error', t => {
    const {failWithReport} = require('../lib/safety.cjs');
    const file = path.join(workspace(t), 'report.json'), error = new Error('extraction failed');
    assert.throws(() => failWithReport(file, {}, error), e => e === error);
    assert.equal(JSON.parse(fs.readFileSync(file)).error.message, error.message);
    assert.throws(() => failWithReport(file, {}, error), e => e instanceof AggregateError
        && e.cause === error && e.errors[0] === error && e.errors[1].code === 'EEXIST');
});

test('CJS and ESM expose the same pure API', async () => {
    const esm = await import('../index.mjs');
    for (const name of Object.keys(api)) assert.equal(esm[name], api[name]);
    assert.equal(api.crc32(Buffer.from('123456789')), 0xcbf43926);
});
test('only exact resource paths select the packaged Fontaine composite and historical backgrounds', () => {
    const name = 'UI_Activity_Fontaine_Panorama.png', ref = 'region-intros/' + name;
    const file = api.resolveBundledImage(ref);
    const historical = api.resolveBundledImage('region-intros/UI_Activity_Michiae_Bg.png');
    assert.ok(api.validatePng(fs.readFileSync(historical)).width > 0);
    assert.equal(api.resolveBundledImage('region-intros/UI_Activity_ConfigTheSnezhnaya_7_2_Bg.png'), undefined);
    assert.equal(api.resolveBundledImage('region-intros/../region-intros/UI_Activity_Michiae_Bg.png'), undefined);
    const {width,height} = api.readPngHeader(file);
    assert.deepEqual([width,height], [4812,1000]);
    for (const other of [name, 'elsewhere/'+name, '/'+ref, '../'+ref, ref.toLowerCase(), ref+'.png'])
        assert.equal(api.resolveBundledImage(other), undefined);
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
    const pinned = {...options, expectedSha256: {UI_Test: api.validatePng(small).sha256}, selection: 'largest'};
    assert.equal(api.importResourceImages(pinned).images[0].file, path.join(a,'UI_Test.png'));
    assert.throws(()=>api.importResourceImages({...pinned, directories:[b], apply:true, output}), /Incomplete.*UI_Test/);
    assert(!fs.existsSync(output));
    assert.throws(()=>api.importResourceImages({...pinned, expectedSha256:{UI_Test:'typo'}}), /Invalid PNG pin/);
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
test('XML offset ambiguity cannot be hidden by equivalent PathID or source spellings', t => {
    const options=extraction(t); let calls=0;
    t.mock.method(child,'spawnSync',()=>{calls++;throw new Error('Extractor must not start');});
    const entry={...options.entries[0],PathID:'139585122173975821'};
    const aliases=[{...entry,PathID:'0139585122173975821'},
        {...entry,Source:path.dirname(entry.Source)+path.sep+'.'+path.sep+path.basename(entry.Source)}];
    if(process.platform==='win32') aliases.push({...entry,Source:entry.Source.toUpperCase()},
        {...entry,Source:entry.Source.replaceAll('\\','/')});
    for(const alias of aliases) {
        for(const Offset of [20,undefined]) {
            const entries=[entry,{...alias,Offset}];
            assert.throws(()=>api.assetMapXml(entries),/Ambiguous image Offset/);
            assert.throws(()=>api.extractResources({...options,entries}),/Ambiguous image Offset/);
            assert(!fs.existsSync(options.output));
        }
        // Equal offsets remain valid and XML retains the caller's original fields.
        const xml=api.assetMapXml([entry,alias]);
        assert(xml.includes(`<PathID>${alias.PathID}</PathID>`));
        assert(xml.includes(`<Source>${alias.Source}</Source>`));
        assert(!xml.includes('<Offset>'));
    }
    for(const [PathID,alias] of [['-123','-0123'],['0','-0']])
        assert.throws(()=>api.assetMapXml([{...entry,PathID},{...entry,PathID:alias,Offset:20}]),/Ambiguous image Offset/);
    assert.equal(calls,0);
});
test('repeated offsets keep different source, type, name and lossless PathID identities distinct', t => {
    const options=extraction(t), entry={...options.entries[0],PathID:'139585122173975821'};
    const otherInput=path.join(path.dirname(options.output),'other-input');fs.mkdirSync(otherInput);
    const otherSource=path.join(otherInput,path.basename(entry.Source));fs.writeFileSync(otherSource,'other synthetic block');
    const entries=[entry,{...entry,Source:otherSource},
        {...entry,PathID:'139585122173975822'}, {...entry,Type:'Texture2D'}, {...entry,Name:'UI_Other'}];
    assert.equal((api.assetMapXml(entries).match(/<Asset>/g)||[]).length,entries.length);
    // Distinct full identities must not be rejected even when their offsets differ.
    assert.doesNotThrow(()=>api.assetMapXml(entries.map((row,i)=>({...row,Offset:10+i}))));
    mockStudio(t,emitImages);
    const report=api.extractResources({...options,entries});
    assert.equal(report.status,'complete');assert.equal(report.entries.length,entries.length);
    assert.equal(report.inputs.length,2);
    assert.equal(report.validation.candidates.find(row=>row.name===entry.Name).images.length,4);
});
test('image plans accept missing Offset and collapse signed zero before batching', t => {
    const options=extraction(t), {Offset, ...entry}=options.entries[0];
    mockStudio(t,emitImages);
    const report=api.extractResources({...options,entries:['-0','00','0'].map(PathID=>({...entry,PathID}))});
    assert.deepEqual(report.entries,[{...entry,PathID:'0'}]);
    assert.equal(report.batches.length,1);
    assert(fs.readFileSync(report.batches[0].xml,'utf8').includes('<PathID>0</PathID>'));
});
test('XML rejects non-decimal, non-string and out-of-range IDs even without extraction', t => {
    const entry=extraction(t).entries[0];
    for (const PathID of [1,1n,'',' 1','+1','0x01','1e2','9223372036854775808','-9223372036854775809'])
        assert.throws(()=>api.assetMapXml([{...entry,PathID}]), /Int64/);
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

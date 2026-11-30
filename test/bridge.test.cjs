'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const child = require('node:child_process');
const {workspace, extraction} = require('./fixtures.cjs');
const {dotnetHost, bridgeFiles, runBridge} = require('../lib/bridge.cjs');
const {readAssetMap} = require('../index.cjs');
const {hashFile} = require('../lib/safety.cjs');

test('runtime can be configured without PATH or a PowerShell installation', t => {
    assert.equal(dotnetHost('/explicit/dotnet', {}), '/explicit/dotnet');
    assert.equal(dotnetHost(undefined, {RESOURCE_TOOLS_DOTNET:'/configured/dotnet'}), '/configured/dotnet');
    const root = workspace(t), executable = process.platform === 'win32' ? 'dotnet.exe' : 'dotnet';
    fs.writeFileSync(path.join(root, executable), 'fixture');
    assert.equal(dotnetHost(undefined, {DOTNET_ROOT:root, PATH:''}), path.join(root, executable));
});
test('map name filters travel through stdin, not command-line length-limited arguments', t => {
    const options = extraction(t), map = path.join(path.dirname(options.output), 'source.map');
    fs.writeFileSync(map, 'synthetic map');
    const names = Array.from({length:10000}, (_, i) => `UI_Synthetic_${i}`), output = options.output + '.json';
    const pathIDs = ['-8724748406799300048'], containers = ['-528301668'];
    t.mock.method(child, 'spawnSync', (exe, args, opts) => {
        assert.equal(exe, 'fake-dotnet'); assert.equal(args[0], 'exec'); assert.equal(args.length, 4);
        assert.equal(opts.shell, false); assert.equal(opts.stdio[0], 'pipe');
        const request = JSON.parse(opts.input); assert.deepEqual(request.names, names);
        assert.deepEqual(request.pathIDs, pathIDs); assert.deepEqual(request.containers, containers);
        fs.writeFileSync(request.output, JSON.stringify({map,sha256:hashFile(map).sha256,entries:[]}));
        return {status:0};
    });
    assert.throws(()=>readAssetMap({studio:options.studio,map,output,pathIDs:[-8724748406799300048]}), /lossless Int64/);
    const aliases = ['-0' + pathIDs[0].slice(1)];
    assert.deepEqual(readAssetMap({studio:options.studio,map,output,names,pathIDs:aliases,containers,dotnet:'fake-dotnet'}).entries, []);
    assert.throws(()=>readAssetMap({studio:options.studio,map,output}),/already exists/);
});
test('bridge failures never fall back to PowerShell or build on the consumer machine', t => {
    const options = extraction(t); let calls = 0;
    t.mock.method(child, 'spawnSync', () => { calls++; return {error:Object.assign(new Error('No runtime'),{code:'ENOENT'})}; });
    assert.throws(()=>runBridge({mode:'probe',studio:options.studio},{dotnet:'missing-dotnet'}), /No runtime/);
    assert.equal(calls,1);
    const files = bridgeFiles(options.studio); assert(files.binary.bytes > 0);
    fs.writeFileSync(files.runtime.file, JSON.stringify({runtimeOptions:{tfm:'net6.0'}}));
    assert.throws(()=>bridgeFiles(options.studio), /\.NET 8/);
});

'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {hashFile, assertNoSymlinks, runProcess} = require('./safety.cjs');
const root = path.resolve(__dirname, '..');
function dotnetHost(explicit, env = process.env) {
    const configured = explicit || env.RESOURCE_TOOLS_DOTNET || env.DOTNET_HOST_PATH;
    if (configured) return configured;
    const executable = process.platform === 'win32' ? 'dotnet.exe' : 'dotnet';
    const architecture = {x64:'X64',arm64:'ARM64',ia32:'X86'}[process.arch];
    const roots = [architecture && env[`DOTNET_ROOT_${architecture}`], env.DOTNET_ROOT,
        process.platform === 'win32' && env.ProgramFiles && path.join(env.ProgramFiles, 'dotnet'),
        ...(process.platform === 'win32' ? [] : ['/usr/share/dotnet', '/usr/local/share/dotnet']),
        ...(env.PATH || '').split(path.delimiter)];
    const found = roots.filter(Boolean).map(dir => path.join(dir, executable)).find(file => fs.existsSync(file));
    assert(found, 'The .NET runtime used by AnimeStudio was not found. Set dotnet / --dotnet or RESOURCE_TOOLS_DOTNET to its executable. PowerShell and the SDK are not required.');
    return found;
}
function bridgeFiles(studio) {
    const binary = path.join(root, 'dist/bridge/ResourceTools.Bridge.dll');
    const manifestFile = path.join(root, 'dist/bridge/build-info.json');
    assert(fs.existsSync(binary) && fs.existsSync(manifestFile), 'Compiled resource bridge is missing. In a source checkout run npm run build:helper; distributed npm packages must include it.');
    const manifest = JSON.parse(fs.readFileSync(assertNoSymlinks(manifestFile), 'utf8'));
    const identity = hashFile(binary);
    assert.equal(identity.sha256, manifest.sha256, 'Compiled bridge hash mismatch; rebuild or reinstall the package');
    for (const file of ['Program.cs', 'ResourceTools.Bridge.csproj'])
        assert.equal(hashFile(path.join(root, 'helpers/AnimeStudio', file)).sha256, manifest.sources[file], 'Bridge source changed; run npm run build:helper');
    const runtime = hashFile(path.join(studio, 'bin/AnimeStudio.CLI.runtimeconfig.json'));
    const config = JSON.parse(fs.readFileSync(runtime.file, 'utf8'));
    assert(/^net(?:[89]|[1-9]\d)\.\d+$/.test(config.runtimeOptions?.tfm), 'AnimeStudio must provide a .NET 8+ runtime configuration');
    return {binary: identity, runtime};
}
function runBridge(request, options = {}) {
    const files = bridgeFiles(request.studio), host = dotnetHost(options.dotnet);
    const result = runProcess(host, ['exec', '--runtimeconfig', files.runtime.file, files.binary.file],
        {timeoutMs: options.timeoutMs, log: options.log, input: JSON.stringify(request)});
    for (const file of Object.values(files)) assert.equal(hashFile(file.file).sha256, file.sha256, 'Bridge or runtime configuration changed during operation');
    return {result, bridge: files.binary, runtime: files.runtime};
}
module.exports = {dotnetHost, bridgeFiles, runBridge};

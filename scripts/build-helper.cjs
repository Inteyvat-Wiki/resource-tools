'use strict';
// Maintainer build only. No install hooks, external assemblies, NuGet packages or game inputs.
const fs = require('node:fs');
const path = require('node:path');
const {dotnetHost} = require('../lib/bridge.cjs');
const {hashFile, runProcess, assertNoSymlinks} = require('../lib/safety.cjs');
const root = path.resolve(__dirname, '..'), output = path.join(root, 'dist/bridge');
assertNoSymlinks(output);
runProcess(dotnetHost(), ['build', path.join(root, 'helpers/AnimeStudio/ResourceTools.Bridge.csproj'),
    '--configuration', 'Release', '--output', output, '--nologo', '-p:NuGetAudit=false', '-p:RestoreIgnoreFailedSources=true'], {timeoutMs: 120000});
const binary = hashFile(path.join(output, 'ResourceTools.Bridge.dll'));
const sources = Object.fromEntries(['Program.cs', 'ResourceTools.Bridge.csproj'].map(file =>
    [file, hashFile(path.join(root, 'helpers/AnimeStudio', file)).sha256]));
fs.writeFileSync(path.join(output, 'build-info.json'), JSON.stringify({schema: 1, target: 'net8.0', sha256: binary.sha256, sources}, null, 2) + '\n');
console.log(`Built resource bridge (${binary.bytes} bytes). Runtime consumers do not need an SDK.`);

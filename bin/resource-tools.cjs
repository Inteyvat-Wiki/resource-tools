#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const api = require('../index.cjs');
const args = process.argv.slice(2), command = args.shift();
const help = `resource-tools 0.1.0 (no automatic extraction or implicit game paths)
  image-names JSON_FILE|-           JSON string array -> normalized names
  select-image-entries JSON_FILE|-  JSON entry array -> all Sprite or Texture2D candidates
  asset-map-xml JSON_FILE|-         JSON entry array -> indented XML
  validate-png FILE                 full CRC/decode validation
  extract-images --plan JSON --output NEW_DIR --studio DIR --game GAME [--selection preserve|largest] [--timeout-ms N]
  extract-lua --plan JSON --output NEW_DIR --studio DIR --game GAME [--timeout-ms N] [--dotnet EXE]
  extract-raw --plan JSON --output NEW_DIR --studio DIR --game GAME --format serialized|payload [--type-tree] [--dotnet EXE]
  inspect-resources --plan JSON --output NEW_DIR --studio DIR --game GAME [--dotnet EXE]
  read-asset-map --map FILE --output NEW_JSON --studio DIR [--types Sprite,Texture2D] [--names-file JSON] [--ids-file JSON] [--dotnet EXE] [--timeout-ms N]
  import-images --plan JSON [--output NEW_DIR] [--apply] [--selection preserve|largest]
Plans use public API options; extraction plans contain an entries array, not game tables.
Existing outputs are always refused. Failed work is retained with a failure report.
`;
function json(file) { assert(file, 'JSON input path required'); return JSON.parse(fs.readFileSync(file === '-' ? 0 : file, 'utf8').replace(/^\uFEFF/, '')); }
function flags() {
    const options = {};
    const names = {plan: 'plan', output: 'output', studio: 'studio', game: 'game', selection: 'selection',
        map: 'map', types: 'types', format: 'format', 'timeout-ms': 'timeoutMs', dotnet: 'dotnet', 'names-file': 'namesFile', 'ids-file': 'idsFile'};
    for (let i = 0; i < args.length; i++) {
        const flag = args[i];
        if (flag === '--apply') { options.apply = true; continue; }
        if (flag === '--type-tree') { options.includeTypeTree = true; continue; }
        assert(flag.startsWith('--') && names[flag.slice(2)], `Unknown option: ${flag}`);
        assert(args[i + 1] && !args[i + 1].startsWith('--'), `Missing value: ${flag}`);
        options[names[flag.slice(2)]] = args[++i];
    }
    if (options.timeoutMs !== undefined) options.timeoutMs = Number(options.timeoutMs);
    if (options.types) options.types = options.types.split(',');
    return options;
}
try {
    let result;
    if (!command || ['--help', '-h', 'help'].includes(command)) { process.stdout.write(help); }
    else if (command === '--version') console.log('0.1.0');
    else if (command === 'image-names') result = json(args[0]).map(api.imageName);
    else if (command === 'select-image-entries') result = api.selectImageEntries(json(args[0]));
    else if (command === 'asset-map-xml') process.stdout.write(api.assetMapXml(json(args[0])));
    else if (command === 'validate-png') {
        assert(args[0] && fs.statSync(args[0]).size <= 64 * 1024 * 1024, 'PNG missing or oversized');
        result = api.validatePng(fs.readFileSync(args[0]));
    } else {
        const options = flags();
        if (command === 'read-asset-map') result = api.readAssetMap({...options, names: options.namesFile ? json(options.namesFile) : undefined,
            pathIDs: options.idsFile ? json(options.idsFile) : undefined});
        else {
            const plan = json(options.plan);
            const merged = {...plan, ...options};
            if (command === 'extract-images') result = api.extractResources({...merged, inputs: [...(plan.inputs || []), path.resolve(options.plan)]});
            else if (command === 'extract-lua') result = api.extractLuaResources({...merged, inputs: [...(plan.inputs || []), path.resolve(options.plan)]});
            else if (command === 'extract-raw') result = api.extractRawResources({...merged, inputs: [...(plan.inputs || []), path.resolve(options.plan)]});
            else if (command === 'inspect-resources') result = api.inspectResourceFiles({...merged, inputs: [...(plan.inputs || []), path.resolve(options.plan)]}).report;
            else if (command === 'import-images') result = api.importResourceImages(merged);
            else throw new Error(`Unknown command: ${command}`);
        }
    }
    if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(error?.code ? `${error.code}: ${message}` : message);
    process.exitCode = 1;
}

'use strict';
// Entirely synthetic PNGs and Lua-signature payloads; no game data.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const assert = require('node:assert/strict');
const {crc32} = require('../index.cjs');
function chunk(type, data) {
    const buffer = Buffer.alloc(data.length + 12);
    buffer.writeUInt32BE(data.length); buffer.write(type, 4); data.copy(buffer, 8);
    buffer.writeUInt32BE(crc32(buffer.subarray(4, -4)), buffer.length - 4);
    return buffer;
}
function png(width = 2, height = 3, {level = 6, filter = 0, interlace = 0, trailing = false} = {}) {
    const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4);
    header[8] = 8; header[9] = 6; header[12] = interlace;
    const passes = interlace ? [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]] : [[0,0,1,1]];
    const rows = [];
    for (const [x,y,dx,dy] of passes) {
        const w = Math.max(0, Math.ceil((width-x)/dx)), h = Math.max(0, Math.ceil((height-y)/dy));
        if (w) for (let i=0; i<h; i++) { const row=Buffer.alloc(w*4+1); row[0]=filter; rows.push(row); }
    }
    let compressed = zlib.deflateSync(Buffer.concat(rows), {level});
    if (trailing) compressed = Buffer.concat([compressed, Buffer.from([1])]);
    return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'), chunk('IHDR',header), chunk('IDAT', compressed), chunk('IEND',Buffer.alloc(0))]);
}
function workspace(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'resource-tools-test-'));
    t.after(() => {
        assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
        assert(path.basename(root).startsWith('resource-tools-test-'));
        assert(!fs.lstatSync(root).isSymbolicLink());
        fs.rmSync(root, {recursive:true, force:true});
    });
    return root;
}
function extraction(t, names = ['UI_Test']) {
    const root = workspace(t), source = path.join(root, 'input'), studio = path.join(root,'studio');
    fs.mkdirSync(source); fs.mkdirSync(studio); fs.mkdirSync(path.join(studio, 'bin'));
    fs.writeFileSync(path.join(source,'block.blk'), 'synthetic block');
    fs.writeFileSync(path.join(studio,'AnimeStudio.CLI.exe'), 'synthetic launcher');
    for(const name of ['AnimeStudio.dll','AnimeStudio.CLI.dll']) fs.writeFileSync(path.join(studio,'bin',name), 'synthetic assembly');
    fs.writeFileSync(path.join(studio,'bin/AnimeStudio.CLI.runtimeconfig.json'), JSON.stringify({runtimeOptions:{tfm:'net8.0'}}));
    return {studio, output:path.join(root,'output'), game:'GI', entries:names.map((Name,i)=>({Name, Type:'Sprite',
        Source:path.join(source,'block.blk'), Container:'container&value', PathID:String(i+1), Offset:10+i}))};
}
module.exports = {png,chunk,workspace,extraction};

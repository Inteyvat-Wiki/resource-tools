'use strict';
// Adapted from Inteyvat-Wiki/wiki-data; Copyright (c) 2026 Inteyvat-Wiki, MIT.
// See NOTICES.md. Header selection deliberately accepts 24-byte fixtures.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function imageName(value) {
    if (typeof value !== 'string' || !value.trim()) return {reason: 'invalid_name'};
    const name = value.replaceAll('\\', '/').split('/').at(-1).replace(/\.(png|tga|jpg|jpeg)$/i, '');
    if (/^\d+$/.test(name) || /^(?:0x[0-9a-f]+|[0-9a-f]{16})$/i.test(name)) {
        return {name, reason: 'numeric_or_hash_not_resolved'};
    }
    if (!name || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || name.length > 180
        || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) return {name, reason: 'unsafe_filename'};
    return {name};
}

const crcTable = Array.from({length: 256}, (_, n) => {
    for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
});
function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

// Validate full PNG structure, CRCs, zlib stream, scanline lengths and filter bytes.
// Bound memory and reject damaged/header-only/oversized files instead of importing them.
function validatePng(bytes) {
    assert(bytes instanceof Uint8Array, 'PNG input must be a Buffer or Uint8Array');
    assert(bytes.length <= 64 * 1024 * 1024, 'PNG exceeds 64 MiB safety limit');
    if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'not PNG');
    let offset = 8, width, height, depth, color, interlace, ended = false, palette = false, idatEnded = false;
    const idat = [];
    while (offset < bytes.length) {
        assert(offset + 12 <= bytes.length, 'truncated chunk');
        const length = bytes.readUInt32BE(offset), end = offset + 12 + length;
        assert(end <= bytes.length, 'truncated chunk data');
        const type = bytes.toString('ascii', offset + 4, offset + 8);
        assert(/^[A-Za-z]{4}$/.test(type) && type[2] === type[2].toUpperCase(), 'invalid chunk type');
        assert.equal(crc32(bytes.subarray(offset + 4, end - 4)), bytes.readUInt32BE(end - 4), 'bad PNG CRC');
        const data = bytes.subarray(offset + 8, end - 4);
        if (offset === 8) assert.equal(type, 'IHDR', 'IHDR must be first');
        if (type === 'IHDR') {
            assert.equal(offset, 8, 'duplicate IHDR'); assert.equal(length, 13);
            width = data.readUInt32BE(0); height = data.readUInt32BE(4);
            depth = data[8]; color = data[9]; interlace = data[12];
            assert(width > 0 && height > 0 && width <= 16384 && height <= 16384, 'invalid/oversized dimensions');
            assert(({0: [1,2,4,8,16], 2: [8,16], 3: [1,2,4,8], 4: [8,16], 6: [8,16]})[color]?.includes(depth), 'bad color/depth');
            assert(data[10] === 0 && data[11] === 0 && interlace <= 1, 'unsupported PNG encoding');
        } else if (type === 'PLTE') {
            assert(!palette && !idat.length && length > 0 && length <= 768 && length % 3 === 0, 'invalid palette');
            assert(color !== 0 && color !== 4, 'palette in grayscale PNG');
            if (color === 3) assert(length / 3 <= 2 ** depth, 'palette too large');
            palette = true;
        } else if (type === 'IDAT') {
            assert(!idatEnded, 'non-contiguous IDAT'); idat.push(data);
        } else if (type === 'IEND') {
            assert.equal(length, 0); assert.equal(end, bytes.length, 'trailing bytes'); ended = true;
        } else {
            assert(type[0] === type[0].toLowerCase(), `unknown critical chunk ${type}`);
        }
        if (idat.length && type !== 'IDAT') idatEnded = true;
        offset = end;
    }
    assert(ended && idat.length && (color !== 3 || palette), 'missing PNG chunks');
    const channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[color];
    const passes = interlace ? [[0,0,8,8], [4,0,8,8], [0,4,4,8], [2,0,4,4], [0,2,2,4], [1,0,2,2], [0,1,1,2]] : [[0,0,1,1]];
    const rows = passes.map(([x,y,dx,dy]) => {
        const w = Math.max(0, Math.ceil((width - x) / dx)), h = Math.max(0, Math.ceil((height - y) / dy));
        return {stride: Math.ceil(w * channels * depth / 8) + 1, count: w ? h : 0};
    });
    const expected = rows.reduce((sum, row) => sum + row.stride * row.count, 0);
    assert(expected > 0 && expected <= 128 * 1024 * 1024, 'decoded PNG exceeds safety limit');
    const compressed = Buffer.concat(idat);
    const inflated = zlib.inflateSync(compressed, {maxOutputLength: expected, info: true});
    const decoded = inflated.buffer;
    assert.equal(inflated.engine.bytesWritten, compressed.length, 'trailing compressed bytes');
    assert.equal(decoded.length, expected, 'bad scanline length');
    let cursor = 0;
    for (const row of rows) for (let i = 0; i < row.count; i++, cursor += row.stride) {
        assert(decoded[cursor] <= 4, 'bad PNG row filter');
    }
    return {width, height, bytes: bytes.length, sha256: sha256(bytes)};
}


function readPngHeader(file) {
    const header = Buffer.alloc(24), handle = fs.openSync(file, 'r');
    let bytes;
    try {
        if (fs.readSync(handle, header, 0, 24, 0) !== 24) throw new Error(`Truncated image header: ${file}`);
        bytes = fs.fstatSync(handle).size;
    } finally { fs.closeSync(handle); }
    if (header.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || header.toString('ascii', 12, 16) !== 'IHDR') throw new Error(`Invalid image header: ${file}`);
    const width = header.readUInt32BE(16), height = header.readUInt32BE(20);
    if (!width || !height || width > 16384 || height > 16384) throw new Error(`Invalid image dimensions: ${file}`);
    return {width, height, pixels: width * height, bytes};
}
function preferImage(candidate, current) {
    const next = readPngHeader(candidate), previous = readPngHeader(current);
    return compareImageSize({...next, file: candidate}, {...previous, file: current}) < 0;
}
function compareImageSize(a, b) {
    return b.width * b.height - a.width * a.height || b.bytes - a.bytes || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
}
function selectImageEntries(candidates) {
    const sprites = candidates.filter(e => e.Type === 'Sprite' || Number(e.Type) === 213);
    return sprites.length ? sprites : candidates.filter(e => e.Type === 'Texture2D' || Number(e.Type) === 28);
}
// Exact paths for assets unavailable in the supported client index, plus the
// Fontaine composite. The source and redistribution boundary is in NOTICES.md.
const bundledImages = new Set([
    'region-intros/UI_Activity_Fontaine_Panorama.png',
    'region-intros/UI_Activity_Michiae_Bg.png',
    'region-intros/UI_Activity_Chasm_Bg.png',
    'region-intros/UI_Activity_Sumeru_Bg.png',
    'region-intros/UI_Activity_Sumeru_CWSM_Bg.png',
    'region-intros/UI_Activity_Sumeru_QHSD_Bg.png',
    'region-intros/UI_Activity_Sumeru_TMHY_Bg.png',
]);

/** Logical resource paths, never caller-provided filesystem paths. */
function resolveBundledImage(reference) {
    return bundledImages.has(reference) ? path.join(__dirname, '../assets', reference) : undefined;
}
module.exports = {imageName, crc32, validatePng, readPngHeader, preferImage, selectImageEntries, resolveBundledImage, compareImageSize};

'use strict';
const fs = require('node:fs'), path = require('node:path');
const assert = require('node:assert/strict'), test = require('node:test');
const {png, workspace} = require('./fixtures.cjs');
const {hashFile} = require('../lib/safety.cjs');
const {extractImagesByPath, findExportedImageCandidates, normalizeImageResourcePath} = require('../lib/image-paths.cjs');
const {validatePng, compareImageSize} = require('../lib/images.cjs');

function fixture(t, wrongOrigin = false) {
    const root = workspace(t), resourceRoot = path.join(root, 'client'), map = path.join(root, 'input.map');
    fs.mkdirSync(resourceRoot); fs.writeFileSync(map, 'map');
    const Source = path.join(resourceRoot, 'resource.blk');
    fs.writeFileSync(Source, 'resources');
    const resourcePath = 'Assets/UI/Icon.png', legacy = 'Assets/Historical/Icon.png';
    const rows = [
        {Type: 'Sprite', Offset: 1, PathID: '1', Container: resourcePath},
        {Type: 'Texture2D', Offset: 2, PathID: '2', Container: resourcePath},
        {Type: 'Texture2D', Offset: 3, PathID: '3', Container: legacy},
    ].map(row => ({...row, Name: 'Icon', Source}));
    const sdk = {
        readAssetMap({output, containers}) {
            fs.writeFileSync(output, '{}');
            return {map, sha256: hashFile(map).sha256, entries: rows.filter(e => containers.includes(e.Container))};
        },
        extractRawResources({output, entries}) {
            fs.mkdirSync(output);
            return {status: 'complete', resources: entries.map(row => {
                const file = path.join(output, row.PathID + '.json');
                fs.writeFileSync(file, JSON.stringify({entry: row, serializedFile: {name: 'CAB-' + row.Offset}}));
                return {...row, metadata: hashFile(file)};
            })};
        },
        extractResources({output, entries, selection}) {
            assert.equal(selection, 'preserve');
            return {status: 'complete', batches: entries.map(entry => {
                const batch = path.join(output, entry.PathID), cab = wrongOrigin && entry.Offset === 2 ? 4 : entry.Offset;
                const file = path.join(batch, 'resource.blk_export', 'CAB-' + cab, entry.Name + '.png');
                const bytes = png(entry.Offset * 10, 10);
                fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, bytes);
                const image = {name: entry.Name, file, ...validatePng(bytes)};
                return {output: batch, entries: [entry], validation: {images: [image]}};
            })};
        },
    };
    return {sdk, root, map, resourceRoot, resourcePath, legacy, rows};
}

test('full path and requested type constrain largest selection', t => {
    const {sdk, root, map, resourceRoot, resourcePath, legacy, rows} = fixture(t);
    const {file, images} = extractImagesByPath({map, resourceRoot, output: path.join(root, 'out'), requests: [
        'Assets\\UI\\Icon.png', {path: resourcePath, type: 'Sprite'},
        legacy,
    ]}, sdk);
    assert.equal(images[0].path, resourcePath);
    assert.deepEqual(images.map(x => x.entry), [rows[1], rows[0], rows[2]]);
    assert.deepEqual(images.map(x => x.image.width), [20, 10, 30]);
    assert(fs.existsSync(file));
    assert.throws(() => extractImagesByPath({requests: [{path: resourcePath, sha256: 'a'.repeat(64)}]}, sdk), /only path and type/);
});

test('exact CAB and output bucket are mandatory, including for the largest candidate', t => {
    const {sdk, root, map, resourceRoot, resourcePath, rows} = fixture(t, true);
    assert.throws(() => extractImagesByPath({map, resourceRoot, output: path.join(root, 'out'),
        requests: [resourcePath]}, sdk), /No PNG from the exact serialized CAB/);
    const entry = rows[0], batch = path.join(root, 'batch');
    const images = ['resource.blk_export/CAB-test/Icon.png', 'wrong.blk_export/CAB-test/Icon.png', '../resource.blk_export/CAB-test/Icon.png']
        .map(file => ({name: 'Icon', file: path.join(batch, file)}));
    assert.deepEqual(findExportedImageCandidates([{entries: [{...entry, Type: 'Texture2D'}], output: batch, validation: {images}}], entry,
        {serializedFile: 'CAB-test'}), []);
    assert.deepEqual(findExportedImageCandidates([{entries: [entry], output: batch, validation: {images}}], entry,
        {serializedFile: 'CAB-test'}), [images[0]]);
});

test('paths do not degrade into basenames or path traversal; equal-area PNGs compare bytes then path', () => {
    for (const value of ['Icon.png','../Icon.png','Assets/../Icon.png','C:/Icon.png','/Assets/Icon.png','Assets//Icon.png'])
        assert.throws(() => normalizeImageResourcePath(value), /full image resource path/);
    const first = {width: 20, height: 10, bytes: 30, file: 'b'}, second = {width: 10, height: 20, bytes: 18, file: 'a'};
    assert(compareImageSize(first, second) < 0);
    assert(compareImageSize(first, {...second, bytes: first.bytes}) > 0);
});

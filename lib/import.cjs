'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {imageName, validatePng, compareImageSize} = require('./images.cjs');
const {assertNoSymlinks, newDirectory, files, hashFile, writeJson, sha256, within} = require('./safety.cjs');

function importResourceImages({directories, wanted, selection = 'preserve', apply = false,
    output, reportFile, inputs = [], validateCandidate, expectedSha256 = {}} = {}) {
    assert(['preserve', 'largest'].includes(selection), 'selection must be preserve or largest');
    assert(Array.isArray(directories) && directories.length, 'directories required');
    wanted = wanted instanceof Map ? wanted : new Map((wanted || []).map(n => typeof n === 'string' ? [n, null] : [n.name, n.kind]));
    for (const name of wanted.keys()) assert(imageName(name).name === name && !imageName(name).reason, `unsafe exact name: ${name}`);
    assert(expectedSha256 && typeof expectedSha256 === 'object' && !Array.isArray(expectedSha256), 'expectedSha256 must be a name-to-digest object');
    const pins = new Map(Object.entries(expectedSha256));
    for (const [name, hash] of pins) assert(wanted.has(name) && typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash), `Invalid PNG pin: ${name}`);
    const inputHashes = inputs.map(hashFile);
    if (reportFile) { assertNoSymlinks(reportFile); assert(!fs.existsSync(reportFile), 'Import report exists'); }
    if (apply) {
        assert(output, 'output required for apply'); assertNoSymlinks(output);
        assert(!fs.existsSync(output), 'Use a new output folder; selected output already exists');
    }
    const diagnostics = [], candidates = new Map(), images = [], seen = new Set();
    let ignoredPngs = 0;
    for (const source of directories) {
        const {directory, kind} = typeof source === 'string' ? {directory: source} : source;
        assert(typeof directory === 'string', 'directory must be a path');
        if (apply) assert(!within(output, directory) && !within(directory, output), 'input and output directories must not overlap');
        for (const file of files(directory)) {
            if (!/\.png$/i.test(file)) continue;
            const name = path.parse(file).name;
            if (!wanted.has(name) || wanted.get(name) && wanted.get(name) !== kind) { ignoredPngs++; continue; }
            if (seen.has(file)) continue;
            seen.add(file);
            if (validateCandidate) validateCandidate({name, kind, file});
            if (fs.statSync(file).size > 64 * 1024 * 1024) {
                diagnostics.push({name, file, reason: 'invalid_png', detail: 'PNG exceeds safety limit'});
                continue;
            }
            const bytes = fs.readFileSync(file);
            let png;
            try { png = validatePng(bytes); }
            catch (error) {
                diagnostics.push({name, file, reason: 'invalid_png', detail: error.message});
                continue;
            }
            if (pins.has(name) && pins.get(name) !== png.sha256) {
                diagnostics.push({name, file, reason: 'different_revision', detail: png.sha256});
                continue;
            }
            const value = {name, kind, file, ...png, pixels: png.width * png.height};
            if (!candidates.has(name)) candidates.set(name, []);
            candidates.get(name).push(value);
        }
    }
    for (const [name, kind] of wanted) {
        const rows = candidates.get(name) || [];
        if (!rows.length) { diagnostics.push({name, kind, reason: 'missing_valid_selected_png'}); continue; }
        if (selection === 'preserve' && new Set(rows.map(r => r.sha256)).size > 1) {
            diagnostics.push({name, reason: 'ambiguous_candidates'}); continue;
        }
        // Original tie-break: pixel area, encoded byte size, then lexical path.
        rows.sort(compareImageSize);
        images.push(rows[0]);
    }
    const report = {schema: 1, selection, mode: apply ? 'apply' : 'dry_run', output,
        inputs: inputHashes, images, candidates: [...candidates].map(([name, images]) => ({name, images})), diagnostics, ignoredPngs, imported: 0};
    for (const input of inputHashes) assert.equal(hashFile(input.file).sha256, input.sha256, 'Input changed during validation');
    if (apply) {
        assert.equal(images.length, wanted.size, 'Incomplete or ambiguous extraction: ' +
            diagnostics.filter(d => ['missing_valid_selected_png', 'ambiguous_candidates'].includes(d.reason)).map(d => d.name).join(', '));
        const lower = new Set();
        for (const {name} of images) { assert(!lower.has(name.toLowerCase()), `case-insensitive filename collision: ${name}`); lower.add(name.toLowerCase()); }
        newDirectory(output);
        for (const image of images) {
            assertNoSymlinks(image.file);
            const bytes = fs.readFileSync(image.file);
            assert.equal(sha256(bytes), image.sha256, 'PNG changed after validation');
            const target = path.join(output, image.name + '.png');
            assertNoSymlinks(target);
            fs.writeFileSync(target, bytes, {flag: 'wx'});
            report.imported++;
        }
    }
    if (reportFile) writeJson(reportFile, report);
    return report;
}
module.exports = {importResourceImages};

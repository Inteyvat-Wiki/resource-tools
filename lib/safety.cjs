'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function assertNoSymlinks(file) {
    let cursor = path.resolve(file);
    while (true) {
        try { assert(!fs.lstatSync(cursor).isSymbolicLink(), `symlink/junction refused: ${cursor}`); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        const parent = path.dirname(cursor);
        if (parent === cursor) break;
        cursor = parent;
    }
    return path.resolve(file);
}
function within(root, file) {
    const relative = path.relative(path.resolve(root), path.resolve(file));
    return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}
function newDirectory(directory) {
    directory = assertNoSymlinks(directory);
    assert.notEqual(directory, path.parse(directory).root, 'root output refused');
    fs.mkdirSync(directory); // nonrecursive, fails on ANY existing directory
    return directory;
}
function* files(directory) {
    assertNoSymlinks(directory);
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a,b) => a.name < b.name ? -1 : 1)) {
        const full = path.join(directory, entry.name);
        assert(!entry.isSymbolicLink(), `symlink/junction refused: ${full}`);
        if (entry.isDirectory()) yield* files(full);
        else if (entry.isFile()) yield full;
    }
}
function hashFile(file) {
    assertNoSymlinks(file);
    const hash = crypto.createHash('sha256'), handle = fs.openSync(file, 'r'), buffer = Buffer.alloc(1024 * 1024);
    let bytes = 0;
    try {
        assert(fs.fstatSync(handle).isFile(), `not a regular file: ${file}`);
        let size;
        while ((size = fs.readSync(handle, buffer, 0, buffer.length, null))) { hash.update(buffer.subarray(0, size)); bytes += size; }
    } finally { fs.closeSync(handle); }
    return {file: path.resolve(file), bytes, sha256: hash.digest('hex')};
}
function writeJson(file, value) {
    assertNoSymlinks(file);
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', {flag: 'wx'});
}
function runProcess(executable, args, {timeoutMs = 120000, log, cwd, input} = {}) {
    assert(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 3600000, 'timeoutMs must be 1..3600000');
    let handle;
    try {
        if (log) { assertNoSymlinks(log); handle = fs.openSync(log, 'wx'); }
        const result = childProcess.spawnSync(executable, args, {cwd, timeout: timeoutMs, killSignal: 'SIGKILL',
            windowsHide: true, shell: false, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
            input, stdio: handle === undefined ? [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] : [input === undefined ? 'ignore' : 'pipe', handle, handle]});
        if (result.error) throw result.error;
        assert.equal(result.status, 0, `External tool failed (${result.status ?? result.signal}): ${log || result.stderr}`);
        return result.stdout || '';
    } finally { if (handle !== undefined) fs.closeSync(handle); }
}
// A failed diagnostic write must never replace the original extraction error.
function failWithReport(file, report, error) {
    const message = error instanceof Error ? error.message : String(error);
    report.error = {code: error?.code, message};
    try { writeJson(file, report); }
    catch (reportError) {
        throw new AggregateError([error, reportError], `${message} (could not write ${file}: ${reportError.message})`, {cause: error});
    }
    throw error;
}
module.exports = {sha256, hashFile, assertNoSymlinks, within, newDirectory, files, writeJson, failWithReport, runProcess};

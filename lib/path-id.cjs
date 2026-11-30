'use strict';
const assert = require('node:assert/strict');

function canonicalPathID(value) {
    assert(typeof value === 'string' && /^-?\d+$/.test(value), 'PathID must be a lossless Int64 decimal string');
    const id = BigInt(value);
    assert(id >= -(1n << 63n) && id < (1n << 63n), 'PathID outside Int64');
    return id.toString();
}
module.exports = {canonicalPathID};

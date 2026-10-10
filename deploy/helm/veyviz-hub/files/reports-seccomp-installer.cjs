'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function install(directory, bytes, expected) {
  assert.match(expected, /^[a-f0-9]{64}$/);
  assert.equal(hash(bytes), expected);
  const dir = fs.lstatSync(directory);
  assert(dir.isDirectory() && !dir.isSymbolicLink());
  const target = `${directory}/${expected}.json`;
  if (!fs.existsSync(target)) {
    const temporary = `${directory}/.${expected}.${process.pid}`;
    const fd = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o444);
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { fs.linkSync(temporary, target); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    finally { fs.unlinkSync(temporary); }
  }
  const entry = fs.lstatSync(target);
  assert(entry.isFile() && !entry.isSymbolicLink());
  assert.equal(hash(fs.readFileSync(target)), expected);
  return target;
}
module.exports = { install };
if (require.main === module) {
  const bytes = fs.readFileSync('/input/profile.json');
  const expected = process.env.PROFILE_SHA256;
  install('/profiles', bytes, expected);
  if (process.argv[2] !== '--check') {
    console.log(JSON.stringify({ profileSHA256: expected, installed: true }));
    setInterval(() => install('/profiles', bytes, expected), 30000);
  }
}

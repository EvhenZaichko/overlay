'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// The pages are not run by these tests: a slip there would only show once the window is opened.
test('every script of the window and of the overlays can be read by the browser', () => {
  const src = path.join(__dirname, '../src');
  const files = ['manager', 'overlay', 'overlay/widgets'].flatMap((dir) => fs.readdirSync(path.join(src, dir)).filter((x) => x.endsWith('.js')).map((x) => path.join(src, dir, x)));
  assert.ok(files.length > 25);
  for (const file of files) {
    const { status, stderr } = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: fs.readFileSync(file), encoding: 'utf8' });
    assert.equal(status, 0, `${path.relative(src, file)}: ${stderr.split('\n').slice(0, 6).join('\n')}`);
  }
});

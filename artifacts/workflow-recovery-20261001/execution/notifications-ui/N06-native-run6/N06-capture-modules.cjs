const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = process.env.N06_CAPTURE_ROOT;
const output = process.env.N06_CAPTURE_PATH;
const role = process.env.N06_CAPTURE_ROLE;

if (!root || !output || !role) throw new Error('N06 module capture configuration missing');

function capture() {
  const prefixes = [
    'libs/contracts/dist/',
    'apps/web/.next/server/',
    'apps/web/lib/',
    'apps/web/app/',
    'apps/web/tests/',
  ];
  const modules = Object.keys(require.cache)
    .filter((file) => {
      const relativePath = path.relative(root, file).split(path.sep).join('/');
      return (relativePath.startsWith('services/') && relativePath.includes('/dist/') || prefixes.some((prefix) => relativePath.startsWith(prefix))) && !relativePath.includes('/node_modules/');
    })
    .sort()
    .map((file) => {
      const relativePath = path.relative(root, file).split(path.sep).join('/');
      const sourcePath = relativePath
        .replace('/dist/', '/src/')
        .replace(/\.js$/, '.ts');
      const sourceAbsolute = path.join(root, sourcePath);
      return {
        path: relativePath,
        sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
        sourcePath: fs.existsSync(sourceAbsolute) ? sourcePath : null,
        sourceSha256: fs.existsSync(sourceAbsolute)
          ? crypto.createHash('sha256').update(fs.readFileSync(sourceAbsolute)).digest('hex')
          : null,
      };
    });
  const buildIdPath = path.join(root, 'apps/web/.next/BUILD_ID');
  const result = {
    role,
    capturedAt: new Date().toISOString(),
    buildId: fs.existsSync(buildIdPath) ? fs.readFileSync(buildIdPath, 'utf8').trim() : null,
    moduleCount: modules.length,
    modules,
  };
  fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
}

capture();
const captureInterval = setInterval(capture, 750);
captureInterval.unref();
process.once('exit', capture);

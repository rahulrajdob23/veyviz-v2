import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import yaml from 'js-yaml';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

test('web and mobile resolve their intended React type major', () => {
  const root = readJson('package.json');
  const web = readJson('apps/web/package.json');
  const mobile = readJson('apps/mobile/package.json');
  const lock = yaml.load(readFileSync('pnpm-lock.yaml', 'utf8'));

  assert.match(web.dependencies.react, /18/);
  assert.match(web.devDependencies['@types/react'], /18/);
  assert.match(mobile.dependencies.react, /19/);
  assert.match(mobile.devDependencies['@types/react'], /19/);

  const webImporter = lock.importers['apps/web'];
  const mobileImporter = lock.importers['apps/mobile'];
  for (const dependency of [
    '@radix-ui/react-icons',
    '@tanstack/react-virtual',
    'lucide-react',
    'next',
    'next-auth',
    'next-intl',
    'next-themes',
    'recharts',
  ]) {
    const resolved = webImporter.dependencies[dependency]?.version;
    assert.equal(typeof resolved, 'string', `missing Web lock resolution for ${dependency}`);
    assert.match(resolved, /@types\+react@18\.|@types\/react@18\./, dependency);
    assert.doesNotMatch(resolved, /@types\+react@19\.|@types\/react@19\./, dependency);
  }

  assert.match(
    mobileImporter.dependencies['react-native'].version,
    /@types(?:\+|\/)react@19\./,
  );
  assert.match(mobileImporter.devDependencies['@types/react'].version, /^19\./);

  const extensions = root.pnpm?.packageExtensions ?? {};
  for (const packageName of [
    '@radix-ui/react-icons@1.3.2',
    '@tanstack/react-virtual@3.13.12',
    'lucide-react@0.469.0',
    'next@15.5.14',
    'next-auth@4.24.13',
    'next-intl@4.8.3',
    'next-themes@0.3.0',
    'recharts@2.15.4',
  ]) {
    assert.equal(
      extensions[packageName]?.peerDependencies?.['@types/react'],
      '*',
      `missing React type peer isolation for ${packageName}`,
    );
  }
});

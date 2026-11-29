#!/usr/bin/env node
/**
 * Update the vendored Discord Embedded App SDK used by the Activity mode.
 *
 * Usage: npm run update:discord-sdk [-- <version>]
 *
 * The front end has no bundler, so the two things js/activity.js needs are
 * bundled once into a single ES module and committed.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const VENDOR = path.join(ROOT, 'vendor', 'discord-sdk');
const WORK = path.join(ROOT, '.cache', 'discord-sdk-update');
const SDK = '@discord/embedded-app-sdk';
const ESBUILD = 'esbuild@0.28.2';
// Packages the SDK ships inside its own output; their licences travel with the bundle.
const BUNDLED = ['big-integer', 'decimal.js-light', 'eventemitter3', 'lodash.transform', 'tslib', 'uuid', 'zod'];

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status})`);
}

const readJson = async (file) => JSON.parse(await fsp.readFile(file, 'utf8'));

async function licenseText(directory) {
  const name = (await fsp.readdir(directory)).find((entry) => /^licen[cs]e/i.test(entry));
  return name ? (await fsp.readFile(path.join(directory, name), 'utf8')).replace(/\r\n/g, '\n').trim() : '';
}

async function main() {
  const wanted = process.argv[2] || 'latest';
  await fsp.rm(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });
  await fsp.writeFile(path.join(WORK, 'package.json'), '{"private":true}\n');
  run('npm', ['install', '--no-audit', '--no-fund', `${SDK}@${wanted}`, ESBUILD, 'tslib'], WORK);

  const modules = path.join(WORK, 'node_modules');
  const version = (await readJson(path.join(modules, SDK, 'package.json'))).version;
  await fsp.writeFile(
    path.join(WORK, 'entry.mjs'),
    `export { DiscordSDK, patchUrlMappings } from '${SDK}';\n`,
  );
  fs.mkdirSync(VENDOR, { recursive: true });
  run('npx', [
    'esbuild', 'entry.mjs', '--bundle', '--format=esm', '--platform=browser', '--target=es2022',
    '--minify', '--legal-comments=inline', `--outfile=${path.join(VENDOR, 'embedded-app-sdk.js')}`,
  ], WORK);

  const sections = [];
  for (const name of [SDK, ...BUNDLED]) {
    const directory = path.join(modules, name);
    const pkg = await readJson(path.join(directory, 'package.json'));
    const text = await licenseText(directory);
    sections.push(`## ${name} (${pkg.license})\n\n${text || `Licensed under ${pkg.license}; see the package on npm.`}`);
  }
  await fsp.writeFile(path.join(VENDOR, 'LICENSE'), `${sections.join('\n\n')}\n`);
  await fsp.writeFile(path.join(VENDOR, 'VERSION.json'), `${JSON.stringify({
    updatedAt: new Date().toISOString(),
    embeddedAppSdk: version,
    source: `npm ${SDK}, bundled with ${ESBUILD}`,
  }, null, 2)}\n`);
  await fsp.rm(WORK, { recursive: true, force: true });
  console.log(`Updated Discord Embedded App SDK ${version}.`);
  console.log('Run npm test and smoke-test the Activity before deploying.');
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

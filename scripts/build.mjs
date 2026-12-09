#!/usr/bin/env node
/**
 * Builds the store packages:
 *
 *   dist/chrome/    Manifest V3 build (Chrome Web Store)
 *   dist/firefox/   Manifest V2 build (addons.mozilla.org)
 *   dist/ytmysubs-<version>-<browser>.zip
 *   dist/SHA256SUMS.txt
 *
 * Both builds share the extension sources in src/; only the manifest and the
 * Chrome-only declarativeNetRequest rules differ.
 */
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createZip } from './zip.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');

const BROWSERS = ['chrome', 'firefox'];
const CHROME_ONLY_FILES = ['rules.json'];
const MANIFEST_FILE = /^manifest\.(base|chrome|firefox)\.json$/;

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

/** Recursively lists files in `dir`, returning ZIP-friendly relative names. */
async function collectFiles(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...await collectFiles(path.join(dir, entry.name), name));
    } else {
      files.push({ name, data: await readFile(path.join(dir, entry.name)) });
    }
  }

  return files;
}

async function main() {
  const base = await readJson(path.join(srcDir, 'manifest.base.json'));
  const pkg = await readJson(path.join(root, 'package.json'));
  const version = base.version;

  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`src/manifest.base.json has an invalid version: ${version}`);
  }
  if (pkg.version !== version) {
    throw new Error(
      `package.json version (${pkg.version}) does not match src/manifest.base.json (${version})`,
    );
  }

  await rm(distDir, { recursive: true, force: true });
  await mkdir(distDir, { recursive: true });

  const archives = [];

  for (const browser of BROWSERS) {
    const outDir = path.join(distDir, browser);
    const partial = await readJson(path.join(srcDir, `manifest.${browser}.json`));
    const { manifest_version: manifestVersion, ...rest } = partial;
    const manifest = { manifest_version: manifestVersion, ...base, ...rest };

    await mkdir(outDir, { recursive: true });

    // Copy the shared extension sources, then the browser-specific manifest.
    for (const entry of await readdir(srcDir, { withFileTypes: true })) {
      if (MANIFEST_FILE.test(entry.name)) continue;
      if (CHROME_ONLY_FILES.includes(entry.name) && browser !== 'chrome') continue;

      if (entry.isDirectory()) {
        await mkdir(path.join(outDir, entry.name), { recursive: true });
        const files = await collectFiles(path.join(srcDir, entry.name), entry.name);
        for (const file of files) {
          await mkdir(path.join(outDir, path.dirname(file.name)), { recursive: true });
          await writeFile(path.join(outDir, file.name), file.data);
        }
      } else {
        await copyFile(path.join(srcDir, entry.name), path.join(outDir, entry.name));
      }
    }

    await writeFile(
      path.join(outDir, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );

    // Verify every file the manifest points at actually shipped.
    for (const icon of Object.values(manifest.icons ?? {})) {
      await readFile(path.join(outDir, icon));
    }

    const files = await collectFiles(outDir);
    const zipName = `ytmysubs-${version}-${browser}.zip`;
    const zipPath = path.join(distDir, zipName);
    const zip = createZip(files);
    await writeFile(zipPath, zip);

    archives.push({
      browser,
      name: zipName,
      size: zip.length,
      sha256: createHash('sha256').update(zip).digest('hex'),
    });
  }

  await writeFile(
    path.join(distDir, 'SHA256SUMS.txt'),
    `${archives.map((a) => `${a.sha256}  ${a.name}`).join('\n')}\n`,
  );

  for (const archive of archives) {
    const kb = (archive.size / 1024).toFixed(1);
    console.log(`Built ${archive.name} (${kb} kB) sha256=${archive.sha256}`);
  }
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

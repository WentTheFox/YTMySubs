/**
 * Verifies the built store packages. Run after `node scripts/build.mjs`
 * (`npm test` does both).
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { listZip } from './zip.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const distDir = path.join(root, 'dist');
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
// Values produced inside a vm context belong to another realm; JSON round-trips
// them so deep equality compares data rather than prototypes.
const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const base = await readJson(path.join(root, 'src', 'manifest.base.json'));
const chromeManifest = await readJson(path.join(distDir, 'chrome', 'manifest.json'));
const firefoxManifest = await readJson(path.join(distDir, 'firefox', 'manifest.json'));

const exists = async (file) => (await readdir(path.dirname(file))).includes(path.basename(file));

/** Recursively lists files, matching the names used inside the archives. */
async function listFiles(dir, prefix = '') {
  const names = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      names.push(...await listFiles(path.join(dir, entry.name), name));
    } else {
      names.push(name);
    }
  }
  return names.sort();
}

/** Loads an extension script against a mock browser API object. */
function loadScript(file, globals) {
  const context = vm.createContext({ console, ...globals });
  new vm.Script(`void 0;\n${file.source}`, { filename: file.name }).runInContext(context);
  return context;
}

function createChromeMock() {
  const state = { onUpdated: null, updates: [] };
  const chrome = {
    get webRequest() {
      throw new Error('The Manifest V3 service worker must not use webRequest');
    },
    tabs: {
      onUpdated: { addListener: (listener) => { state.onUpdated = listener; } },
      update: (tabId, options) => { state.updates.push({ tabId, options }); },
    },
  };
  return { chrome, state };
}

function createFirefoxMock() {
  const state = { onBeforeRequest: null, onUpdated: null, updates: [] };
  const browser = {
    webRequest: {
      onBeforeRequest: { addListener: (listener) => { state.onBeforeRequest = listener; } },
    },
    tabs: {
      onUpdated: { addListener: (listener) => { state.onUpdated = listener; } },
      update: (tabId, options) => { state.updates.push({ tabId, options }); },
    },
  };
  return { browser, state };
}

/** Resolves the redirect a declarativeNetRequest rule set would apply, if any. */
function dnrRedirect(rules, url) {
  const matches = rules
    .filter((rule) => new RegExp(rule.condition.regexFilter).test(url))
    .sort((a, b) => b.priority - a.priority);

  if (matches.length === 0) return undefined;

  const rule = matches[0];
  const match = new RegExp(rule.condition.regexFilter).exec(url);
  return rule.action.redirect.regexSubstitution.replace(/\\(\d)/g, (_, group) => match[group] ?? '');
}

test('chrome build is a Manifest V3 extension', async () => {
  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(chromeManifest.version, base.version);
  assert.equal(chromeManifest.background.service_worker, 'background.js');
  assert.equal(chromeManifest.background.page, undefined);
  assert.equal(chromeManifest.background.scripts, undefined);
  assert.equal(chromeManifest.browser_action, undefined);
  assert.equal(chromeManifest.page_action, undefined);
  assert.equal(chromeManifest.content_security_policy, undefined);
  assert.equal(chromeManifest.permissions.includes('webRequestBlocking'), false);
  assert.equal(chromeManifest.permissions.includes('webRequest'), false);
  assert.equal(chromeManifest.permissions.some((p) => p.includes('/')), false);
  assert.equal(chromeManifest.permissions.includes('declarativeNetRequest'), true);
  assert.equal(chromeManifest.permissions.includes('tabs'), true);
  assert.deepEqual(chromeManifest.host_permissions, ['https://*.youtube.com/*']);
  assert.equal(await exists(path.join(distDir, 'chrome', 'background.js')), true);
});

test('chrome declarativeNetRequest rules redirect the home page', async () => {
  const resources = chromeManifest.declarative_net_request.rule_resources;
  assert.equal(resources.length, 1);
  const rulePath = path.join(distDir, 'chrome', resources[0].path);
  assert.equal(await exists(rulePath), true);

  const rules = await readJson(rulePath);
  assert.ok(rules.length >= 1);

  for (const rule of rules) {
    assert.equal(typeof rule.id, 'number');
    assert.equal(typeof rule.priority, 'number');
    assert.equal(rule.action.type, 'redirect');
    assert.equal(typeof rule.action.redirect.regexSubstitution, 'string');
    assert.deepEqual(rule.condition.resourceTypes, ['main_frame']);
    assert.doesNotThrow(() => new RegExp(rule.condition.regexFilter));
  }

  assert.equal(dnrRedirect(rules, 'https://www.youtube.com/'), 'https://www.youtube.com/feed/subscriptions');
  assert.equal(dnrRedirect(rules, 'https://www.youtube.com'), 'https://www.youtube.com/feed/subscriptions');
  assert.equal(dnrRedirect(rules, 'https://m.youtube.com/'), 'https://m.youtube.com/feed/subscriptions');
  assert.equal(
    dnrRedirect(rules, 'https://www.youtube.com/?pbjreload=102'),
    'https://www.youtube.com/feed/subscriptions',
  );
  assert.equal(
    dnrRedirect(rules, 'https://www.youtube.com/?app=desktop'),
    'https://www.youtube.com/feed/subscriptions?app=desktop',
  );
  assert.equal(dnrRedirect(rules, 'https://www.youtube.com/watch?v=abc'), undefined);
  assert.equal(dnrRedirect(rules, 'https://www.youtube.com/feed/subscriptions'), undefined);
  assert.equal(dnrRedirect(rules, 'https://example.com/'), undefined);
});

test('chrome service worker redirects SPA navigations to the home page', async () => {
  const source = await readFile(path.join(distDir, 'chrome', 'background.js'), 'utf8');
  const { chrome, state } = createChromeMock();

  assert.doesNotThrow(() => loadScript({ name: 'chrome/background.js', source }, { chrome }));
  assert.equal(typeof state.onUpdated, 'function');

  state.onUpdated(7, { url: 'https://www.youtube.com/' });
  assert.deepEqual(plain(state.updates), [
    { tabId: 7, options: { url: 'https://www.youtube.com/feed/subscriptions' } },
  ]);

  state.onUpdated(7, { url: 'https://www.youtube.com/watch?v=abc' });
  assert.equal(state.updates.length, 1);
});

test('firefox build is a Manifest V2 extension that blocks requests', async () => {
  assert.equal(firefoxManifest.manifest_version, 2);
  assert.equal(firefoxManifest.version, base.version);
  assert.deepEqual(firefoxManifest.background.scripts, ['background.js']);
  assert.equal(firefoxManifest.permissions.includes('webRequestBlocking'), true);
  assert.equal(firefoxManifest.permissions.includes('webRequest'), true);
  assert.equal(await exists(path.join(distDir, 'firefox', 'background.js')), true);

  const source = await readFile(path.join(distDir, 'firefox', 'background.js'), 'utf8');
  const { browser, state } = createFirefoxMock();

  assert.doesNotThrow(() => loadScript({ name: 'firefox/background.js', source }, { browser }));
  assert.equal(typeof state.onBeforeRequest, 'function');

  const redirect = (url) => plain(state.onBeforeRequest({ method: 'GET', url }));
  assert.deepEqual(redirect('https://www.youtube.com/'), {
    redirectUrl: 'https://www.youtube.com/feed/subscriptions',
  });
  assert.deepEqual(redirect('https://m.youtube.com/?feature=youtu.be#top'), {
    redirectUrl: 'https://m.youtube.com/feed/subscriptions?feature=youtu.be#top',
  });
  assert.equal(redirect('https://www.youtube.com/watch?v=abc'), undefined);
});

test('zips contain the extension at the archive root', async () => {
  const entries = await readdir(distDir);

  for (const browser of ['chrome', 'firefox']) {
    const zipName = `ytmysubs-${base.version}-${browser}.zip`;
    assert.ok(entries.includes(zipName), `${zipName} was not built`);

    const zip = await readFile(path.join(distDir, zipName));
    const names = listZip(zip).sort();
    assert.ok(names.includes('manifest.json'));
    assert.ok(names.includes('background.js'));
    assert.ok(names.includes('icons/48.png'));
    assert.equal(names.some((name) => name.startsWith(`${zipName}/`)), false);
    assert.equal(names.some((name) => name.startsWith('dist/')), false);

    if (browser === 'chrome') {
      assert.ok(names.includes('rules.json'));
      assert.deepEqual(names, await listFiles(path.join(distDir, 'chrome')));
    }
  }
});

test('checksums match the built archives', async () => {
  const sums = (await readFile(path.join(distDir, 'SHA256SUMS.txt'), 'utf8')).trim().split('\n');
  assert.equal(sums.length, 2);

  for (const line of sums) {
    const [hash, name] = line.split(/\s+/);
    const actual = createHash('sha256')
      .update(await readFile(path.join(distDir, name)))
      .digest('hex');
    assert.equal(actual, hash, `${name} checksum does not match`);
  }
});

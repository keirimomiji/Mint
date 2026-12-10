import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readJson, withLock, writeJson } from './files.js';

const repository = 'keirimomiji/Mint';
const releaseApi = `https://api.github.com/repos/${repository}/releases`;
export const assetName = 'mint-core.json';
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const sha256Pattern = /^sha256:[a-f0-9]{64}$/;
const maxAssetSize = 64 * 1024;

function versionParts(version) {
  const match = typeof version === 'string' && version.match(versionPattern);
  if (!match || match[4]?.split('.').some((id) => /^0\d+$/.test(id))) throw new Error('Invalid Mint release version.');
  return { numbers: match.slice(1, 4).map(BigInt), prerelease: match[4]?.split('.') ?? [] };
}

function compare(a, b) {
  return a === b ? 0 : a > b ? 1 : -1;
}

export function compareVersions(left, right) {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let i = 0; i < a.numbers.length; i += 1) {
    const difference = compare(a.numbers[i], b.numbers[i]);
    if (difference) return difference;
  }
  if (!a.prerelease.length || !b.prerelease.length) return compare(!a.prerelease.length, !b.prerelease.length);
  for (let i = 0; i < Math.min(a.prerelease.length, b.prerelease.length); i += 1) {
    const x = a.prerelease[i];
    const y = b.prerelease[i];
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    const difference = nx && ny ? compare(BigInt(x), BigInt(y)) : nx !== ny ? compare(ny, nx) : compare(x, y);
    if (difference) return difference;
  }
  return compare(a.prerelease.length, b.prerelease.length);
}

export function checkCore(document, expectedVersion) {
  if (document?.schema !== 1 || document.version !== expectedVersion || typeof document.skill !== 'string'
    || Buffer.byteLength(document.skill) > maxAssetSize || document.skill.includes('\0')
    || !/^---\r?\nname: mint\r?\ndescription: [^\r\n]+\r?\n---\r?\n\s*\S/.test(document.skill)) {
    throw new Error('The verified release has an incompatible Mint Core format.');
  }
  versionParts(document.version);
  return { version: document.version, skill: document.skill.replaceAll('\r\n', '\n') };
}

function selectRelease(releases, channel) {
  const candidates = [];
  for (const release of releases) {
    if (!release || release.draft !== false || typeof release.tag_name !== 'string' || !release.tag_name.startsWith('v')) continue;
    const version = release.tag_name.slice(1);
    try {
      const parts = versionParts(version);
      if (channel === 'stable' && (release.prerelease || parts.prerelease.length)) continue;
    } catch {
      continue;
    }
    const asset = release.assets?.find(({ name }) => name === assetName);
    if (!asset) continue;
    candidates.push({ version, url: asset.browser_download_url, digest: asset.digest, size: asset.size });
  }
  return candidates.sort((a, b) => compareVersions(b.version, a.version))[0] ?? null;
}

function expectedUrl(version) {
  return `https://github.com/${repository}/releases/download/v${version}/${assetName}`;
}

function verifyMetadata(release) {
  versionParts(release.version);
  if (release.url !== expectedUrl(release.version) || !sha256Pattern.test(release.digest)
    || !Number.isSafeInteger(release.size) || release.size < 1 || release.size > maxAssetSize) {
    throw new Error('Mint could not verify the release asset metadata on GitHub.');
  }
}

async function responseBytes(response, maximum) {
  if (!response.body || Number(response.headers.get('content-length')) > maximum) throw new Error('Unexpected release download size.');
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > maximum) throw new Error('Unexpected release download size.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

export async function checkRelease(root, channel, intervalHours, { fetcher = fetch, now = Date.now } = {}) {
  if (!['stable', 'experimental'].includes(channel)) throw new Error('Channel must be stable or experimental.');
  const cachePath = join(root, `release-${channel}.json`);
  const currentCache = () => readJson(cachePath);
  const recent = (cache) => cache && cache.checkedAt <= now() && now() - cache.checkedAt < intervalHours * 3_600_000;
  const cache = await currentCache();
  if (recent(cache)) return cache;
  return withLock(root, `release-${channel}`, async () => {
    const previous = await currentCache();
    if (recent(previous)) return previous;
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'keirimomiji-Mint' };
    if (previous?.etag) headers['If-None-Match'] = previous.etag;
    let result;
    try {
      const endpoint = channel === 'stable' ? `${releaseApi}/latest` : `${releaseApi}?per_page=100`;
      const response = await fetcher(endpoint, { headers, redirect: 'error', signal: AbortSignal.timeout(7000) });
      if (response.status === 304 && previous) {
        result = { release: previous.release ?? null, etag: previous.etag };
      } else if (response.status === 404 && channel === 'stable') {
        result = { release: null };
      } else {
        if (!response.ok) throw new Error(`GitHub release check returned HTTP ${response.status}.`);
        const manifest = JSON.parse(await responseBytes(response, 4 * 1024 * 1024));
        const release = selectRelease(channel === 'stable' ? [manifest] : manifest, channel);
        if (release) verifyMetadata(release);
        result = { release, etag: response.headers.get('etag') };
      }
    } catch (error) {
      // Cache failures too, so an offline device will not retry every session.
      result = { release: null, error: error.message };
    }
    const next = { ...result, checkedAt: now() };
    await writeJson(cachePath, next);
    return next;
  });
}

const downloadHosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com']);

export async function downloadCore(release, fetcher = fetch) {
  verifyMetadata(release);
  let url = new URL(release.url);
  const signal = AbortSignal.timeout(12_000);
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !downloadHosts.has(url.hostname)) {
      throw new Error('GitHub returned an unexpected release download location.');
    }
    const response = await fetcher(url, { signal, redirect: 'manual' });
    if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
      url = new URL(response.headers.get('location'), url);
      await response.body?.cancel();
      continue;
    }
    if (!response.ok) throw new Error(`Mint asset download returned HTTP ${response.status}.`);
    const bytes = await responseBytes(response, release.size);
    const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
    if (bytes.length !== release.size || digest !== release.digest) throw new Error('Mint release integrity verification failed.');
    return checkCore(JSON.parse(bytes), release.version);
  }
  throw new Error('Too many redirects downloading the Mint release.');
}

export async function takeUpdateNotice(root, channel, version) {
  const path = join(root, 'update-notices.json');
  try {
    return await withLock(root, 'update-notice', async () => {
      const notices = await readJson(path) ?? {};
      if (notices[channel] === version) return false;
      await writeJson(path, { ...notices, [channel]: version });
      return true;
    });
  } catch (error) {
    if (error.code === 'MINT_BUSY') return false;
    throw error;
  }
}

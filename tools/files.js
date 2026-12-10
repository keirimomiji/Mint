import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export async function readText(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function readJson(path) {
  const document = await readText(path);
  if (document === null) return null;
  try {
    return JSON.parse(document);
  } catch {
    throw new Error(`Invalid JSON in ${path}.`);
  }
}

export async function writeAtomic(path, content) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), `.mint-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, content, { flag: 'wx', mode: 0o600, flush: true });
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export function writeJson(path, data) {
  return writeAtomic(path, `${JSON.stringify(data, null, 2)}\n`);
}

export async function unlinkIfPresent(path) {
  try {
    await unlink(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function withLock(root, name, action) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const path = join(root, `${name}.lock`);
  let file;
  try {
    file = await open(path, 'wx', 0o600);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const busy = new Error(`Another Mint operation holds ${name}. Run mint doctor to inspect the lock.`);
    busy.code = 'MINT_BUSY';
    throw busy;
  }
  try {
    await file.writeFile(`${process.pid}\n`);
    return await action();
  } finally {
    try {
      await file.close();
    } finally {
      await unlinkIfPresent(path);
    }
  }
}

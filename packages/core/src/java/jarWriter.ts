// Writes a folder of compiled classes into a jar (a zip with stored, uncompressed entries), so
// tools that only take jars can use it, and copies a jar without some of its entries (their
// compressed data as it is). No dependencies; jars stay under the zip limit of 65,535 entries and
// 4 GB, which class folders of an extension and libraries are far below.
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';
import { readJarEntries } from './classFile';

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = -1;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

/** Files under `dir`, as paths relative to it with `/`, sorted. */
function filesUnder(dir: string, prefix = '', found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) filesUnder(path.join(dir, entry.name), relative, found);
    else if (entry.isFile()) found.push(relative);
  }
  return found;
}

/** The newest modification time of the files under `dir`, in ms. */
export function newestFileTime(dir: string): number {
  let newest = 0;
  for (const file of filesUnder(dir)) newest = Math.max(newest, statSync(path.join(dir, ...file.split('/'))).mtimeMs);
  return newest;
}

/** Whether `jar` exists and is newer than every file in `dir`. */
export function jarIsCurrent(dir: string, jar: string): boolean {
  try {
    return statSync(jar).mtimeMs >= newestFileTime(dir);
  } catch {
    return false;
  }
}

/** One entry's data as it goes into the zip, and what its headers say about it. */
interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflated. */
  method: number;
  data: Buffer | Uint8Array;
  crc: number;
  size: number;
  time: number;
  date: number;
}

/** Writes entries into `jar`, replacing it once complete. */
function writeZip(jar: string, entries: Iterable<ZipEntry>): number {
  mkdirSync(path.dirname(jar), { recursive: true });
  const partial = `${jar}.partial`;
  const fd = openSync(partial, 'w');
  const central: Buffer[] = [];
  let offset = 0;
  let count = 0;
  const write = (buffer: Buffer | Uint8Array) => {
    writeSync(fd, buffer);
    offset += buffer.length;
  };
  try {
    for (const entry of entries) {
      if (++count > 0xffff) throw new Error(`${jar} would have more than 65,535 entries, more than a jar without zip64 holds`);
      if (offset > 0xffffffff - entry.data.length) throw new Error(`${jar} would be larger than 4 GB`);
      const nameBytes = Buffer.from(entry.name, 'utf8');
      const version = entry.method === 8 ? 20 : 10;
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(version, 4); // version needed
      local.writeUInt16LE(0x0800, 6); // UTF-8 names
      local.writeUInt16LE(entry.method, 8);
      local.writeUInt16LE(entry.time, 10);
      local.writeUInt16LE(entry.date, 12);
      local.writeUInt32LE(entry.crc, 14);
      local.writeUInt32LE(entry.data.length, 18);
      local.writeUInt32LE(entry.size, 22);
      local.writeUInt16LE(nameBytes.length, 26);
      local.writeUInt16LE(0, 28);
      const header = Buffer.alloc(46);
      header.writeUInt32LE(0x02014b50, 0);
      header.writeUInt16LE(20, 4); // made by
      header.writeUInt16LE(version, 6);
      header.writeUInt16LE(0x0800, 8);
      header.writeUInt16LE(entry.method, 10);
      header.writeUInt16LE(entry.time, 12);
      header.writeUInt16LE(entry.date, 14);
      header.writeUInt32LE(entry.crc, 16);
      header.writeUInt32LE(entry.data.length, 20);
      header.writeUInt32LE(entry.size, 24);
      header.writeUInt16LE(nameBytes.length, 28);
      header.writeUInt32LE(offset, 42);
      central.push(header, nameBytes);
      write(local);
      write(nameBytes);
      write(entry.data);
    }
    const centralStart = offset;
    for (const part of central) write(part);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(count, 8);
    end.writeUInt16LE(count, 10);
    end.writeUInt32LE(offset - centralStart, 12);
    end.writeUInt32LE(centralStart, 16);
    write(end);
  } finally {
    closeSync(fd);
  }
  renameSync(partial, jar);
  return count;
}

/** Writes every file under `dir` into `jar`, replacing it once complete. Returns the number of entries. */
export function writeJar(dir: string, jar: string): number {
  const files = filesUnder(dir);
  if (files.length > 0xffff) throw new Error(`${dir} has ${files.length} files, more than a jar without zip64 holds`);
  // A fixed date (1 Jan 2000) keeps jars the same for the same classes.
  const date = ((2000 - 1980) << 9) | (1 << 5) | 1;
  return writeZip(
    jar,
    (function* () {
      for (const name of files) {
        const data = readFileSync(path.join(dir, ...name.split('/')));
        yield { name, method: 0, data, crc: crc32(data), size: data.length, time: 0, date };
      }
    })(),
  );
}

/**
 * Copies `source` into `target` without the entries `leaveOut` names, and without signatures
 * (they'd no longer match). Entries keep their compressed data. Returns the number copied.
 */
export function copyJarWithout(source: string, target: string, leaveOut: (name: string) => boolean): number {
  const entries = readJarEntries(source).filter((e) => !leaveOut(e.name) && !/^META-INF\/[^/]+\.(SF|RSA|DSA|EC)$/i.test(e.name) && (e.method === 0 || e.method === 8));
  const fd = openSync(source, 'r');
  try {
    const header = Buffer.alloc(30);
    return writeZip(
      target,
      (function* () {
        for (const entry of entries) {
          readSync(fd, header, 0, 30, entry.offset);
          if (header.readUInt32LE(0) !== 0x04034b50) continue;
          const data = Buffer.alloc(entry.compressedSize);
          readSync(fd, data, 0, entry.compressedSize, entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28));
          yield { name: entry.name, method: entry.method, data, crc: entry.crc, size: entry.size, time: entry.time, date: entry.date };
        }
      })(),
    );
  } finally {
    closeSync(fd);
  }
}

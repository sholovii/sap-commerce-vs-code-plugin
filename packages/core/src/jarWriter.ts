// Writes a folder of compiled classes into a jar (a zip with stored, uncompressed entries), so
// tools that only take jars can use it. No dependencies; jars stay under the zip limit of
// 65,535 entries and 4 GB, which class folders of an extension are far below.
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';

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

/** Writes every file under `dir` into `jar`, replacing it once complete. Returns the number of entries. */
export function writeJar(dir: string, jar: string): number {
  const files = filesUnder(dir);
  if (files.length > 0xffff) throw new Error(`${dir} has ${files.length} files, more than a jar without zip64 holds`);
  mkdirSync(path.dirname(jar), { recursive: true });
  const partial = `${jar}.partial`;
  const fd = openSync(partial, 'w');
  const central: Buffer[] = [];
  let offset = 0;
  const write = (buffer: Buffer | Uint8Array) => {
    writeSync(fd, buffer);
    offset += buffer.length;
  };
  // A fixed date (1 Jan 2000) keeps jars the same for the same classes.
  const time = 0;
  const date = ((2000 - 1980) << 9) | (1 << 5) | 1;
  try {
    for (const name of files) {
      const data = readFileSync(path.join(dir, ...name.split('/')));
      const nameBytes = Buffer.from(name, 'utf8');
      const crc = crc32(data);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(10, 4); // version needed
      local.writeUInt16LE(0x0800, 6); // UTF-8 names
      local.writeUInt16LE(0, 8); // stored
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(date, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(nameBytes.length, 26);
      local.writeUInt16LE(0, 28);
      const header = Buffer.alloc(46);
      header.writeUInt32LE(0x02014b50, 0);
      header.writeUInt16LE(20, 4); // made by
      header.writeUInt16LE(10, 6);
      header.writeUInt16LE(0x0800, 8);
      header.writeUInt16LE(0, 10);
      header.writeUInt16LE(time, 12);
      header.writeUInt16LE(date, 14);
      header.writeUInt32LE(crc, 16);
      header.writeUInt32LE(data.length, 20);
      header.writeUInt32LE(data.length, 24);
      header.writeUInt16LE(nameBytes.length, 28);
      header.writeUInt32LE(offset, 42);
      central.push(header, nameBytes);
      write(local);
      write(nameBytes);
      write(data);
    }
    const centralStart = offset;
    for (const part of central) write(part);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(offset - centralStart, 12);
    end.writeUInt32LE(centralStart, 16);
    write(end);
  } finally {
    closeSync(fd);
  }
  renameSync(partial, jar);
  return files.length;
}

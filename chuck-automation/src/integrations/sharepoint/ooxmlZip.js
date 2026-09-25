// ======================================================
// CHUCK - LOW-MEMORY OOXML ZIP PATCHER
// ======================================================
// Rebuilds an XLSX package while copying untouched ZIP members in their
// original compressed form. Only XML members Chuck actually changes are
// inflated/recompressed. This avoids materializing the ~130 MB uncompressed
// COE_All_Research workbook inside a Worker.
// ======================================================

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const UTF8_FLAG = 0x0800;
const DATA_DESCRIPTOR_FLAG = 0x0008;

const textDecoder = new TextDecoder("utf-8");
const textEncoder = new TextEncoder();

export class ZipPatchPackage {
  constructor(bytes) {
    this.bytes = toUint8(bytes);
    const parsed = parseCentralDirectory(this.bytes);
    this.entries = parsed.entries;
    this.entryMap = new Map(parsed.entries.map(entry => [entry.name, entry]));
    this.comment = parsed.comment;
    this.modified = new Map();
    this.smallCache = new Map();
  }

  listNames() {
    return this.entries.map(entry => entry.name);
  }

  has(name) {
    return this.entryMap.has(name);
  }

  async getBytes(name, { cache = true } = {}) {
    if (this.modified.has(name)) return this.modified.get(name);
    if (cache && this.smallCache.has(name)) return this.smallCache.get(name);

    const entry = this.entryMap.get(name);
    if (!entry) throw new Error(`OOXML ZIP entry not found: ${name}`);

    const compressed = this.bytes.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
    let output;
    if (entry.method === 0) {
      output = new Uint8Array(compressed);
    } else if (entry.method === 8) {
      output = await decompressRaw(compressed);
    } else {
      throw new Error(`Unsupported ZIP compression method ${entry.method} for ${name}.`);
    }

    if (cache && output.byteLength <= 2 * 1024 * 1024) {
      this.smallCache.set(name, output);
    }
    return output;
  }

  async getText(name, options = {}) {
    return textDecoder.decode(await this.getBytes(name, options));
  }

  setBytes(name, bytes) {
    if (!this.entryMap.has(name)) throw new Error(`Cannot modify missing OOXML ZIP entry: ${name}`);
    const value = toUint8(bytes);
    this.modified.set(name, value);
    this.smallCache.set(name, value);
  }

  setText(name, text) {
    this.setBytes(name, textEncoder.encode(String(text ?? "")));
  }

  get dirty() {
    return this.modified.size > 0;
  }

  async build() {
    const prepared = [];
    let localOffset = 0;

    for (const entry of this.entries) {
      let method = entry.method;
      let compressed;
      let uncompressedSize = entry.uncompressedSize;
      let crc = entry.crc;

      if (this.modified.has(entry.name)) {
        const raw = this.modified.get(entry.name);
        uncompressedSize = raw.byteLength;
        crc = crc32(raw);
        if (raw.byteLength === 0) {
          method = 0;
          compressed = raw;
        } else {
          method = 8;
          compressed = await compressRaw(raw);
        }
      } else {
        compressed = this.bytes.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
      }

      const compressedSize = compressed.byteLength;
      if ([localOffset, compressedSize, uncompressedSize].some(value => value > 0xffffffff)) {
        throw new Error("ZIP64 output is not supported by the OOXML table patcher.");
      }

      const flags = entry.flags & ~DATA_DESCRIPTOR_FLAG;
      const localExtra = entry.localExtra;
      const localHeader = new Uint8Array(30 + entry.nameBytes.byteLength + localExtra.byteLength);
      const localView = new DataView(localHeader.buffer);
      localView.setUint32(0, SIG_LOCAL, true);
      localView.setUint16(4, entry.versionNeeded, true);
      localView.setUint16(6, flags, true);
      localView.setUint16(8, method, true);
      localView.setUint16(10, entry.modTime, true);
      localView.setUint16(12, entry.modDate, true);
      localView.setUint32(14, crc >>> 0, true);
      localView.setUint32(18, compressedSize >>> 0, true);
      localView.setUint32(22, uncompressedSize >>> 0, true);
      localView.setUint16(26, entry.nameBytes.byteLength, true);
      localView.setUint16(28, localExtra.byteLength, true);
      localHeader.set(entry.nameBytes, 30);
      localHeader.set(localExtra, 30 + entry.nameBytes.byteLength);

      prepared.push({
        entry,
        flags,
        method,
        crc,
        compressed,
        compressedSize,
        uncompressedSize,
        localOffset,
        localHeader
      });
      localOffset += localHeader.byteLength + compressedSize;
    }

    const centralOffset = localOffset;
    const centralParts = [];
    let centralSize = 0;

    for (const item of prepared) {
      const { entry } = item;
      const central = new Uint8Array(
        46 + entry.nameBytes.byteLength + entry.centralExtra.byteLength + entry.commentBytes.byteLength
      );
      const view = new DataView(central.buffer);
      view.setUint32(0, SIG_CENTRAL, true);
      view.setUint16(4, entry.versionMadeBy, true);
      view.setUint16(6, entry.versionNeeded, true);
      view.setUint16(8, item.flags, true);
      view.setUint16(10, item.method, true);
      view.setUint16(12, entry.modTime, true);
      view.setUint16(14, entry.modDate, true);
      view.setUint32(16, item.crc >>> 0, true);
      view.setUint32(20, item.compressedSize >>> 0, true);
      view.setUint32(24, item.uncompressedSize >>> 0, true);
      view.setUint16(28, entry.nameBytes.byteLength, true);
      view.setUint16(30, entry.centralExtra.byteLength, true);
      view.setUint16(32, entry.commentBytes.byteLength, true);
      view.setUint16(34, 0, true);
      view.setUint16(36, entry.internalAttributes, true);
      view.setUint32(38, entry.externalAttributes >>> 0, true);
      view.setUint32(42, item.localOffset >>> 0, true);
      let cursor = 46;
      central.set(entry.nameBytes, cursor);
      cursor += entry.nameBytes.byteLength;
      central.set(entry.centralExtra, cursor);
      cursor += entry.centralExtra.byteLength;
      central.set(entry.commentBytes, cursor);
      centralParts.push(central);
      centralSize += central.byteLength;
    }

    if (prepared.length > 0xffff || centralOffset > 0xffffffff || centralSize > 0xffffffff) {
      throw new Error("ZIP64 output is not supported by the OOXML table patcher.");
    }

    const eocd = new Uint8Array(22 + this.comment.byteLength);
    const eocdView = new DataView(eocd.buffer);
    eocdView.setUint32(0, SIG_EOCD, true);
    eocdView.setUint16(4, 0, true);
    eocdView.setUint16(6, 0, true);
    eocdView.setUint16(8, prepared.length, true);
    eocdView.setUint16(10, prepared.length, true);
    eocdView.setUint32(12, centralSize >>> 0, true);
    eocdView.setUint32(16, centralOffset >>> 0, true);
    eocdView.setUint16(20, this.comment.byteLength, true);
    eocd.set(this.comment, 22);

    const total = centralOffset + centralSize + eocd.byteLength;
    const output = new Uint8Array(total);
    let cursor = 0;
    for (const item of prepared) {
      output.set(item.localHeader, cursor);
      cursor += item.localHeader.byteLength;
      output.set(item.compressed, cursor);
      cursor += item.compressed.byteLength;
    }
    for (const central of centralParts) {
      output.set(central, cursor);
      cursor += central.byteLength;
    }
    output.set(eocd, cursor);
    return output;
  }
}

function parseCentralDirectory(bytes) {
  const eocdOffset = findEocd(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const diskEntries = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralSize = view.getUint32(eocdOffset + 12, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  const commentLength = view.getUint16(eocdOffset + 20, true);

  if (diskEntries === 0xffff || totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new Error("ZIP64 XLSX packages are not supported by the OOXML table patcher.");
  }
  if (diskEntries !== totalEntries) throw new Error("Multi-disk ZIP packages are not supported.");

  const entries = [];
  let cursor = centralOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (view.getUint32(cursor, true) !== SIG_CENTRAL) {
      throw new Error(`Invalid ZIP central directory at entry ${index}.`);
    }

    const versionMadeBy = view.getUint16(cursor + 4, true);
    const versionNeeded = view.getUint16(cursor + 6, true);
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const modTime = view.getUint16(cursor + 12, true);
    const modDate = view.getUint16(cursor + 14, true);
    const crc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const entryCommentLength = view.getUint16(cursor + 32, true);
    const internalAttributes = view.getUint16(cursor + 36, true);
    const externalAttributes = view.getUint32(cursor + 38, true);
    const localOffset = view.getUint32(cursor + 42, true);

    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error("ZIP64 entry detected; unsupported by the OOXML table patcher.");
    }

    const nameStart = cursor + 46;
    const nameBytes = bytes.slice(nameStart, nameStart + nameLength);
    const centralExtra = bytes.slice(nameStart + nameLength, nameStart + nameLength + extraLength);
    const commentBytes = bytes.slice(
      nameStart + nameLength + extraLength,
      nameStart + nameLength + extraLength + entryCommentLength
    );
    const name = decodeName(nameBytes, flags);

    if (view.getUint32(localOffset, true) !== SIG_LOCAL) {
      throw new Error(`Invalid ZIP local header for ${name}.`);
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const localExtraStart = localOffset + 30 + localNameLength;
    const localExtra = bytes.slice(localExtraStart, localExtraStart + localExtraLength);
    const dataStart = localExtraStart + localExtraLength;

    entries.push({
      name,
      nameBytes,
      versionMadeBy,
      versionNeeded,
      flags,
      method,
      modTime,
      modDate,
      crc,
      compressedSize,
      uncompressedSize,
      internalAttributes,
      externalAttributes,
      localOffset,
      localExtra,
      centralExtra,
      commentBytes,
      dataStart
    });

    cursor = nameStart + nameLength + extraLength + entryCommentLength;
  }

  if (cursor !== centralOffset + centralSize) {
    // Some producers include padding. It is safe to rebuild without it, but
    // reject impossible offsets that would indicate a bad parser assumption.
    if (cursor > centralOffset + centralSize) throw new Error("ZIP central directory size is inconsistent.");
  }

  return {
    entries,
    comment: bytes.slice(eocdOffset + 22, eocdOffset + 22 + commentLength)
  };
}

function findEocd(bytes) {
  const min = Math.max(0, bytes.byteLength - 0xffff - 22);
  for (let offset = bytes.byteLength - 22; offset >= min; offset -= 1) {
    if (
      bytes[offset] === 0x50 &&
      bytes[offset + 1] === 0x4b &&
      bytes[offset + 2] === 0x05 &&
      bytes[offset + 3] === 0x06
    ) {
      return offset;
    }
  }
  throw new Error("XLSX ZIP end-of-central-directory record was not found.");
}

function decodeName(bytes, flags) {
  // OOXML member names are ASCII/UTF-8. The UTF-8 flag is honored; ASCII is
  // compatible either way, which covers every standard XLSX part name.
  return textDecoder.decode(bytes);
}

async function decompressRaw(bytes) {
  return transformBytes(bytes, new DecompressionStream("deflate-raw"));
}

async function compressRaw(bytes) {
  return transformBytes(bytes, new CompressionStream("deflate-raw"));
}

async function transformBytes(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function toUint8(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new Error("Expected ArrayBuffer/Uint8Array bytes.");
}

const CRC_TABLE = buildCrcTable();
function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
}

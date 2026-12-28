/**
 * Metadata Service — Injects BWF BEXT, CART, and RIFF INFO tags into WAV files.
 *
 * WHY insert before data (not append after):
 * EBU Tech 3285 (BWF spec) mandates bext chunk be "positioned at the beginning
 * of the file before any other optional chunk." While generic RIFF parsers like
 * MediaInfo scan the whole file and find chunks anywhere, strict broadcast
 * readers (iMediaImport by OMT, and others) only scan chunks BEFORE the data
 * chunk. An earlier binary-append approach placed bext/CART/LIST after data,
 * which made the metadata invisible to those readers — broadcast automation
 * would import files with blank title/artist even though the chunks were
 * physically present.
 *
 * WHY not a full parse/serialize via prx-wavefile:
 * That library's toBuffer() re-serializes the entire WAV from scratch and
 * produces malformed output for some FFmpeg-generated WAVs (audio intact but
 * chunk structure broken, rendering the file unplayable).
 *
 * The surgical insert approach:
 *   1. Scan the input RIFF to locate every chunk (chunk IDs + offsets + sizes)
 *   2. Strip any existing bext/cart/LIST chunks (prevents duplication on
 *      re-process — stale chunks would otherwise linger ahead of new ones and
 *      get read first)
 *   3. Rebuild: RIFF header + kept pre-data chunks + NEW bext/cart/LIST + data
 *      chunk verbatim + kept post-data chunks
 *   4. Patch the RIFF header size
 *
 * The fmt and data chunks remain byte-identical to the input.
 */
import fs from "node:fs";
import path from "node:path";
import { WaveFile } from "prx-wavefile";
import type { CustomField } from "../../shared/types";

export interface BextChunk {
  description?: string;
  originator?: string;
  originatorReference?: string;
  originationDate?: string;
  originationTime?: string;
  timeReference?: number;
}

export interface CartChunk {
  version?: string;
  title?: string;
  artist?: string;
  cutId?: string;
  clientId?: string;
  category?: string;
  classification?: string;
  outCue?: string;
  startDate?: string;
  endDate?: string;
  producer?: string;
  zeroDbReference?: string;
}

// ─── Binary helpers ───────────────────────────────────────────────────────────

/**
 * Write a string into a fixed-width byte buffer, padded with 0x00.
 * Truncates if the string is longer than the field width.
 */
function writeFixedString(str: string, width: number): Buffer {
  const buf = Buffer.alloc(width, 0);
  buf.write(str.slice(0, width), 0, "ascii");
  return buf;
}

/** Write a 32-bit little-endian unsigned integer. */
function writeUInt32LE(value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeUInt32LE(value >>> 0);
  return buf;
}

/** Write a 16-bit little-endian unsigned integer. */
function writeUInt16LE(value: number): Buffer {
  const buf = Buffer.alloc(2);
  buf.writeUInt16LE(value & 0xffff);
  return buf;
}

/** Write a 4-byte ASCII chunk ID (e.g. "bext", "cart", "LIST"). */
function writeChunkId(id: string): Buffer {
  return writeFixedString(id, 4);
}

// ─── Chunk builders ───────────────────────────────────────────────────────────

/**
 * Build a BWF BEXT chunk as raw bytes.
 *
 * Layout (EBU Tech 3285):
 *   description      256 bytes
 *   originator        32 bytes
 *   originatorRef     32 bytes
 *   originationDate   10 bytes
 *   originationTime    8 bytes
 *   timeRefLow         4 bytes (uint32)
 *   timeRefHigh        4 bytes (uint32)
 *   version            2 bytes (uint16)
 *   UMID              64 bytes
 *   loudnessValue      2 bytes (uint16)
 *   loudnessRange      2 bytes (uint16)
 *   maxTruePeakLevel   2 bytes (uint16)
 *   maxMomentary       2 bytes (uint16)
 *   maxShortTerm       2 bytes (uint16)
 *   reserved         180 bytes
 *   codingHistory     variable (we use 0)
 *   ─────────────────────────
 *   Total fixed:     602 bytes
 */
function buildBextChunk(bext: {
  description?: string;
  originator?: string;
  originatorReference?: string;
  originationDate?: string;
  originationTime?: string;
}): Buffer {
  const dataSize = 602; // no codingHistory
  const parts: Buffer[] = [
    writeChunkId("bext"),
    writeUInt32LE(dataSize),
    writeFixedString(bext.description || "", 256),
    writeFixedString(bext.originator || "", 32),
    writeFixedString(bext.originatorReference || "", 32),
    writeFixedString(bext.originationDate || "", 10),
    writeFixedString(bext.originationTime || "", 8),
    writeUInt32LE(0), // timeReference low
    writeUInt32LE(0), // timeReference high
    writeUInt16LE(0), // version
    writeFixedString("", 64),  // UMID
    writeUInt16LE(0), // loudnessValue
    writeUInt16LE(0), // loudnessRange
    writeUInt16LE(0), // maxTruePeakLevel
    writeUInt16LE(0), // maxMomentaryLoudness
    writeUInt16LE(0), // maxShortTermLoudness
    writeFixedString("", 180), // reserved
    // codingHistory: 0 bytes (empty)
  ];
  return Buffer.concat(parts);
}

/**
 * Build a CART chunk as raw bytes.
 *
 * Layout (AES46-2002):
 *   version            4 bytes
 *   title             64 bytes
 *   artist            64 bytes
 *   cutId             64 bytes
 *   clientId          64 bytes
 *   category          64 bytes
 *   classification    64 bytes
 *   outCue            64 bytes
 *   startDate         10 bytes
 *   startTime          8 bytes
 *   endDate           10 bytes
 *   endTime            8 bytes
 *   producerAppId     64 bytes
 *   producerAppVersion 64 bytes
 *   userDef           64 bytes
 *   levelReference     4 bytes (uint32)
 *   postTimer       8×8=64 bytes
 *   reserved         276 bytes
 *   url             1024 bytes
 *   tagText          variable (we use 0)
 *   ─────────────────────────
 *   Total fixed:    2048 bytes
 */
function buildCartChunk(cart: {
  version?: string;
  title?: string;
  artist?: string;
  cutId?: string;
  clientId?: string;
  category?: string;
  classification?: string;
  outCue?: string;
  startDate?: string;
  startTime?: string;
  endDate?: string;
  endTime?: string;
  producerAppId?: string;
  producerAppVersion?: string;
  userDef?: string;
}): Buffer {
  const dataSize = 2048; // no tagText

  // Build 8 PostTimer entries (each: 4-byte usage string + 4-byte uint32 value).
  // Default: empty usage, value = 0xFFFFFFFF (unused marker per AES46).
  const postTimerParts: Buffer[] = [];
  for (let i = 0; i < 8; i++) {
    postTimerParts.push(writeFixedString("", 4));
    postTimerParts.push(writeUInt32LE(0xFFFFFFFF));
  }

  const parts: Buffer[] = [
    writeChunkId("cart"),
    writeUInt32LE(dataSize),
    writeFixedString(cart.version || "0101", 4),
    writeFixedString(cart.title || "", 64),
    writeFixedString(cart.artist || "", 64),
    writeFixedString(cart.cutId || "", 64),
    writeFixedString(cart.clientId || "", 64),
    writeFixedString(cart.category || "", 64),
    writeFixedString(cart.classification || "", 64),
    writeFixedString(cart.outCue || "", 64),
    writeFixedString(cart.startDate || "", 10),
    writeFixedString(cart.startTime || "", 8),
    writeFixedString(cart.endDate || "", 10),
    writeFixedString(cart.endTime || "", 8),
    writeFixedString(cart.producerAppId || "", 64),
    writeFixedString(cart.producerAppVersion || "", 64),
    writeFixedString(cart.userDef || "", 64),
    writeUInt32LE(0), // levelReference
    ...postTimerParts,
    writeFixedString("", 276), // reserved
    writeFixedString("", 1024), // url
    // tagText: 0 bytes (empty)
  ];
  return Buffer.concat(parts);
}

/**
 * Build a LIST-INFO chunk containing RIFF INFO tags.
 *
 * Each sub-chunk: 4-byte tag ID + 4-byte size + value bytes + null terminator.
 * RIFF spec requires sub-chunks to be word-aligned (even byte count).
 */
function buildListInfoChunk(tags: Record<string, string>): Buffer | null {
  const entries = Object.entries(tags).filter(([, v]) => v && v.length > 0);
  if (entries.length === 0) return null;

  const subChunks: Buffer[] = [];
  for (const [tag, value] of entries) {
    const valueBuf = Buffer.from(value, "ascii");
    // Sub-chunk size includes the null terminator
    const subSize = valueBuf.length + 1;
    subChunks.push(writeChunkId(tag));
    subChunks.push(writeUInt32LE(subSize));
    subChunks.push(valueBuf);
    subChunks.push(Buffer.from([0])); // null terminator
    // Pad to even length if needed
    if (subSize % 2 !== 0) {
      subChunks.push(Buffer.from([0]));
    }
  }

  const subChunkData = Buffer.concat(subChunks);
  // LIST chunk: "LIST" + size + "INFO" + sub-chunks
  const listSize = 4 + subChunkData.length; // 4 for "INFO" format ID
  return Buffer.concat([
    writeChunkId("LIST"),
    writeUInt32LE(listSize),
    writeFixedString("INFO", 4),
    subChunkData,
  ]);
}

// ─── Main service ─────────────────────────────────────────────────────────────

/** Chunks we own and must rewrite on every inject (stripped from input). */
const OWNED_CHUNK_IDS = new Set(["bext", "cart", "LIST"]);

interface ParsedChunk {
  id: string;      // 4-char chunk ID
  offset: number;  // Offset of chunk header (ID) in input buffer
  size: number;    // Declared size from header (data bytes only, excludes header)
  totalBytes: number; // Full footprint = 8 (header) + size + (size % 2) padding
}

/**
 * Scan a RIFF/WAVE buffer and return every top-level chunk with its offset.
 *
 * Stops at the first malformed chunk rather than throwing — we'd rather
 * preserve whatever we could parse than abort the whole injection. RIFF spec:
 * sub-chunks must be word-aligned, so an odd `size` implies 1 pad byte.
 */
function scanChunks(buf: Buffer): ParsedChunk[] {
  const chunks: ParsedChunk[] = [];
  let cursor = 12; // Skip "RIFF" + size + "WAVE"
  while (cursor + 8 <= buf.length) {
    const id = buf.toString("ascii", cursor, cursor + 4);
    const size = buf.readUInt32LE(cursor + 4);
    const padded = size + (size & 1);
    const totalBytes = 8 + padded;
    if (cursor + totalBytes > buf.length) break; // Truncated chunk — stop
    chunks.push({ id, offset: cursor, size, totalBytes });
    cursor += totalBytes;
  }
  return chunks;
}

export class MetadataService {
  /**
   * Inject BWF BEXT, CART, and RIFF INFO metadata into a WAV file.
   *
   * Inserts the new chunks BEFORE the data chunk (BWF-spec positioning) and
   * strips any pre-existing bext/cart/LIST chunks so stale metadata from a
   * prior pass can't linger ahead of the new chunks. Everything else (fmt,
   * fact, cue, data payload, post-data chunks) is preserved byte-for-byte.
   */
  injectMetadata(
    inputPath: string,
    outputPath: string,
    bext?: any,
    cart?: any,
    additional?: any
  ): void {
    const inputBuffer = fs.readFileSync(inputPath);

    // Validate input is a RIFF/WAVE file
    const riffId = inputBuffer.toString("ascii", 0, 4);
    const waveId = inputBuffer.toString("ascii", 8, 12);
    if (riffId !== "RIFF" || waveId !== "WAVE") {
      throw new Error(
        `Input is not a valid WAV file: expected "RIFF...WAVE", got "${riffId}...${waveId}"`
      );
    }

    // Build the new metadata chunks to insert.
    const newChunks: Buffer[] = [];
    if (bext) newChunks.push(buildBextChunk(bext));
    if (cart) newChunks.push(buildCartChunk(cart));
    if (additional) {
      const infoTags: Record<string, string> = {};
      if (additional.album) infoTags["IPRD"] = additional.album;
      if (additional.year) infoTags["ICRD"] = additional.year;
      if (additional.genre) infoTags["IGNR"] = additional.genre;
      if (additional.comment) infoTags["ICMT"] = additional.comment;
      if (cart?.title) infoTags["INAM"] = cart.title;
      if (cart?.artist) infoTags["IART"] = cart.artist;
      const listChunk = buildListInfoChunk(infoTags);
      if (listChunk) newChunks.push(listChunk);
    }

    if (newChunks.length === 0) {
      // No metadata to inject — just copy the file
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      fs.copyFileSync(inputPath, outputPath);
      return;
    }

    // Scan existing chunks, separate into kept-pre-data / data / kept-post-data.
    // Any bext/cart/LIST chunks anywhere in the input are dropped — the new
    // ones are the sole authoritative copy in the output.
    const allChunks = scanChunks(inputBuffer);
    const dataIdx = allChunks.findIndex((c) => c.id === "data");
    if (dataIdx < 0) {
      // No data chunk found — fall back to tail-append rather than corrupt.
      // Should be unreachable for any valid WAV the pipeline produces.
      const metadataBuffer = Buffer.concat(newChunks);
      const newRiffSize = inputBuffer.readUInt32LE(4) + metadataBuffer.length;
      const out = Buffer.alloc(inputBuffer.length + metadataBuffer.length);
      inputBuffer.copy(out, 0);
      out.writeUInt32LE(newRiffSize >>> 0, 4);
      metadataBuffer.copy(out, inputBuffer.length);
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      fs.writeFileSync(outputPath, out);
      return;
    }

    const preDataChunks = allChunks.slice(0, dataIdx).filter((c) => !OWNED_CHUNK_IDS.has(c.id));
    const dataChunk = allChunks[dataIdx];
    const postDataChunks = allChunks.slice(dataIdx + 1).filter((c) => !OWNED_CHUNK_IDS.has(c.id));

    const slice = (c: ParsedChunk) =>
      inputBuffer.subarray(c.offset, c.offset + c.totalBytes);

    const newMetadataBuffer = Buffer.concat(newChunks);

    // Assemble the output: RIFF header (12 bytes) + pre-data chunks + new
    // metadata + data chunk + post-data chunks.
    const parts: Buffer[] = [
      inputBuffer.subarray(0, 12),
      ...preDataChunks.map(slice),
      newMetadataBuffer,
      slice(dataChunk),
      ...postDataChunks.map(slice),
    ];
    const outputBuffer = Buffer.concat(parts);

    // Patch RIFF size: (total file size - 8), stored at offset 4 as uint32 LE.
    outputBuffer.writeUInt32LE((outputBuffer.length - 8) >>> 0, 4);

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, outputBuffer);
  }

  /**
   * Inject custom metadata fields into audio file.
   * Appends custom field values to BEXT description field.
   *
   * WHY still uses prx-wavefile: custom fields modify existing BEXT content
   * (reads description, appends to it, writes back). This requires parsing the
   * existing chunks. Since this runs on files that were already successfully
   * created by the binary-append path above, the round-trip is safe.
   *
   * @param filePath - Path to audio file (WAV only)
   * @param customFields - Custom field definitions with {token} templates
   * @param extractedValues - Values extracted from filename pattern
   */
  injectCustomFields(
    filePath: string,
    customFields: CustomField[],
    extractedValues: Record<string, string>
  ): void {
    if (!customFields || customFields.length === 0) {
      return;
    }

    if (!filePath.toLowerCase().endsWith('.wav')) {
      console.warn('Custom fields only supported for WAV files');
      return;
    }

    try {
      const buffer = fs.readFileSync(filePath);
      const wave = new WaveFile(buffer) as any;

      // Import token substitution
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy CJS require avoids a circular import at module load
      const { substituteTokens } = require('../services/metadataTokens');

      // Prepare custom fields with substituted values
      const fieldStrings = customFields.map(field => {
        const value = substituteTokens(field.value, extractedValues);
        return `${field.name}: ${value}`;
      });

      // Append to existing BEXT description
      const existingDescription = wave.bext?.description || '';
      const customFieldsSection = fieldStrings.join(' | ');

      const newDescription = existingDescription
        ? `${existingDescription} | ${customFieldsSection}`
        : customFieldsSection;

      wave.bext = wave.bext || {};
      wave.bext.description = newDescription;

      // Write back
      const outputBuffer = wave.toBuffer();
      fs.writeFileSync(filePath, outputBuffer);

      console.log(`✓ Injected ${customFields.length} custom fields`);
    } catch (error) {
      console.error('Failed to inject custom fields:', error);
      throw error;
    }
  }
}

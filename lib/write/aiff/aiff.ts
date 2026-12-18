import type { WriteChunk } from '../core/chunks.js';
import { InvalidFileError, UnsupportedFeatureError } from '../core/errors.js';
import { type ByteSource, openSource } from '../core/source.browser.js';
import type { TagPatch, WriteOptions } from '../core/types.js';
import { buildId3Update } from '../id3v2/id3v2.js';

/**
 * Rebuild FORM framing while streaming all non-ID3 chunks unchanged.
 * AIFF and AIFF-C keep their tags in an `ID3 ` chunk, like WAV, with big-endian chunk sizes.
 */
export async function buildAiffUpdate(source: ByteSource, patch: TagPatch, options: WriteOptions) {
  if (source.size < 12) {
    throw new InvalidFileError('Truncated AIFF header');
  }
  const header = await source.read(0, 12);
  const type = String.fromCharCode(...header.subarray(8, 12));
  if (String.fromCharCode(...header.subarray(0, 4)) !== 'FORM' || (type !== 'AIFF' && type !== 'AIFC')) {
    throw new UnsupportedFeatureError('Only FORM/AIFF and FORM/AIFC containers are supported');
  }
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  let end = view.getUint32(4) + 8;
  if (end < 12 || end > source.size) {
    throw new InvalidFileError('Invalid AIFF FORM size');
  }
  const chunks: WriteChunk[] = [];
  let tag: Uint8Array = new Uint8Array(0);
  let hasTag = false;
  let hasCommon = false;
  let count = 0;
  for (let offset = 12; offset < end; ) {
    if (++count > 100_000) {
      throw new InvalidFileError('Too many AIFF chunks');
    }
    if (offset + 8 > end) {
      throw new InvalidFileError('Truncated AIFF chunk header');
    }
    const chunk = await source.read(offset, 8);
    const id = String.fromCharCode(...chunk.subarray(0, 4));
    const size = new DataView(chunk.buffer, chunk.byteOffset, 8).getUint32(4);
    if (offset + 8 + size > end) {
      // A FORM size too small, its last chunk ending exactly at the end of the file (with or
      // without its pad byte): a writer grew that chunk without the FORM size (task 53).
      const chunkEnd = offset + 8 + size;
      if (end < source.size && (chunkEnd === source.size || chunkEnd + (size % 2) === source.size)) {
        end = source.size;
      } else {
        throw new InvalidFileError('AIFF chunk exceeds container size');
      }
    }
    // Some writers omit the pad byte of an odd-sized final chunk; it is restored below.
    const length = Math.min(8 + size + (size % 2), end - offset);
    if (id === 'ID3 ' || id === 'id3 ') {
      if (hasTag) {
        throw new UnsupportedFeatureError('Multiple AIFF ID3 chunks are not supported');
      }
      if (size > 64 * 1024 * 1024 + 20) {
        throw new InvalidFileError('AIFF ID3 chunk exceeds 64 MiB');
      }
      tag = await source.read(offset + 8, size);
      if (size < 10 || String.fromCharCode(...tag.subarray(0, 3)) !== 'ID3') {
        throw new InvalidFileError('Invalid AIFF ID3 chunk');
      }
      hasTag = true;
    } else {
      if (id === 'COMM') {
        if (size < 18) {
          throw new InvalidFileError('Truncated AIFF common chunk');
        }
        hasCommon = true;
      }
      chunks.push({ source, offset, length });
      if (length % 2) {
        chunks.push(new Uint8Array(1));
      }
    }
    offset += length;
  }
  if (!hasCommon) {
    throw new InvalidFileError('AIFF requires a COMM chunk');
  }
  const tagSource = await openSource(tag);
  let update: Awaited<ReturnType<typeof buildId3Update>>;
  try {
    update = await buildId3Update(tagSource, patch, options, true);
    if (update.audioLength !== 0) {
      throw new InvalidFileError('Unexpected bytes after AIFF ID3 tag');
    }
  } finally {
    await tagSource.close();
  }
  const id3Header = new Uint8Array(8);
  id3Header.set([73, 68, 51, 32]); // 'ID3 '
  new DataView(id3Header.buffer).setUint32(4, update.metadata.length);
  chunks.push(id3Header, update.metadata);
  if (update.metadata.length % 2) {
    chunks.push(new Uint8Array(1));
  }
  const formSize = 4 + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  if (formSize > 0xffffffff) {
    throw new UnsupportedFeatureError('AIFF exceeds the FORM 32-bit size limit');
  }
  view.setUint32(4, formSize);
  // Bytes outside the declared FORM container remain outside it.
  if (end < source.size) {
    chunks.push({ source, offset: end, length: source.size - end });
  }
  return { chunks: [header, ...chunks], paddingBytes: update.paddingBytes };
}

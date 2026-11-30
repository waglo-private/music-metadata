import { TokenWriter } from 'strtok3';
import { UINT8, UINT32_BE } from 'token-types';
import { type FrameWarningCollector, ID3v2Parser } from '../../id3v2/ID3v2Parser.js';
import { ID3v2Header } from '../../id3v2/ID3v2Token.js';
import { AdtsFrameHeader } from '../../mpeg/AdtsFrameHeader.js';
import { UINT32SYNCSAFE } from '../../tokens/id3v2.js';
import {
  InvalidFileError,
  InvalidPatchError,
  UnsupportedFeatureError,
  UnsupportedFormatError
} from '../core/errors.js';
import type { ByteSource } from '../core/source.shared.js';
import type { WriteOptions } from '../core/types.js';
import type { InternalPatch } from '../mapping/common.js';
import { applyId3Patch } from '../mapping/id3v2.js';
import {
  decodeFrameData,
  decodeText,
  encodeFrame,
  type Frame,
  frameFlagsFromV23,
  type Id3Version,
  makeFrames,
  syncSafe
} from './frames.js';

const MAX_TAG_SIZE = 64 * 1024 * 1024;

function ratingBody(data: Uint8Array, unsynchronised: boolean, hasLengthIndicator: boolean): Uint8Array {
  const body = unsynchronised ? ID3v2Parser.removeUnsyncBytes(data) : data;
  return hasLengthIndicator ? body.subarray(4) : body;
}

/** Seed only the POPM bodies so the common rating patch can reuse the original counter bytes. */
function collectReplacementRatings(frames: Frame[], header: Uint8Array, body: Uint8Array): void {
  const tag = ID3v2Header.get(header, 0);
  const warnings: FrameWarningCollector = {
    addWarning(message, recovery) {
      if (recovery !== 'plain-frame-length') {
        throw new InvalidFileError(message);
      }
    }
  };
  for (const { frameHeader, frameDataBytes } of ID3v2Parser.frames(body, tag, warnings, 100_000)) {
    if (frameHeader.id !== 'POPM' && frameHeader.id !== 'POP') {
      continue;
    }
    if (frameDataBytes.length !== frameHeader.length) {
      throw new InvalidFileError('Truncated POPM frame');
    }
    const flags = frameHeader.flags?.format;
    if (flags?.compression || flags?.encryption || flags?.grouping_identity) {
      throw new UnsupportedFeatureError('Cannot edit encoded POPM frames');
    }
    const data = ratingBody(
      frameDataBytes,
      !!flags?.unsynchronisation || (tag.version.major === 4 && tag.flags.unsynchronisation),
      !!flags?.data_length_indicator
    );
    frames.push({ id: 'POPM', flags: 0, data });
  }
}

/** The most zeros taken as padding after a tag: past that, the file is not what it seems. */
const MAX_STRAY_PADDING = 1024 * 1024;

/** How many zero bytes lie between the end of the tag and what follows it (0 when none, or only zeros). */
async function strayPadding(source: ByteSource, from: number, end: number): Promise<number> {
  const limit = Math.min(end, from + MAX_STRAY_PADDING);
  for (let offset = from; offset < limit; ) {
    const chunk = await source.read(offset, Math.min(4096, limit - offset));
    const at = chunk.findIndex(byte => byte !== 0);
    if (at >= 0) {
      return offset + at - from;
    }
    if (chunk.length === 0) {
      break;
    }
    offset += chunk.length;
  }
  // zeros to the end, or more than a megabyte of them: left as they are, and refused as before
  return 0;
}

/** Validate the first audio header without interpreting or rewriting the payload. */
function validateAudioHeader(audio: Uint8Array, audioLength: number): 'mp3' | 'aac' {
  if (audio.length >= 2 && audio[0] === 255 && (audio[1] & 0xf6) === 0xf0) {
    if (audio.length < 7) {
      throw new InvalidFileError('Truncated ADTS header');
    }
    const header = new AdtsFrameHeader(audio);
    if (header.samplingRate === null) {
      throw new InvalidFileError('Invalid ADTS sampling-frequency index');
    }
    const frameLength = header.frameLength | (audio[4] << 3) | (audio[5] >> 5);
    if (frameLength <= header.headerLength) {
      throw new InvalidFileError('Invalid ADTS frame length');
    }
    if (frameLength > audioLength) {
      throw new InvalidFileError('ADTS frame exceeds file size');
    }
    return 'aac';
  }
  if (
    audio.length < 4 ||
    audio[0] !== 255 ||
    (audio[1] & 0xe0) !== 0xe0 ||
    (audio[1] & 0x18) === 0x08 ||
    (audio[1] & 0x06) === 0 ||
    (audio[2] & 0xf0) === 0xf0 ||
    (audio[2] & 0x0c) === 0x0c
  ) {
    throw new UnsupportedFormatError('ID3 tag is not followed by MPEG audio or ADTS AAC');
  }
  return 'mp3';
}

/**
 * ID3v2.3 has no TDRC or TDOR: a recording date is TYER (year), TDAT (DDMM) and TIME (HHMM), and
 * an original date is TORY (year). A year and month alone keep the year only, since v2.3 has no
 * frame for a month without its day.
 */
function v23DateFrames(key: 'TDRC' | 'TDOR', value: unknown): [string, string | null][] {
  const text = Array.isArray(value) ? value[0] : value;
  let year: string | null = null;
  let dayMonth: string | null = null;
  let time: string | null = null;
  if (text !== null && text !== undefined) {
    const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2})?)?)?)?$/.exec(String(text));
    if (!match) {
      throw new InvalidPatchError(
        `${key} needs a date such as 2014, 2014-03-09 or 2014-03-09T21:05 for an ID3v2.3 tag`
      );
    }
    year = match[1];
    dayMonth = match[3] ? `${match[3]}${match[2]}` : null;
    time = match[4] ? `${match[4]}${match[5]}` : null;
  }
  return key === 'TDOR'
    ? [['TORY', year]]
    : [
        ['TYER', year],
        ['TDAT', dayMonth],
        ['TIME', time]
      ];
}

export async function buildId3Update(
  source: ByteSource,
  patch: InternalPatch,
  options: WriteOptions,
  embedded = false
) {
  let audioOffset = 0;
  let oldLength = 0;
  const frames: Frame[] = [];
  // An existing ID3v2.3 tag stays ID3v2.3; anything written from scratch is ID3v2.4.
  let version: Id3Version = 4;
  let audioEnd = source.size;
  if (!embedded && options.replaceId3 && source.size >= 128) {
    const tail = await source.read(source.size - 128, 3);
    if (tail[0] === 84 && tail[1] === 65 && tail[2] === 71) {
      audioEnd -= 128;
    }
  }
  const header = await source.read(0, Math.min(10, source.size));
  if (header[0] === 73 && header[1] === 68 && header[2] === 51) {
    if (header.length < 10) {
      throw new InvalidFileError('Truncated ID3 header');
    }
    if (options.replaceId3) {
      if (![2, 3, 4].includes(header[3])) {
        throw new UnsupportedFeatureError('Unsupported ID3 version');
      }
      const allowedFlags = header[3] === 2 ? 0xc0 : header[3] === 3 ? 0xe0 : 0xf0;
      if (header[4] === 255 || (header[5] & ~allowedFlags) !== 0) {
        throw new InvalidFileError('Invalid ID3 header');
      }
      const length = syncSafe(header, 6);
      if (length > MAX_TAG_SIZE) {
        throw new InvalidFileError('ID3 tag exceeds 64 MiB');
      }
      const hasFooter = header[3] === 4 && (header[5] & 0x10) !== 0;
      audioOffset = 10 + length + (hasFooter ? 10 : 0);
      if (audioOffset > audioEnd) {
        throw new InvalidFileError('ID3 tag exceeds file size');
      }
      if (hasFooter) {
        const footer = await source.read(audioOffset - 10, 10);
        if (
          footer[0] !== 51 ||
          footer[1] !== 68 ||
          footer[2] !== 73 ||
          !footer.subarray(3).every((value, index) => value === header[index + 3])
        ) {
          throw new InvalidFileError('Invalid ID3 footer');
        }
      }
      if (patch.rating?.length) {
        collectReplacementRatings(frames, header, await source.read(10, length));
      }
    } else {
      if (header[3] !== 3 && header[3] !== 4) {
        throw new UnsupportedFeatureError('Only ID3v2.3 and ID3v2.4 tags are writable');
      }
      version = header[3];
      // v2.3 tag-level unsynchronisation (0x80) is undone below; v2.4 applies it per frame and stays refused.
      const unsynchronised = version === 3 && (header[5] & 0x80) !== 0;
      if (header[4] !== 0 || (header[5] & ~(version === 3 ? 0xa0 : 0x20)) !== 0) {
        throw new UnsupportedFeatureError('ID3 tag flags, extended headers and footers are not supported');
      }
      oldLength = syncSafe(header, 6);
      if (oldLength > MAX_TAG_SIZE) {
        throw new InvalidFileError('ID3 tag exceeds 64 MiB');
      }
      audioOffset = 10 + oldLength;
      if (audioOffset > source.size) {
        throw new InvalidFileError('ID3 tag exceeds file size');
      }
      let data = await source.read(10, oldLength);
      if (unsynchronised) {
        // The whole v2.3 tag body, frame headers included, was unsynchronised; it is written back without.
        data = ID3v2Parser.removeUnsyncBytes(Uint8Array.from(data));
      }
      let offset = 0;
      while (offset < data.length) {
        if (data[offset] === 0) {
          if (data.subarray(offset).some(byte => byte !== 0)) {
            throw new InvalidFileError('Nonzero ID3 padding');
          }
          break;
        }
        if (offset + 10 > data.length) {
          throw new InvalidFileError('Truncated ID3 frame header');
        }
        const id = String.fromCharCode(...data.subarray(offset, offset + 4));
        if (!/^[A-Z0-9]{4}$/.test(id)) {
          throw new InvalidFileError('Invalid ID3 frame ID');
        }
        const size = version === 3 ? UINT32_BE.get(data, offset + 4) : syncSafe(data, offset + 4);
        if (size === 0) {
          throw new InvalidFileError('Empty ID3 frame');
        }
        const rawFlags = (data[offset + 8] << 8) | data[offset + 9];
        // v2.3 flags are converted to the v2.4 layout, and back when the frame is encoded.
        const flags = version === 3 ? frameFlagsFromV23(rawFlags) : rawFlags;
        if ((flags & ~0x704f) !== 0) {
          throw new InvalidFileError('Reserved ID3 frame flags');
        }
        if (offset + 10 + size > data.length) {
          throw new InvalidFileError('ID3 frame exceeds tag size');
        }
        const frame: Frame = { id, flags, data: data.slice(offset + 10, offset + 10 + size) };
        if (id === 'POPM' && patch.rating?.length && !(flags & 0x4c)) {
          frame.data = ratingBody(frame.data, !!(flags & 2), !!(flags & 1));
          frame.flags &= ~3;
        }
        frames.push(frame);
        offset += 10 + size;
        if (frames.length > 100_000) {
          throw new InvalidFileError('Too many ID3 frames');
        }
      }
    }
  }
  if (!embedded && audioOffset > 0) {
    // Zeros between the tag and the first audio frame are padding the tag's length does not
    // count: players skip them. They become part of the tag's own padding.
    const stray = await strayPadding(source, audioOffset, audioEnd);
    audioOffset += stray;
    oldLength += stray;
  }
  const format: 'mp3' | 'aac' | 'wav' = embedded
    ? 'wav'
    : validateAudioHeader(await source.read(audioOffset, Math.min(7, audioEnd - audioOffset)), audioEnd - audioOffset);
  const replace = (key: string, value: unknown) => {
    if (version === 3 && (key === 'TDRC' || key === 'TDOR')) {
      for (const [frame, text] of v23DateFrames(key, value)) {
        replace(frame, text);
      }
      // A stray v2.4 date frame in the v2.3 tag would win over them when read: it goes.
      value = null;
    }
    const [id, ...description] = key.split(':');
    const matches = (frame: Frame) => {
      if (frame.id !== id) {
        return false;
      }
      if (description.length === 0) {
        return true;
      }
      return decodeText(decodeFrameData(frame)).split('\0')[0]?.toLowerCase() === description.join(':').toLowerCase();
    };
    const index = frames.findIndex(matches);
    const retained = frames.filter(frame => !matches(frame));
    retained.splice(
      index < 0 ? retained.length : Math.min(index, retained.length),
      0,
      ...makeFrames(key, value, version)
    );
    frames.splice(0, frames.length, ...retained);
  };
  applyId3Patch(frames, patch, replace, version);
  for (const [key, value] of Object.entries(patch.native ?? {})) {
    replace(key, value);
  }

  const encoded = frames.map(frame => encodeFrame(frame, version));
  const length = encoded.reduce((sum, frame) => sum + frame.length, 0);
  const padding = options.padding ?? 8192;
  if (!Number.isSafeInteger(padding) || padding < 0) {
    throw new InvalidPatchError('padding must be a non-negative integer');
  }
  const bodyLength = padding === 0 ? length : Math.max(oldLength, length + padding);
  if (bodyLength > MAX_TAG_SIZE) {
    throw new InvalidPatchError('ID3 tag exceeds 64 MiB');
  }
  const writer = new TokenWriter(bodyLength + 10);
  writer.writeBuffer(Uint8Array.of(73, 68, 51, version, 0));
  writer.writeToken(UINT8, 0);
  writer.writeToken(UINT32SYNCSAFE, bodyLength);
  for (const frame of encoded) {
    writer.writeBuffer(frame);
  }
  writer.writeZeros(bodyLength - length);
  return {
    format,
    metadata: writer.toUint8Array(),
    audioOffset,
    audioLength: audioEnd - audioOffset,
    paddingBytes: bodyLength - length
  };
}

import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { InvalidFileError, parseBuffer, parseFile, updateBuffer, updateFile } from '../lib/index.js';

function chunk(id: string, data: Buffer, pad = 0) {
  const header = Buffer.alloc(8);
  header.write(id);
  header.writeUInt32BE(data.length, 4);
  return Buffer.concat([header, data, ...(data.length % 2 ? [Buffer.from([pad])] : [])]);
}
function form(body: Buffer[], type = 'AIFF') {
  const content = Buffer.concat([Buffer.from(type), ...body]);
  const header = Buffer.alloc(8);
  header.write('FORM');
  header.writeUInt32BE(content.length, 4);
  return Buffer.concat([header, content]);
}
// One channel, 800 frames of 16 bits at 8000 Hz (80-bit extended sample rate).
const common = Buffer.from([0, 1, 0, 0, 3, 0x20, 0, 16, 0x40, 0x0b, 0xfa, 0, 0, 0, 0, 0, 0, 0]);
const sound = chunk('SSND', Buffer.concat([Buffer.alloc(8), Buffer.alloc(1600, 42)]));
// An odd-sized chunk with a nonzero pad byte, which must be copied as it is.
const odd = chunk('ANNO', Buffer.from('odd'), 127);
function aiff(extra: Buffer[] = [], type = 'AIFF') {
  // AIFF-C adds a compression type and its name to the common chunk.
  const compression = type === 'AIFC' ? [Buffer.from('NONE\x0enot compressed\0', 'latin1')] : [];
  return form([chunk('COMM', Buffer.concat([common, ...compression])), odd, ...extra, sound], type);
}
function chunks(data: Uint8Array) {
  const buffer = Buffer.from(data);
  const result: { id: string; bytes: Buffer; data: Buffer }[] = [];
  for (let p = 12; p < buffer.readUInt32BE(4) + 8; ) {
    const size = buffer.readUInt32BE(p + 4);
    const end = p + 8 + size + (size % 2);
    result.push({
      id: buffer.toString('ascii', p, p + 4),
      bytes: buffer.subarray(p, end),
      data: buffer.subarray(p + 8, p + 8 + size)
    });
    p = end;
  }
  return result;
}
const patch = { artist: 'Björk feat. 坂本龍一', artists: ['Björk', '坂本龍一'], title: 'Title' };
/** A v2.3 tag holding one Latin-1 TALB frame; its length is odd for an odd-length value. */
function legacyTag(album: string) {
  const frame = Buffer.concat([
    Buffer.from('TALB'),
    Buffer.from([0, 0, 0, album.length + 1, 0, 0, 0]),
    Buffer.from(album)
  ]);
  return Buffer.concat([Buffer.from([73, 68, 51, 3, 0, 0, 0, 0, 0, frame.length]), frame]);
}

describe('AIFF ID3 writing', () => {
  it.each(['AIFF', 'AIFC'])('adds an ID3 chunk to %s, preserving the other chunks and trailing bytes', async type => {
    const input = aiff([], type);
    const output = await updateBuffer(Buffer.concat([input, Buffer.from('trailer')]), patch, { padding: 0 });
    expect(Buffer.from(output.subarray(-7)).toString()).toBe('trailer');
    expect(Buffer.from(output).readUInt32BE(4)).toBe(output.length - 7 - 8);
    expect(Buffer.from(output).toString('ascii', 8, 12)).toBe(type);
    const written = chunks(output);
    expect(written.map(c => c.id)).toEqual(['COMM', 'ANNO', 'SSND', 'ID3 ']);
    expect(written.slice(0, 3)).toEqual(chunks(input));
    expect([...written[3].data.subarray(0, 4)]).toEqual([73, 68, 51, 4]);
    const metadata = await parseBuffer(output, { mimeType: 'audio/aiff' });
    expect(metadata.format.container).toBe(type === 'AIFF' ? 'AIFF' : 'AIFF-C');
    expect(metadata.format.tagTypes).toContain('ID3v2.4');
    expect(metadata.common.title).toBe('Title');
    expect(metadata.common.artist).toBe(patch.artist);
    expect(metadata.common.artists).toEqual(patch.artists);
  });

  it('is idempotent', async () => {
    for (const options of [{ padding: 0 }, {}]) {
      const once = await updateBuffer(aiff(), patch, options);
      expect(Buffer.from(await updateBuffer(once, patch, options))).toEqual(Buffer.from(once));
    }
  });

  it.each(['ID3 ', 'id3 '])('updates an existing ID3v2.3 "%s" chunk in place as ID3v2.3', async id => {
    for (const album of ['Odd', 'Even']) {
      const legacy = legacyTag(album);
      const input = aiff([chunk(id, legacy)]);
      // as theca asks (Robin, 2026-12-21): ID3v2.3 kept, several values joined with "/"
      const asked = { padding: 0, id3Version: 3, id3v23Separator: '/' } as const;
      const output = await updateBuffer(input, patch, asked);
      expect(Buffer.from(output).readUInt32BE(4)).toBe(output.length - 8);
      const written = chunks(output);
      expect(written.map(c => c.id)).toEqual(['COMM', 'ANNO', 'SSND', 'ID3 ']);
      expect(written.slice(0, 3)).toEqual(chunks(input).filter(c => c.id !== id));
      const tag = written[3].data;
      expect([...tag.subarray(0, 6)]).toEqual([73, 68, 51, 3, 0, 0]);
      expect(tag.subarray(10, legacy.length)).toEqual(legacy.subarray(10));
      const metadata = await parseBuffer(output, { mimeType: 'audio/aiff' }, { id3v23Separator: '/' });
      expect(metadata.format.tagTypes).toContain('ID3v2.3');
      expect(metadata.common.album).toBe(album);
      expect(metadata.common.artists).toEqual(patch.artists);
      expect(Buffer.from(await updateBuffer(output, patch, asked))).toEqual(Buffer.from(output));
    }
  });

  it('pads an odd-sized ID3 chunk to an even length', async () => {
    const output = await updateBuffer(aiff(), { title: 'Even' }, { padding: 0 });
    const tag = chunks(output).at(-1)!;
    expect(tag.data.length % 2).toBe(1);
    expect(tag.bytes.length).toBe(8 + tag.data.length + 1);
    expect(output.length % 2).toBe(0);
    expect((await parseBuffer(output, { mimeType: 'audio/aiff' })).common.title).toBe('Even');
  });

  it('restores the missing pad byte of an odd-sized final chunk', async () => {
    const input = form([chunk('COMM', common), sound, odd.subarray(0, -1)]);
    expect(input.length % 2).toBe(1);
    const output = await updateBuffer(input, patch, { padding: 0 });
    const written = chunks(output);
    expect(written.map(c => c.id)).toEqual(['COMM', 'SSND', 'ANNO', 'ID3 ']);
    expect(written[2].data.toString()).toBe('odd');
    expect((await parseBuffer(output, { mimeType: 'audio/aiff' })).common.title).toBe('Title');
  });

  it('upgrades an ID3v2.2 tag to ID3v2.3, or replaces it with explicit opt-in', async () => {
    const input = aiff([chunk('ID3 ', Buffer.from([73, 68, 51, 2, 0, 0, 0, 0, 0, 0]))]);
    const upgraded = await updateBuffer(input, patch, { id3Version: 3, id3v23Separator: '/' });
    expect((await parseBuffer(upgraded, { mimeType: 'audio/aiff' })).format.tagTypes).toContain('ID3v2.3');
    const output = await updateBuffer(input, patch, { replaceId3: true });
    expect((await parseBuffer(output, { mimeType: 'audio/aiff' })).format.tagTypes).toContain('ID3v2.4');
  });

  it('rejects truncated containers, invalid chunk sizes, missing COMM and duplicate tags', async () => {
    const input = aiff();
    for (const length of [input.length - 1, input.length - 100, 20, 12]) {
      await expect(updateBuffer(input.subarray(0, length), patch)).rejects.toThrow(InvalidFileError);
    }
    const oversized = Buffer.from(input);
    oversized.writeUInt32BE(0x7fffffff, 12 + 8 + 18 + 8 + 4 + 4); // SSND size
    await expect(updateBuffer(oversized, patch)).rejects.toThrow('AIFF chunk exceeds container size');
    await expect(updateBuffer(form([sound]), patch)).rejects.toThrow('COMM');
    const tag = chunk('ID3 ', legacyTag('A'));
    await expect(updateBuffer(aiff([tag, tag]), patch)).rejects.toThrow('Multiple AIFF ID3 chunks');
    await expect(updateBuffer(aiff([chunk('ID3 ', Buffer.from('not a tag'))]), patch)).rejects.toThrow(
      'Invalid AIFF ID3 chunk'
    );
  });

  it('takes a FORM size too small when its last chunk ends exactly at the end of the file', async () => {
    // Task 53: an AIFF whose ID3 chunk was grown without its FORM size: 64 bytes short.
    const padded = Buffer.concat([legacyTag('Being John Malkovich'), Buffer.alloc(80)]);
    padded[9] += 80; // the padding inside the tag
    const tag = chunk('ID3 ', padded);
    const whole = aiff([tag]);
    const short = Buffer.from(whole);
    short.writeUInt32BE(whole.readUInt32BE(4) - 64, 4);
    const read = await parseBuffer(short, { mimeType: 'audio/aiff' });
    expect(read.common.album).toBe('Being John Malkovich');
    const output = await updateBuffer(short, { title: 'Amphibian' }, { padding: 0, id3Version: 3 });
    expect(Buffer.from(output).readUInt32BE(4)).toBe(output.length - 8);
    expect(chunks(output).map(c => c.id)).toEqual(['COMM', 'ANNO', 'SSND', 'ID3 ']);
    const { common: tags } = await parseBuffer(output, { mimeType: 'audio/aiff' });
    expect([tags.title, tags.album]).toEqual(['Amphibian', 'Being John Malkovich']);
    // A chunk past the FORM size that does not end at the end of the file is still refused.
    await expect(updateBuffer(Buffer.concat([short, Buffer.alloc(2)]), patch)).rejects.toThrow(
      'AIFF chunk exceeds container size'
    );
  });

  it('writes files, and leaves a truncated file untouched', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'aiff-editor-'));
    try {
      const target = path.join(directory, 'test.aiff');
      const sample = path.join(import.meta.dirname, 'samples', 'aiff', 'M1F1-int8-AFsp.aif');
      await copyFile(sample, target);
      const before = await parseFile(target, { duration: true });
      const result = await updateFile(target, patch);
      expect(result.format).toBe('aiff');
      const once = await readFile(target);
      const after = await parseFile(target, { duration: true });
      expect(after.common.artists).toEqual(patch.artists);
      expect(after.format.duration).toBe(before.format.duration);
      expect(after.format.numberOfSamples).toBe(before.format.numberOfSamples);
      // Every original chunk is still there, unchanged and in order.
      const original = chunks(await readFile(sample));
      expect(chunks(once).slice(0, original.length)).toEqual(original);
      await updateFile(target, patch);
      expect(await readFile(target)).toEqual(once);

      const truncated = once.subarray(0, once.length - 5);
      await writeFile(target, truncated);
      await expect(updateFile(target, patch)).rejects.toThrow(InvalidFileError);
      expect(await readFile(target)).toEqual(truncated);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

// The fork's own ID3v2 writing tests (Cantheca's task 163): upstream split write-tag-id3v2.test.ts
// into write-id3v2-tag, write-id3v2-frames and write-id3v2-audio-offset; these are not in them.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBuffer, parseFile, updateBuffer, updateFile } from '../lib/index.js';
import { UINT32SYNCSAFE } from '../lib/tokens/id3v2.js';
import { encodeFrame, makeFrames, syncSafe } from '../lib/write/id3v2/frames.js';

const sample = path.join(
  import.meta.dirname,
  'samples',
  "mp3/MusicBrainz - Beth Hart - Sinner's Prayer [id3v2.4].V2.mp3"
);
const input = await readFile(sample);
const audioOffset = (data: Uint8Array) => (data[0] === 73 ? 10 + syncSafe(data, 6) : 0);
const payload = input.subarray(audioOffset(input));

async function withCopy(verify: (target: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(tmpdir(), 'id3v24-'));
  try {
    const target = path.join(directory, 'output.mp3');
    await writeFile(target, payload);
    await verify(target);
    const output = await readFile(target);
    expect(output.subarray(audioOffset(output))).toEqual(payload);
    expect(await readFile(sample)).toEqual(input);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function tag(body: Uint8Array): Uint8Array {
  const header = Uint8Array.of(73, 68, 51, 4, 0, 0, 0, 0, 0, 0);
  UINT32SYNCSAFE.put(header, 6, body.length);
  return Buffer.concat([header, body, payload]);
}

it('writes a file with zero bytes between the ID3 tag and the audio, the zeros kept', async () => {
  // Some encoders leave zeros after the tag's own length (1,044 of them in three MP3 of a live
  // album): players skip them to the first frame. Upstream keeps them as they are (Robin,
  // 2026-12-21: the fork no longer takes them into the tag's padding).
  const tagEnd = audioOffset(input);
  const strayed = Buffer.concat([input.subarray(0, tagEnd), Buffer.alloc(1044), payload]);
  const updated = await updateBuffer(strayed, { title: 'Lumières de vie' });
  expect((await parseBuffer(updated)).common.title).toBe('Lumières de vie');
  const after = Buffer.from(updated.subarray(audioOffset(updated)));
  expect(after.equals(Buffer.concat([Buffer.alloc(1044), payload]))).toBe(true);
  const again = await updateBuffer(updated, { title: 'Encore' });
  expect((await parseBuffer(again)).common.title).toBe('Encore');
});

it('still refuses a tag followed by something that is not audio', async () => {
  const tagEnd = audioOffset(input);
  const junk = Buffer.concat([input.subarray(0, tagEnd), Buffer.alloc(16), Buffer.from('not audio')]);
  await expect(updateBuffer(junk, { title: 'x' })).rejects.toThrow(/not followed by MPEG audio/);
  const zeros = Buffer.concat([input.subarray(0, tagEnd), Buffer.alloc(4096)]);
  await expect(updateBuffer(zeros, { title: 'x' })).rejects.toThrow(/not followed by MPEG audio/);
});

describe('ID3v2.3 in-place updates', () => {
  // An ID3v2.3 tag is edited as such when asked, several values joined with "/" (Robin, 2026-12-21:
  // theca passes id3Version: 3 and id3v23Separator: '/', as Picard writes ID3v2.3)
  const updateBuffer = (source: Uint8Array, patch: Parameters<typeof updateBufferAny>[1], options = {}) =>
    updateBufferAny(source, patch, { id3Version: 3, id3v23Separator: '/', ...options });
  const updateFile = (target: string, patch: Parameters<typeof updateFileAny>[1], options = {}) =>
    updateFileAny(target, patch, { id3Version: 3, id3v23Separator: '/', ...options });
  const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
  /** A v2.3 frame: plain 32-bit size, v2.3 flag bits. */
  function frame23(id: string, body: Uint8Array, flags = 0): Buffer {
    const header = Buffer.alloc(10);
    header.write(id, 0, 'ascii');
    header.writeUInt32BE(body.length, 4);
    header.writeUInt16BE(flags, 8);
    return Buffer.concat([header, body]);
  }
  function tag23(body: Uint8Array, flags = 0): Buffer {
    const header = Buffer.from([73, 68, 51, 3, 0, flags, 0, 0, 0, 0]);
    UINT32SYNCSAFE.put(header, 6, body.length);
    return Buffer.concat([header, body, payload]);
  }
  /** Split a written v2.3 tag into its complete frames (header included). */
  function frames23(data: Uint8Array): { id: string; bytes: Buffer }[] {
    const buffer = Buffer.from(data);
    const end = 10 + syncSafe(buffer, 6);
    const frames: { id: string; bytes: Buffer }[] = [];
    for (let offset = 10; offset + 10 <= end && buffer[offset] !== 0; ) {
      const length = 10 + buffer.readUInt32BE(offset + 4);
      frames.push({
        id: buffer.toString('latin1', offset, offset + 4),
        bytes: buffer.subarray(offset, offset + length)
      });
      offset += length;
    }
    return frames;
  }
  const unsynchronise = (data: Uint8Array) =>
    Buffer.from(
      [...data].flatMap((byte, index) =>
        byte === 0xff && (index === data.length - 1 || data[index + 1] === 0 || data[index + 1] >= 0xe0)
          ? [byte, 0]
          : [byte]
      )
    );

  // Over 127 bytes, so that a plain size differs from a sync-safe one.
  const title = frame23('TIT2', Buffer.concat([Buffer.from([1]), utf16('旧标题 '.repeat(40))]));
  const oldArtist = frame23('TPE1', Buffer.from('\0Old artist', 'latin1'));
  // Binary data with false syncs, and the v2.3 "file alter preservation" flag.
  const binary = frame23(
    'PRIV',
    Buffer.concat([Buffer.from('owner\0'), Buffer.from([0xff, 0xe0, 0xff, 0, 0xff])]),
    0x4000
  );
  const oldArtists = frame23('TXXX', Buffer.from('\0Artists\0Old artist', 'latin1'));
  const album = frame23('TALB', Buffer.from('\0Original album', 'latin1'));
  const ids = ['87c5dedd-371d-4a53-9f7f-80522fb7f3cb', '11111111-2222-4333-8444-555555555555'];
  const patch = { artist: 'Björk feat. 坂本龍一', artists: ['Björk', '坂本龍一'], mbArtistId: ids };

  it('keeps the tag ID3v2.3, the untouched frames byte-identical and the frame order', async () => {
    const source = tag23(Buffer.concat([title, oldArtist, binary, oldArtists, album, Buffer.alloc(33)]));
    const output = await updateBuffer(source, patch);
    expect([...output.subarray(0, 6)]).toEqual([73, 68, 51, 3, 0, 0]);
    expect(Buffer.from(output.subarray(audioOffset(output)))).toEqual(payload);
    const frames = frames23(output);
    expect(frames.map(frame => frame.id)).toEqual(['TIT2', 'TPE1', 'PRIV', 'TXXX', 'TALB', 'TXXX']);
    expect(frames[0].bytes).toEqual(title);
    expect(frames[2].bytes).toEqual(binary);
    expect(frames[4].bytes).toEqual(album);
    // UTF-16 with a byte-order mark (Robin, 2026-12-21: as upstream writes ID3v2.3); several
    // values are one value joined with "/".
    expect(frames[1].bytes).toEqual(frame23('TPE1', Buffer.concat([Buffer.from([1]), utf16(patch.artist)])));
    expect(frames[3].bytes).toEqual(
      frame23('TXXX', Buffer.concat([Buffer.from([1]), utf16('ARTISTS'), Buffer.alloc(2), utf16('Björk/坂本龍一')]))
    );
    expect(frames[5].bytes[10]).toBe(1);
    const metadata = await parseBuffer(output);
    expect(metadata.format.tagTypes).toEqual(['ID3v2.3']);
    expect(metadata.common.artist).toBe(patch.artist);
    expect(metadata.common.artists).toEqual(patch.artists);
    expect(metadata.common.mbArtistId).toEqual(ids);
    expect(metadata.common.album).toBe('Original album');
  });

  it('is idempotent', async () => {
    const once = await updateBuffer(tag23(Buffer.concat([title, oldArtist, binary])), patch);
    expect(Buffer.from(await updateBuffer(once, patch))).toEqual(Buffer.from(once));
  });

  it('never writes UTF-8 text', async () => {
    const output = await updateBuffer(tag23(oldArtist), {
      title: '音楽',
      comments: [{ descriptor: '説明', text: 'コメント' }, { text: 'plain' }],
      lyrics: '歌詞',
      picture: [{ format: 'image/png', type: 'Cover (front)', description: '表紙', data: Buffer.from('image') }],
      native: { 'WXXX:サイト': 'https://example.org/' }
    });
    for (const frame of frames23(output)) {
      if (!['TPE1', 'TIT2', 'COMM', 'USLT', 'APIC', 'WXXX'].includes(frame.id)) {
        throw new Error(`Unexpected frame ${frame.id}`);
      }
      expect(frame.bytes[10], frame.id).toBeLessThan(2);
    }
    const metadata = await parseBuffer(output);
    expect(metadata.format.tagTypes).toEqual(['ID3v2.3']);
    expect(metadata.common.title).toBe('音楽');
    // no language given: upstream writes XXX, read back as none
    expect(metadata.common.comments).toEqual([
      { descriptor: '説明', text: 'コメント' },
      { descriptor: '', text: 'plain' }
    ]);
    expect(metadata.common.lyrics?.[0]?.text).toBe('歌詞');
    expect(metadata.common.picture?.[0]).toMatchObject({ format: 'image/png', description: '表紙' });
    expect(Buffer.from(metadata.common.picture![0].data)).toEqual(Buffer.from('image'));
  });

  it('undoes tag-level unsynchronisation and writes the tag back without it', async () => {
    const body = Buffer.concat([title, binary, oldArtist]);
    const unsynchronised = unsynchronise(body);
    expect(unsynchronised.length).toBeGreaterThan(body.length);
    const output = await updateBuffer(tag23(unsynchronised, 0x80), { artist: 'New artist' });
    expect([...output.subarray(0, 6)]).toEqual([73, 68, 51, 3, 0, 0]);
    expect(frames23(output).map(frame => frame.bytes)).toEqual([
      title,
      binary,
      frame23('TPE1', Buffer.concat([Buffer.from([1]), utf16('New artist')]))
    ]);
    expect(Buffer.from(output.subarray(audioOffset(output)))).toEqual(payload);
  });

  it('writes the ID3v2.3 form of a field ID3v2.4 has its own frame for, and keeps one already there', async () => {
    const dated = frame23('TDRC', Buffer.from('\x002001', 'latin1'));
    const source = tag23(Buffer.concat([oldArtist, dated]));
    const idsOf = async (patch: Parameters<typeof updateBufferAny>[1]) =>
      frames23(await updateBuffer(source, patch)).map(frame => frame.id);
    expect(await idsOf({ releaseDate: '2020-01-02' })).toEqual(['TPE1', 'TDRC', 'TXXX']);
    expect(await idsOf({ producers: ['P'] })).toEqual(['TPE1', 'TDRC', 'IPLS']);
    await expect(updateBuffer(source, { native: { TMOO: 'calm' } })).rejects.toThrow('TMOO requires ID3v2.4');
    // One that is already there is kept when untouched, and can be removed.
    const kept = frames23(await updateBuffer(source, { artist: 'A' }));
    expect(kept.map(frame => frame.id)).toEqual(['TPE1', 'TDRC']);
    expect(kept[1].bytes).toEqual(dated);
    expect(await idsOf({ native: { TDRC: null } })).toEqual(['TPE1']);
  });

  it('writes a date as the ID3v2.3 frames TYER, TDAT and TIME, and an original date as TORY', async () => {
    const source = tag23(Buffer.concat([title, frame23('TYER', Buffer.from('\x001999', 'latin1'))]));
    /** The ID3v2.3 text frames as read, by frame id (TXXX left out). */
    const read = async (buffer: Uint8Array) =>
      Object.fromEntries(
        ((await parseBuffer(buffer)).native['ID3v2.3'] ?? [])
          .filter(tag => !tag.id.startsWith('TXXX'))
          .map(tag => [tag.id, tag.value])
      );

    const full = await updateBuffer(source, { date: '2014-03-09T21:05', originalDate: '1987-06-01' });
    expect(full[3]).toBe(3);
    expect(await read(full)).toMatchObject({ TYER: '2014', TDAT: '0903', TIME: '2105', TORY: '1987' });
    expect((await parseBuffer(full)).common.date).toBe('2014-03-09T21:05');

    // A year and month (ID3v2.3 has no frame for a month alone): the day and time go.
    const year = await read(await updateBuffer(full, { date: '2015-07' }));
    expect(year.TYER).toBe('2015');
    expect(year.TDAT).toBeUndefined();
    expect(year.TIME).toBeUndefined();

    const none = await read(await updateBuffer(full, { date: null }));
    expect([none.TYER, none.TDAT, none.TIME]).toEqual([undefined, undefined, undefined]);
    expect(none.TORY).toBe('1987');
  });

  it('reads frame flags with their ID3v2.3 meaning', async () => {
    // 0x8000 (tag alter preservation, a reserved bit in ID3v2.4): the frame goes when the tag is
    // altered; the artists are then written to TPE1, as Picard writes them (Robin, 2026-12-21).
    const flagged = frame23('TXXX', Buffer.from('\0ARTISTS\0Old', 'latin1'), 0x8000);
    const replaced = await updateBuffer(tag23(flagged), { artists: ['A', 'B'] });
    expect(frames23(replaced).map(frame => frame.id)).toEqual(['TPE1']);
    expect((await parseBuffer(replaced, undefined, { id3v23Separator: '/' })).common.artists).toEqual(['A', 'B']);
    // 0x0080 is compression in ID3v2.3: the frame cannot be identified, but is preserved when untouched.
    const compressed = frame23('TXXX', Buffer.from([0, 0, 0, 9, 1, 2, 3]), 0x0080);
    await expect(updateBuffer(tag23(compressed), { artists: ['A'] })).rejects.toThrow('flagged TXXX');
    expect(frames23(await updateBuffer(tag23(compressed), { title: 'T' }))[0].bytes).toEqual(compressed);
    // 0x0002 is unsynchronisation in ID3v2.4, and reserved in ID3v2.3.
    const reserved = frame23('TPE1', Buffer.from('\0A', 'latin1'), 0x0002);
    await expect(updateBuffer(tag23(reserved), { title: 'T' })).rejects.toThrow('Reserved ID3 frame flags');
  });

  it('updates a file in place', async () => {
    const source = tag23(Buffer.concat([title, oldArtist]));
    await withCopy(async target => {
      await writeFile(target, source);
      const result = await updateFile(target, patch);
      expect(result.format).toBe('mp3');
      const once = await readFile(target);
      expect(once[3]).toBe(3);
      expect((await parseFile(target)).common.artists).toEqual(patch.artists);
      await updateFile(target, patch);
      expect(await readFile(target)).toEqual(once);
    });
  });
});

describe('TXXX:ARTISTS', () => {
  // The fork's own test: upstream removed TXXX:ARTISTS and added it back at the end, so a second
  // write of the same tags moved it: theca's dry run then took tags already written for a change.
  it('writing the same artists again changes nothing, in ID3v2.4 and ID3v2.3', async () => {
    const patch = {
      title: 'T',
      artist: 'Björk feat. X',
      artists: ['Björk', 'X'],
      mbArtistId: ['87c5dedd-371d-4a53-9f7f-80522fb7f3cb', '11111111-2222-4333-8444-555555555555']
    };
    for (const [first, again] of [
      [{}, {}],
      [
        { id3Version: 3, id3v23Separator: '/', replaceId3: true },
        { id3Version: 3, id3v23Separator: '/' }
      ]
    ] as const) {
      const once = await updateBuffer(payload, patch, first);
      expect(Buffer.from(await updateBuffer(once, patch, again))).toEqual(Buffer.from(once));
    }
  });

  it('still reads both spellings', async () => {
    for (const key of ['TXXX:Artists', 'TXXX:ARTISTS']) {
      const source = tag(Buffer.concat(makeFrames(key, ['A', 'B']).map(frame => encodeFrame(frame))));
      expect((await parseBuffer(source)).common.artists).toEqual(['A', 'B']);
    }
  });
});

describe('tags the writer used to refuse', () => {
  // As theca writes (Robin, 2026-12-21): an ID3v2.2 or ID3v2.3 tag edited as ID3v2.3, several
  // values joined with "/"; an ID3v2.4 tag as ID3v2.4.
  const asTheca = (source: Uint8Array) =>
    source[0] === 73 && source[1] === 68 && source[2] === 51 && source[3] < 4
      ? { id3Version: 3 as const, id3v23Separator: '/' }
      : {};
  const updateBuffer = (source: Uint8Array, patch: Parameters<typeof updateBufferAny>[1], options = {}) =>
    updateBufferAny(source, patch, { ...asTheca(source), ...options });
  const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
  const falseSyncs = (data: Uint8Array) =>
    Buffer.from(
      [...data].flatMap((byte, index) =>
        byte === 0xff && (index === data.length - 1 || data[index + 1] === 0 || data[index + 1] >= 0xe0)
          ? [byte, 0]
          : [byte]
      )
    );
  function frame(version: 3 | 4, id: string, body: Uint8Array, flags = 0): Buffer {
    const header = Buffer.alloc(10);
    header.write(id, 0, 'latin1');
    if (version === 4) {
      UINT32SYNCSAFE.put(header, 4, body.length);
    } else {
      header.writeUInt32BE(body.length, 4);
    }
    header.writeUInt16BE(flags, 8);
    return Buffer.concat([header, body]);
  }
  function tagOf(version: 2 | 3 | 4, body: Uint8Array, flags = 0): Buffer {
    const header = Buffer.from([73, 68, 51, version, 0, flags, 0, 0, 0, 0]);
    UINT32SYNCSAFE.put(header, 6, body.length);
    return Buffer.concat([header, body, payload]);
  }
  const ids = (data: Uint8Array) => {
    const buffer = Buffer.from(data);
    const version = buffer[3];
    const end = 10 + syncSafe(buffer, 6);
    const found: string[] = [];
    for (let offset = 10; offset + 10 <= end && buffer[offset] !== 0; ) {
      found.push(buffer.toString('latin1', offset, offset + 4));
      offset += 10 + (version === 4 ? syncSafe(buffer, offset + 4) : buffer.readUInt32BE(offset + 4));
    }
    return found;
  };

  it('drops an empty frame (size 0, which ID3 forbids) and keeps the others', async () => {
    // Task 53: Skepta's WOAF, WOAR and WOAS, Devlin's MCDI, Battles' WCOM, each of size 0.
    for (const version of [3, 4] as const) {
      const body = Buffer.concat([
        frame(version, 'TPE1', Buffer.from('\x00Skepta', 'latin1')),
        frame(version, 'WOAF', Buffer.alloc(0)),
        frame(version, 'MCDI', Buffer.alloc(0)),
        frame(version, 'TRCK', Buffer.from('\x001', 'latin1'))
      ]);
      const output = await updateBuffer(tagOf(version, body), { title: 'Oh My Diddy' });
      expect(ids(output).sort()).toEqual(['TIT2', 'TPE1', 'TRCK']);
      const { common } = await parseBuffer(output);
      expect([common.title, common.artist, common.trackNumber]).toEqual(['Oh My Diddy', 'Skepta', 1]);
    }
  });

  it('drops an empty ID3v2.2 frame too', async () => {
    const v22 = (id: string, body: Uint8Array) =>
      Buffer.concat([Buffer.from(id, 'latin1'), Buffer.from([0, 0, body.length]), body]);
    const body = Buffer.concat([v22('TT2', Buffer.from('\x00Atlas', 'latin1')), v22('WCM', Buffer.alloc(0))]);
    const output = await updateBuffer(tagOf(2, body), { artist: 'Battles' });
    expect(ids(output).sort()).toEqual(['TIT2', 'TPE1']);
  });

  it('keeps a track total read from a frame whose text ends with its NUL terminator', async () => {
    // Many writers end a text frame with a terminator: « 5/12\0 ». Updating the number alone
    // took « 12\0 » as the total and then refused its own text.
    for (const version of [3, 4] as const) {
      const body = Buffer.concat([
        frame(version, 'TRCK', Buffer.from('\x005/12\0', 'latin1')),
        frame(version, 'TPOS', Buffer.from('\x001/2\0', 'latin1'))
      ]);
      const output = await updateBuffer(tagOf(version, body), { track: { no: 3 }, disk: { no: 2 } });
      const { common } = await parseBuffer(output);
      expect([common.trackNumber, common.trackTotal]).toEqual([3, 12]);
      expect([common.discNumber, common.discTotal]).toEqual([2, 2]);
    }
  });

  it('undoes ID3v2.4 tag-level unsynchronisation and writes the tag back without it', async () => {
    const binary = Buffer.concat([Buffer.from('owner\0'), Buffer.from([0xff, 0xe0, 0xff, 0, 0xff])]);
    const title = Buffer.concat([Buffer.from([3]), Buffer.from('Overture', 'utf8')]);
    // The tag flag unsynchronises every frame's data; a frame may say so itself too, once only.
    const lengthIndicated = Buffer.concat([Buffer.alloc(4), binary]);
    UINT32SYNCSAFE.put(lengthIndicated, 0, binary.length);
    const body = Buffer.concat([
      frame(4, 'TIT2', falseSyncs(title)),
      frame(4, 'PRIV', falseSyncs(binary)),
      frame(4, 'GEOB', falseSyncs(lengthIndicated), 0x0003)
    ]);
    const output = await updateBuffer(tagOf(4, body, 0x80), { artist: 'Electric Light Orchestra' });
    expect([...output.subarray(0, 6)]).toEqual([73, 68, 51, 4, 0, 0]);
    expect(Buffer.from(output.subarray(audioOffset(output)))).toEqual(payload);
    const metadata = await parseBuffer(output);
    expect(metadata.common.title).toBe('Overture');
    expect(metadata.common.artist).toBe('Electric Light Orchestra');
    const priv = metadata.native['ID3v2.4']?.find(tag => tag.id === 'PRIV')?.value as { data: Uint8Array };
    expect(Buffer.from(priv.data)).toEqual(Buffer.from([0xff, 0xe0, 0xff, 0, 0xff]));
    expect(ids(output)).toEqual(['TIT2', 'PRIV', 'GEOB', 'TPE1']);
    // the tag is written again the same way: nothing left to undo
    expect(Buffer.from(await updateBuffer(output, { artist: 'Electric Light Orchestra' }))).toEqual(
      Buffer.from(output)
    );
  });

  it('turns a CAT# frame into TXXX:CATALOGNUMBER', async () => {
    const body = Buffer.concat([
      frame(3, 'TIT2', Buffer.from('\0Are "Friends" Electric?', 'latin1')),
      frame(3, 'CAT#', Buffer.concat([Buffer.from([1]), utf16('BBL 40 CD')]))
    ]);
    const output = await updateBuffer(tagOf(3, body), { artist: 'Tubeway Army' });
    expect(ids(output)).toEqual(['TIT2', 'TXXX', 'TPE1']);
    const { common } = await parseBuffer(output);
    expect(common.catalogNumber).toEqual(['BBL 40 CD']);
    expect(common.artist).toBe('Tubeway Army');
  });

  it('refuses a CAT# frame beside a TXXX:CATALOGNUMBER, and other invalid frame ids, naming them', async () => {
    const both = Buffer.concat([
      frame(3, 'CAT#', Buffer.from('\0BBL 40 CD', 'latin1')),
      frame(3, 'TXXX', Buffer.from('\0CATALOGNUMBER\0BBL 40', 'latin1'))
    ]);
    await expect(updateBuffer(tagOf(3, both), { title: 'x' })).rejects.toThrow(/CAT#/);
    const other = frame(3, 'AB$D', Buffer.from('\0x', 'latin1'));
    await expect(updateBuffer(tagOf(3, other), { title: 'x' })).rejects.toThrow('Invalid ID3 frame ID "AB$D"');
  });

  describe('ID3v2.2', () => {
    function frame22(id: string, body: Uint8Array): Buffer {
      const header = Buffer.alloc(6);
      header.write(id, 0, 'latin1');
      header.writeUIntBE(body.length, 3, 3);
      return Buffer.concat([header, body]);
    }
    const image = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const body = Buffer.concat([
      frame22('TT2', Buffer.from('\0Itch\0', 'latin1')),
      frame22('TP1', Buffer.from('\0Brothomstates', 'latin1')),
      frame22('TAL', Buffer.concat([Buffer.from([1]), utf16('Kobn-Tich-Ey EP')])),
      frame22('TRK', Buffer.from('\x001/7', 'latin1')),
      frame22('TYE', Buffer.from('\x001998', 'latin1')),
      frame22('TCO', Buffer.from('\0(26)', 'latin1')),
      frame22('COM', Buffer.from('\0engShort\0Ripped', 'latin1')),
      frame22('CM1', Buffer.from('\0www.brothomStates.scene.org', 'latin1')),
      frame22('PIC', Buffer.concat([Buffer.from('\0JPG\x03Cover\0', 'latin1'), image]))
    ]);

    it('upgrades the tag to ID3v2.3, each frame under its ID3v2.3 name', async () => {
      const source = tagOf(2, body);
      const before = (await parseBuffer(source)).common;
      const output = await updateBuffer(source, { mbRecordingId: '00000000-0000-4000-8000-000000000000' });
      expect(output[3]).toBe(3);
      expect(ids(output)).toEqual(['TIT2', 'TPE1', 'TALB', 'TRCK', 'TYER', 'TCON', 'COMM', 'TXXX', 'APIC', 'UFID']);
      expect(Buffer.from(output.subarray(audioOffset(output)))).toEqual(payload);
      const metadata = await parseBuffer(output);
      expect(metadata.format.tagTypes).toEqual(['ID3v2.3']);
      const after = metadata.common;
      for (const key of [
        'title',
        'artist',
        'album',
        'trackNumber',
        'trackTotal',
        'year',
        'genre',
        'comments'
      ] as const) {
        expect(after[key], key).toEqual(before[key]);
      }
      expect(after.picture?.[0]).toMatchObject({ format: 'image/jpeg', type: 'Cover (front)', description: 'Cover' });
      expect(Buffer.from(after.picture![0].data)).toEqual(image);
      expect(metadata.native['ID3v2.3']?.find(tag => tag.id === 'TXXX:CM1')?.value).toBe('www.brothomStates.scene.org');
    });

    it('undoes its tag-level unsynchronisation', async () => {
      const output = await updateBuffer(tagOf(2, falseSyncs(body), 0x80), { title: 'Itch' });
      expect(output[5]).toBe(0);
      const picture = (await parseBuffer(output)).common.picture?.[0];
      expect(Buffer.from(picture!.data)).toEqual(image);
    });

    it('refuses a compressed tag, and a frame it cannot name in ID3v2.3', async () => {
      await expect(updateBuffer(tagOf(2, body, 0x40), { title: 'x' })).rejects.toThrow('compressed');
      const unknown = Buffer.concat([body, frame22('CRM', Buffer.from('owner\0x', 'latin1'))]);
      await expect(updateBuffer(tagOf(2, unknown), { title: 'x' })).rejects.toThrow('ID3v2.2 frame CRM');
    });
  });
});

const updateBufferAny = updateBuffer;
const updateFileAny = updateFile;

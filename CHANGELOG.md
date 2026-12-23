# @waglo-private/music-metadata

## 13.9.0 — 2026-12-23

### Minor changes

- Upstream 13.6.5 merged: the MP4 edit list applied to `trackInfo[].duration` (not `format.duration`), the tags of a track kept in `trackInfo[].tags`, `trackInfo[].language` for ASF, the Opus duration when the input sample rate is unspecified, faster Matroska, Theora and fragmented MP4, EBML and QuickTime fixes; the debug logging and `obug` removed (`DEBUG=music-metadata:*` prints nothing). Writing the grouping removes `GRP1`, the peak level the `PeakValue` frame, the album artist MP4's `Band`; with `keepReadAliases` all three are kept, as the fork's other read aliases.

## 13.8.0 — 2026-12-21

### Minor changes

- [da4b0b68](https://github.com/waglo-private/music-metadata/commit/da4b0b68631c105c4532cb5af0c21091360fc0c6) A `keepReadAliases` write option: the other native fields which read into a written common field (`TXXX:STYLE` or Vorbis `STYLE` next to the genres, the Discogs date, label, catalog number and country, MP4's `NOTES` and `ALBUMARTISTSORT`) are kept, as the fork did before 13.7.0. Upstream's default, removing them, is unchanged. — Thanks Robin Millette!

## 13.7.0 — 2026-12-21

### Minor changes

- [11dd306c](https://github.com/waglo-private/music-metadata/commit/11dd306cc74c83958e5fd14b39c311b1969e492f) Upstream 13.6.3 merged: its ID3v2.3 writing, chapters, ratings, URLs, custom tags, Ogg FLAC and Speex, fragmented MP4 and many fixes. Behaviour that changes for callers of the fork: an existing ID3v2.3 tag is edited as ID3v2.3 only with `id3Version: 3` (without it, refused); ID3v2.3 text is written in UTF-16; several artists go to `TPE1` (`TPE2`) as Picard writes them, `TXXX:ARTISTS` only when the artist is not the first, and in ID3v2.3 they need `id3v23Separator`; zero bytes after a tag are kept where they are; padding defaults to 0. Kept from the fork: AIFF writing, an ID3v2.2 tag upgraded to ID3v2.3 with `id3Version: 3`, tag-level unsynchronisation undone, empty frames dropped, `CAT#` as `TXXX:CATALOGNUMBER`, `acceptMissingEos`, the ASF index. Writing the same artists twice now gives the same bytes. — Thanks Robin Millette!

## 13.2.1 — 2026-12-18

### Patch changes

- [87b82040](https://github.com/waglo-private/music-metadata/commit/87b82040ce381bb613fb85ae38907396f781537c) Writing tags drops an ID3v2 frame of size 0 (which ID3 forbids, and which carries nothing) instead of refusing the file with « Empty ID3 frame ». — Thanks Robin Millette!
- [8852df64](https://github.com/waglo-private/music-metadata/commit/8852df649c4818da9878fc7f9f9a49933e78c640) An AIFF whose FORM size is too small, its last chunk ending exactly at the end of the file (a writer grew that chunk without the FORM size), is read with a warning and written with the right FORM size, instead of being refused. — Thanks Robin Millette!

## 13.2.0 — 2026-12-18

### Minor changes

- [6aab2ffb](https://github.com/waglo-private/music-metadata/commit/6aab2ffb8f9867c04082bd182b8c45ffb23da931) Writing tags accepts files it used to refuse, found among a music collection's 842 refusals:
  
  - ID3v2.4 tags with the tag-level unsynchronisation flag ("ID3 tag flags, extended headers and footers are not supported"): each frame's data is resynchronised, and the tag is written back without the flag.
  - ID3v2.2 tags ("Only ID3v2.3 and ID3v2.4 tags are writable"): written back as ID3v2.3, each frame under its ID3v2.3 name, PIC as APIC, the non-standard CM1 as TXXX:CM1. A frame with no ID3v2.3 counterpart, or a compressed tag, is still refused, naming it.
  - A `CAT#` frame, a catalog number some taggers write ("Invalid ID3 frame ID"): it becomes a TXXX:CATALOGNUMBER in its place; refused beside another catalog number. Other invalid frame ids are refused as before, the message now naming them.
  - Ogg Vorbis/Opus streams whose last page lacks the end-of-stream flag, with the new `acceptMissingEos` option only: by default such a file is refused, since it may also be one cut at a page boundary.
  
  Fixed: updating a track, disc or movement number alone kept the old total with the text's terminator (« 12\0 ») and then refused it ("ID3 text must be a string without NUL characters"). — Thanks Robin Millette!

## 13.1.4 — 2026-11-30

### Patch changes

- [8bb1d1c1](https://github.com/waglo-private/music-metadata/commit/8bb1d1c11f770032bb195e66fa0cd148a980ea4c) Writing tags to an MP3 or AAC file no longer fails with "ID3 tag is not followed by MPEG audio or ADTS AAC" when zero bytes lie between the ID3v2 tag and the first audio frame: they are taken as padding and become part of the tag's own. A tag followed by anything else, or by zeros alone, is refused as before. — Thanks Robin Millette!

## 13.1.3 — 2026-11-28

### Patch changes

- [4fb8778f](https://github.com/waglo-private/music-metadata/commit/4fb8778f94f11eae47cdf00f81da480e4de475e4) Maintenance release: the test helper no longer needs the `make-asynchronous` dev dependency, and CI installs and passes on Node.js 22, 24 and 26. No change to the library code. — Thanks Robin Millette!

## 13.1.2 — 2026-11-28

### Patch changes

- [6c468a9a](https://github.com/waglo-private/music-metadata/commit/6c468a9adf31afdc1f07e2454443d3cb0843850e) The `token-types` dependency now requires `^6.2.0`, the version the library is tested with. No change to the library code. — Thanks Robin Millette!

## 13.1.1 — 2026-11-28

### Patch changes

- [c372d2ec](https://github.com/waglo-private/music-metadata/commit/c372d2ecf7e2caddb904268561e82b51ce1b39b5) The README shipped in the package now matches the fork: its examples import `@waglo-private/music-metadata` and the installation section explains the private registry. The `package.json` scripts run on nub instead of Yarn. No change to the library code. — Thanks Robin Millette!

## 13.1.0 — 2026-11-28

### Minor changes

- [494a0aeb](https://github.com/waglo-private/music-metadata/commit/494a0aeb2789779a4476fcbc3c029c6ffd987618) First release of the fork, as `@waglo-private/music-metadata`. Tag writing now follows Picard in more places: the common `artists` field is written to ID3 as `TXXX:ARTISTS`; an ID3v2.3 tag is updated in place as ID3v2.3 (Latin-1 or UTF-16 text, several values joined with `/`, a date written as `TYER`, `TDAT` and `TIME`, an original date as `TORY`) instead of being refused; AIFF and AIFF-C files can be written; and a WMA file whose Data Object is followed by an Index Object is written, the index kept byte for byte. — Thanks Robin Millette!


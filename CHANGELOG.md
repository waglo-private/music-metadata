# @waglo-private/music-metadata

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


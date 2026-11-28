---
npm/@waglo-private/music-metadata: minor
---

First release of the fork, as `@waglo-private/music-metadata`. Tag writing now follows Picard in more places: the common `artists` field is written to ID3 as `TXXX:ARTISTS`; an ID3v2.3 tag is updated in place as ID3v2.3 (Latin-1 or UTF-16 text, several values joined with `/`, a date written as `TYER`, `TDAT` and `TIME`, an original date as `TORY`) instead of being refused; AIFF and AIFF-C files can be written; and a WMA file whose Data Object is followed by an Index Object is written, the index kept byte for byte.

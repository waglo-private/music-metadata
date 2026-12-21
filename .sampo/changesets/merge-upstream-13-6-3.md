---
npm/@waglo-private/music-metadata: minor
---

Upstream 13.6.3 merged: its ID3v2.3 writing, chapters, ratings, URLs, custom tags, Ogg FLAC and Speex, fragmented MP4 and many fixes. Behaviour that changes for callers of the fork: an existing ID3v2.3 tag is edited as ID3v2.3 only with `id3Version: 3` (without it, refused); ID3v2.3 text is written in UTF-16; several artists go to `TPE1` (`TPE2`) as Picard writes them, `TXXX:ARTISTS` only when the artist is not the first, and in ID3v2.3 they need `id3v23Separator`; zero bytes after a tag are kept where they are; padding defaults to 0. Kept from the fork: AIFF writing, an ID3v2.2 tag upgraded to ID3v2.3 with `id3Version: 3`, tag-level unsynchronisation undone, empty frames dropped, `CAT#` as `TXXX:CATALOGNUMBER`, `acceptMissingEos`, the ASF index. Writing the same artists twice now gives the same bytes.

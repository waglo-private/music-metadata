---
npm/@waglo-private/music-metadata: patch
---

Writing tags to an MP3 or AAC file no longer fails with "ID3 tag is not followed by MPEG audio or ADTS AAC" when zero bytes lie between the ID3v2 tag and the first audio frame: they are taken as padding and become part of the tag's own. A tag followed by anything else, or by zeros alone, is refused as before.

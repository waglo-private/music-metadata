---
npm/@waglo-private/music-metadata: minor
---

Writing tags accepts files it used to refuse, found among a music collection's 842 refusals:

- ID3v2.4 tags with the tag-level unsynchronisation flag ("ID3 tag flags, extended headers and footers are not supported"): each frame's data is resynchronised, and the tag is written back without the flag.
- ID3v2.2 tags ("Only ID3v2.3 and ID3v2.4 tags are writable"): written back as ID3v2.3, each frame under its ID3v2.3 name, PIC as APIC, the non-standard CM1 as TXXX:CM1. A frame with no ID3v2.3 counterpart, or a compressed tag, is still refused, naming it.
- A `CAT#` frame, a catalog number some taggers write ("Invalid ID3 frame ID"): it becomes a TXXX:CATALOGNUMBER in its place; refused beside another catalog number. Other invalid frame ids are refused as before, the message now naming them.
- Ogg Vorbis/Opus streams whose last page lacks the end-of-stream flag, with the new `acceptMissingEos` option only: by default such a file is refused, since it may also be one cut at a page boundary.

Fixed: updating a track, disc or movement number alone kept the old total with the text's terminator (« 12\0 ») and then refused it ("ID3 text must be a string without NUL characters").

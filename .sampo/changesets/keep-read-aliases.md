---
npm/@waglo-private/music-metadata: minor
---

A `keepReadAliases` write option: the other native fields which read into a written common field (`TXXX:STYLE` or Vorbis `STYLE` next to the genres, the Discogs date, label, catalog number and country, MP4's `NOTES` and `ALBUMARTISTSORT`) are kept, as the fork did before 13.7.0. Upstream's default, removing them, is unchanged.

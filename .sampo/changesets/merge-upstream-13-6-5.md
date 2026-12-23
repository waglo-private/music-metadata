---
npm/@waglo-private/music-metadata: minor
---

Upstream 13.6.5 merged: the MP4 edit list applied to `trackInfo[].duration` (not `format.duration`), the tags of a track kept in `trackInfo[].tags`, `trackInfo[].language` for ASF, the Opus duration when the input sample rate is unspecified, faster Matroska, Theora and fragmented MP4, EBML and QuickTime fixes; the debug logging and `obug` removed (`DEBUG=music-metadata:*` prints nothing). Writing the grouping removes `GRP1`, the peak level the `PeakValue` frame, the album artist MP4's `Band`; with `keepReadAliases` all three are kept, as the fork's other read aliases.

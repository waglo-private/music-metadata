---
npm/@waglo-private/music-metadata: patch
---

Writing tags drops an ID3v2 frame of size 0 (which ID3 forbids, and which carries nothing) instead of refusing the file with « Empty ID3 frame ».

---
npm/@waglo-private/music-metadata: patch
---

An AIFF whose FORM size is too small, its last chunk ending exactly at the end of the file (a writer grew that chunk without the FORM size), is read with a warning and written with the right FORM size, instead of being refused.

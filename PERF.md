## Performance pass, 2026-12-31, branch perf-pass-2026-12-31

Conditions: byte count of local images each page asks for (no browser available). Command: `staticimg.py measure .`. Measured, not estimated.

| Page | Images before | After |
|---|---|---|
| Home | 3.8 MB | 0.9 MB |
| CS Art | 15.6 MB | 3.1 MB |
| Gouache | 56.9 MB | 4.0 MB |
| Watercolour | 17.9 MB | 3.2 MB |
| Acrylic | 14.1 MB | 1.6 MB |
| Mixed media | 13.0 MB | 2.9 MB |
| Mediterranean | 12.4 MB | 2.0 MB |
| Graffiti | 11.9 MB | 2.0 MB |
| Neuro | 11.4 MB | 1.5 MB |
| Doodle | 8.5 MB | 1.0 MB |
| Oil | 7.2 MB | 1.6 MB |
| Impasto | 6.4 MB | 1.1 MB |
| Playdate | 2.9 MB | 1.1 MB |
| About | 0.9 MB | 0.5 MB |

Kept
- Every artwork photo over 250 KB has a resized copy (`*-opt.jpg`, longest side 2000 px, JPEG quality 85 to keep brush detail, EXIF rotation applied) and the pages point at it. 44 images: 182 MB to 24.9 MB. PNGs without transparency are served as JPEG. Originals stay in the repo, untouched.

Not changed: layout, CSS, JS, the auction/admin pages, the video.

Next (estimates): `loading="lazy"` on gallery images below the first two, and WebP copies, would cut first-load bytes on gallery pages by roughly half again.

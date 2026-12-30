# Documentation media

Public README images, animations, videos, community graphics and their existing source exports. Media pointers are managed by Git LFS where configured in [.gitattributes](../.gitattributes).

Preserve this existing asset collection during general cleanup, including source formats and variants. A dedicated media change should check README links, source/derived relationships and LFS object identity before replacing or deleting files. Review new media content and metadata for private information and preserve attribution and licenses. Temporary UI review screenshots belong in ignored local output directories.

The README headers use [banner-compact.svg](banner-compact.svg) and [banner-compact-dark.svg](banner-compact-dark.svg). The [brand asset generator](../scripts/rebuild-brand-assets.mjs) combines the same blue ring and Chinese lettering as the desktop application. It also exports 1600 × 400 PNGs for clients without SVG support. [banner.png](banner.png) mirrors the light export.

# Bundled fonts

The app ships its own typefaces so every studio machine looks the same,
including ones with no internet access. Do not replace these with links to a
font service.

| Family | Used for | Source (pinned commit) | Licence |
|---|---|---|---|
| Barlow Condensed 500/600/700 | Labels, navigation, buttons | github.com/jpt/barlow @ b4726ddf (tag v1.408), `fonts/woff2/` | SIL OFL 1.1, `LICENSE-Barlow.txt` |
| IBM Plex Sans 400/500/600 | Names and reading text | github.com/IBM/plex @ 2e90fe36 (tag @ibm/plex-sans@2.0.0), `packages/plex-sans/fonts/complete/woff2/` | SIL OFL 1.1, `LICENSE-IBM-Plex.txt` |
| IBM Plex Mono 400/500/600 | Times, counts, filenames | same commit, `packages/plex-mono/fonts/complete/woff2/` | SIL OFL 1.1, `LICENSE-IBM-Plex.txt` |

`SHA256SUMS` records the checksum of each file as downloaded. To verify:
`sha256sum -c SHA256SUMS` in this folder.

# Link preview description in plain words

- WHAT changed: meta, og, twitter and manifest descriptions now say what the player does (slide through neon mazes, flip Switches, collect coins). Title, image and subtitles untouched. New contract test pins length (<=155), no jargon, and that all four copies match.
- WHY it changed: the old text ("mobile-clean ... installable PWA") was developer jargon.
- Rule: one description string, mirrored in index.html (3 tags) and public/manifest.webmanifest, guarded by tests/architecture/share-metadata-contract.test.ts.
- Evidence: share-metadata-contract and pwa-manifest tests pass.
- Status: shipped in PR.

# 2026-12-19 .gitattributes: scope forced-text rules to text extensions

- Pattern: a directory glob with `text eol=lf` (`scripts/**`) forces text mode on every file under it, including binaries (about 30 PNGs rewritten, 2026-12-11).
- Fix: forced-text rules name real text extensions only; binary extensions are marked `binary` last.
- Guard: tests/config/gitattributes-no-forced-text-binary.test.ts fails if a forced-text glob can match a binary extension.

# Borderless coin HUD and one key slot beside the end tile (2026-12-20)

- WHAT: the coin count draws with no fill and no border; the header key counter is replaced by ONE key slot beside the end tile that fills as keys are taken and vanishes when the star opens. Flag default ON in the build; `?lab=hudclassic` and `?lab=off` restore the old bordered pills and the key counter.
- WHY: owner picks R15 = B (borderless coin HUD) and R16 = D (one key slot), 2026-12-20.
- Rule: slot placement is pure geometry in `src/render/keyEndSlot.ts`; it tries above the star, then below, then left/right, and avoids drawn header furniture (`resolveKeySlotAvoidRects`). Generation footprint is unchanged on purpose: the old key pill rect stays in the keep-out; dropping it needs a generation revision bump (follow-up).
- Evidence: `scripts/analysis/key-slot-census.ts --assert` over 720 boards and 9 viewports gives 0 hard flags; hud-arrangement and legacy-hud-keepout tests pass (103). Headless captures only, no real phone.
- Known: `shard-placement-sweep.ts --assert --to=300` fails the same way on clean origin/main 05bfe1ee (44 keys on the main route, 310 keys outside a dead end before L288); pre-existing, not touched here.
- Status: source-proven, flag on by default; real-phone check pending.

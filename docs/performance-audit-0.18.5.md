# Archives of Arcanum performance audit

December 3, 2026. The baseline is commit `6acad54ac5f483874fa9cc76b66239faa1b0a9a8`, the published v0.18.5 tag for Windows and Android. The optimized build uses local working-tree changes. All workloads used synthetic workspaces. [Published release](https://github.com/cosmerearchives-creator/Mind-Map/releases/tag/v0.18.5)

## Interactive performance

| Workload | v0.18.5 | Optimized |
| --- | ---: | ---: |
| Windows WebView2, 500 rich Stickies visible, selection sequence, cumulative JavaScript time | 542 ms | 34 ms |
| Same sequence, 95th-percentile frame interval | 66.6 ms | 33.4 ms |
| Same Board, ordinary pan, 95th-percentile frame interval | 16.7 ms | 16.8 ms |
| Edge, 3,000 Stickies and 2,999 connections, click to first visible Sticky | 95 ms | 76 ms |
| Same Board, complete 12-step drag including automated pointer delivery | 296 ms | 236 ms |
| 250-Board Home reload, desktop viewport | 120 ms | 117 ms |
| 250-Board Home reload, phone viewport with 4× CPU throttling | 357 ms | 316 ms |
| IndexedDB transactions observed through Home readiness on that workspace | 253 | 3 |
| Board summary lookups during one Home search, 61 matching tiles | 1,122 | 250 |

The canvas comparisons used one paired run per workload on the same Windows machine. The Windows WebView2 host used an isolated data directory, the installed rendering engine and a 1400 × 1000 logical viewport. Selecting a Sticky had triggered a full Board summary for every visible Sticky. The updated selection handler gets the active Board once, and the canvas checks its Codex role without walking its cards. At normal zoom, pan, drag, typing and save measured about 17 ms at the 95th percentile. With all 500 rich Stickies visible, selection still missed the 16.7 ms budget for 60 Hz and one overview pan frame took 117 ms.

Home reload times are medians of five warm reloads of a persisted 250-Board workspace with 4,500 Stickies. Timing runs from document navigation until the benchmark observes an interactive Home with all tiles. Native process launch and first-time import are outside that interval. The phone-shaped desktop browser used a 390 × 844 viewport. Physical phone performance depends on its WebView, CPU, graphics, storage and memory.

## Storage, editing and transfers

- Home reads the Board manifest and its Board records in one IndexedDB transaction. The shared transaction also prevents a concurrent save from interleaving a new Board body with an older manifest.
- Home search reuses one summary per Board per render. Automatic tile placement checks manually positioned tiles and visits each candidate grid slot once. Saving checks Board membership with sets, including newly created and deleted Boards.
- A metadata-only sync skips cloning an already durable workspace. Undo skips scanning its history for image references when the image pool is empty.
- Incremental sync follows links in current, previous and conflicting versions with one visit per Board ID. On a synthetic chain of 1,500 Boards, four full envelope preparations took 182–191 ms before and 74–87 ms after. Each run produced the same revision and Board membership.
- The transfer cache measures a document once before adding it to its two in-memory indexes. Size estimation handles common ASCII keys without allocating a UTF-8 byte array for each one. Escaped and Unicode strings retain their original byte counts.
- Android writes the multipart upload header, payload and trailer directly to the fixed-length request stream. This removes the extra assembled request buffer and its full-size copy. Windows parses, uploads and checksums one UTF-8 payload and decodes downloads directly from the existing response buffer. Native memory savings are inferred from the buffers removed. Peak native RSS on a phone was not measured.

## Responsiveness during large syncs

A two-device simulation linked 761 research Boards to one root Board. Each timed run added one blank Sticky to the root, prepared the sync envelope and uploaded the change through simulated Drive transport. A second client reconstructed and verified the result. A 16 ms timer on the main UI thread measured scheduling delays during the two timed phases.

| Workload | v0.18.5 elapsed | Optimized elapsed | Longest timer gap before → after |
| --- | ---: | ---: | ---: |
| Edit with warm transfer cache | 10.37 s | 5.12 s | 2,957 → 812 ms |
| Edit after reopening the transfer cache | 11.43 s | 6.73 s | 2,882 → 909 ms |

These are paired local runs. The timer measures how long the UI thread went without servicing a scheduled callback. The 95th-percentile intervals went from 19 to 72 ms for the warm run and from 34 to 129 ms for the reopened-cache run. The optimized runs finished sooner and had shorter worst pauses, but sustained interactive editing during a large sync remains the main performance issue. Before changing how snapshots are produced, collect a UI-thread trace on a low-memory Android device while editing and verify that concurrent edits, recovery and checkpoint restart still work. Actual Drive network latency was outside this simulation.

## PDF import

An offline synthetic PDF of 1,343,542 bytes produced 250 chapters and 501 Boards. In Edge, text extraction took 338 ms and constructing the Codex took 12 ms. With 4× CPU throttling those phases took 477 ms and 56 ms. Sampled main-renderer JavaScript heap growth was 3.4 MiB and 4.4 MiB respectively. These figures exclude the PDF worker, graphics memory, native buffers and committing the Boards to durable storage. The longest observed main-thread timer gap in the throttled run was 69 ms.

## Verification and coverage

The Windows Release build, Android unsigned Release build and Android instrumentation APK compiled. All 281 shared asset files matched the source byte-for-byte in both release builds. The Windows updater, native clipboard and media, shortcut, backup and simulated Drive authentication and multipart tests passed. The Windows build emitted SDK and WindowsBase reference warnings and completed with zero errors. Android’s backup read-back code verified a 512 MiB file on a 32 MiB desktop JVM heap using 64 KiB buffers. The Android packaging check used an isolated copy of the project with release signing disabled. The build retained version 0.18.5 for comparison.

The shared validation runner passed, including persistence, Undo, conflict handling, concurrent edits and backup integrity. All 64 browser regression suites passed. They exercise Windows and touch interactions, Codex and PDF import, original-image recovery, sync interruption, cache reuse and two-device propagation through simulated transport. The large-workspace regression also exercises more than 512 MiB of logical content with lazy image reads.

Android Debug Bridge reported zero devices. Physical Android startup, gestures, low-memory process recreation, background service survival and signed-in Drive upload/download remain unmeasured. Device verification should use a release-signed candidate and a representative low-memory phone, with a large Board open during sync. Existing Undo snapshots retain workspace content, and a very dense, zoomed-out graph can still exceed a frame budget.

## Reproducing the measurements

From the project root with the repository's Playwright dependency and Microsoft Edge available, run `node tests/workspace-startup-profile.cjs` for the 250-Board workloads, `node tests/canvas-interaction-profile.cjs` for the rich-Sticky profiles and `node tests/large-board-performance.cjs` for the 3,000-Sticky workload. The canvas profiler also supports the repository's isolated WebView2 host through `CANVAS_CDP`. Use the same 1400 × 1000 logical viewport on both revisions. Run `node tests/validate.cjs` and `node tests/browser-regressions.cjs` for regression coverage.

# PullUp! web source layout

The source of truth is `src/`. Root `index.html` is generated and remains the deployable, self-contained artifact for the existing timed web deployment. No bundler, dependency installation or server changes are required.

## Editing

1. Edit the appropriate source file or `src/index.template.html` (HTML markup).
2. Run `node scripts/build-web.mjs`.
3. Run `node scripts/build-web.mjs --check`.
4. Commit both the source changes and the generated root `index.html` together. For runtime changes, update the existing service worker shell version in `sw.js` as before.

Do not edit the generated index directly. If using a GitHub connector instead of a local checkout, read the manifest, concatenate each group in order, and regenerate the index in the same commit.

## Structure

- `core/`: startup, account/API, offline registration, presence/session, boot completion.
- `features/`: existing feature code split by responsibility.
- `styles/`: CSS fragments in their original cascade order; keep the manifest order until the cascade is audited.
- `demo/`: local demo data and viewer/map adapters.
- `vendor/`: existing inline QR implementation with its original license.
- `index.template.html`: document markup and seven build group placeholders.
- `web-build.json`: explicit, ordered source manifest.

This is a lossless extraction, not a framework migration. The classic script scope, declaration hoisting, initialization order, original CSS cascade and AR behavior are retained. The `.fragment.js` files share the existing home IIFE and must be concatenated (not loaded/imported independently). The remaining files also share classic-script globals until explicit interfaces are extracted. No lazy loading or runtime performance improvement is claimed for this stage.

The build validates the syntax of every reconstructed inline script and the check mode verifies that the generated file matches the sources. Browser/device regression tests remain necessary for behavior changes.

## Required map register maintenance

Whenever a change affects map object types, markers, zoom/priority, social effects, roles, publication, event lifecycle, or availability, update `mapGuideRows` and the associated explanatory text in `src/features/settings/settings.js` / `src/index.template.html` in the same commit, then regenerate `index.html`. The admin menu **Объекты карты** is the in-app reference for the owner. Student privilege is not an account role. Do not silently change the guide without implementing the corresponding behavior.

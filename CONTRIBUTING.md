# Contributing

Thanks for considering a contribution to Pinbox.

## Before opening a change

- Keep changes focused and explain the user-visible behavior and privacy impact.
- Do not commit API keys, browser profile data, exported bookmark libraries, or real personal URLs/titles.
- For changes that contact a provider, document exactly what data leaves the device and when.
- For UI controls, check keyboard access, labels, and safe text rendering.

## Checks

This repository has no package manager or build command. Run `node --test tests/*.test.js` and `node --check` on changed JavaScript files. For behavior changes, load the unpacked extension in a Chromium browser and manually test the affected flow with a disposable browser profile and non-sensitive bookmarks.

## Pull requests

Include a concise summary, steps to reproduce/test, browser/version, and screenshots for UI changes. Note any untested behavior or migration impact. Avoid adding dependencies unless the need and maintenance cost are clear.

## Licensing

The project includes the MIT license in `LICENSE`. Confirm that the copyright holder and rights to all contributed code and bundled assets are accurate before distributing. By submitting a contribution, you represent that you have the right to submit it under the project's MIT license; do not submit third-party material without documenting its license.

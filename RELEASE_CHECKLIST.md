# Release checklist

## Must complete before public release

- [ ] Confirm the copyright holder named in `LICENSE` is accurate and authorized to license all project code.
- [ ] Verify redistribution rights for every bundled asset, especially the Inter font files in `fonts/` and all icons. Add required third-party notices/license texts.
- [ ] Add a private, monitored security vulnerability reporting contact in `SECURITY.md`.
- [ ] Load the unpacked extension in each claimed browser and test save/remove, local-only classification, explicit AI opt-in, excluded domains, manual dead-link checks, bulk import/restart behavior, export, and folder sync with a disposable profile.
- [ ] Review permissions and host access against current behavior, and review the selected AI provider's data handling and pricing.
- [ ] Decide whether the project will accept pull requests and what contributor agreement or sign-off (if any) is required.
- [ ] Create a tagged release and document tested browser versions and known issues.

## Checks available in this repository

- `node --test tests/*.test.js` runs the built-in Node test suite without third-party packages.
- `node --check` can syntax-check each JavaScript file.
- Parse `manifest.json` as JSON before packaging.

These checks do not replace testing the extension in a real supported browser. No browser-runtime test was run as part of preparing this repository.

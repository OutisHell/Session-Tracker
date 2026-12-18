# Working on Session Tracker

Edit the files in the repository root. Orca loads `orca-plugin.json` and the worker directly. No compilation or npm install is needed to run the plugin. Only the optional browser tests and screenshot generator use Playwright.

## Preview without an Orca account

Run `node tools/preview.mjs` with Node.js 24 and open the generated `preview.html`. The preview uses the real panel with a simulated host and fictional sessions. Append `?setup=1` to preview the welcome dialog. Rerun the command after changes to the UI or languages.

## Test a change

From a clean checkout with Orca installed, run the host checks first.

```sh
orca plugin validate .
orca plugin check .
orca plugin test .
```

Install the test tools and run the browser suite in the same checkout.

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm test
```

The tests check the tracked file list, exercise first-run setup in an isolated home and render the board at different widths in all eight languages. Set `CHROMIUM_PATH` if you already have a compatible Chromium executable. The tests keep local screenshots under `.orca/shots/`. With Codex CLI available, `npm run test:codex` also checks the command line against a loopback model fixture.

To try the latest code in Orca, use `orca plugin dev load .` and review the permission prompt. Use `orca plugin dev unload .` when finished. A development copy can read and change your real tasks. Keep only one copy active on a host and back up the task directory before switching.

## Publish a version

1. Update the version in `orca-plugin.json` and the release notes in `CHANGELOG.md`. If the listing needs new images, run `npm run art` and inspect the results in `assets/`.
2. Review the staged files, including new test fixtures. Keep real task data, local configuration, tokens and generated previews out of Git. Commit the reviewed changes to `main` and rerun the checks on a clean checkout.
3. Run `orca plugin release-entry .` to inspect the committed version and content hash. Create an annotated tag that matches the manifest, for example `git tag -a v0.1.0 -m "Session Tracker 0.1.0"`. Never move a published tag.
4. Run `npm run archive` to generate the tagged ZIP and SHA-256 checksum in `release/v0.1.0/` for that version. Extract the ZIP and repeat the host checks. The ZIP contains only the tagged files.
5. Push `main` and the matching tag. Attach the ZIP and checksum to the GitHub release. Keep the `orca-plugin` repository topic and check the [Orca listing](https://orca.dev/plugins/OutisHell/Session-Tracker).

See [Orca's publishing guide](https://orca.dev/plugins/add) and [plugin manifest reference](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-manifest.md).

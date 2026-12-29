# fra.ktu.red/2

A portable glitch machine by unreliable mirrors: stack images, videos and the camera, run them
through shaders, move them with modulators, and export a picture, a sequence, a video or a GIF.

It runs in the browser at **[fra.ktu.red](https://fra.ktu.red)**.

This repo is the editor. What it draws comes from the library
[fra.ktu.red-component](https://github.com/unreliable-mirrors/fra.ktu.red-component).

## Working on it

Needs [Bun](https://bun.sh).

```sh
bun install
bun run dev        # http://localhost:1420
bun run test       # the commands, undo and redo; a few seconds
bun run build      # types and the site, into dist/
bun run test:browser   # the built site, in Chrome or Edge without a window; a minute or two
bun run preview    # the built site
```

Every push to `master` is tested, built and published at fra.ktu.red.

### Tests

`tests/commands/` does, undoes and redoes every command in `src/editor/commands/`. A new command needs a
case in `cases.ts`, or the tests fail. Known bugs are marked as expected to fail: when one is fixed, its
test says so, and the mark comes off.

`autosave.test.ts` does the same for the autosave, on a database in memory.

`tests/browser/` opens the site in `dist/` as a visitor does, so build first. It needs Chrome or Edge, and finds
them in the usual places or in `BROWSER_PATH`. `fixtures/` has a saved file for each shader and modulator: it has to
open, export what the preview shows and save the same. For a new shader, `bun tests/browser/make_fixtures.ts` writes
the missing file. The others stand for files that people have, so they are never made again.

With the path of a `firefox.exe` in `TEST_FIREFOX`, the same tests run in that Firefox, with the graphics card and a
pretended camera. The CI only has Chrome, so run them after changing an export, a recording or the camera:

```sh
TEST_FIREFOX=C:/somewhere/firefox/firefox.exe bun run test:browser
```

### What the preview draws

A scene in which nothing changes isn't drawn again (`src/editor/helpers/scene_changes.ts`). A new kind of layer or shader counts as
changing all the time, which is right but costs battery. When its picture follows from its settings alone, or from the scene's time too,
add the shader to the list there that says so.

### Changing the library

`package.json` pins one exact version of the library. After a new one is published, raise it with
`bun add --exact fra.ktu.red-component@<version>`.

`pixi.js` is pinned too, as the editor draws the preview and the exports itself (`src/editor/helpers/trails.ts`). It has
to be the version that the library gets, or the site has two that don't know each other: `bun run test` checks that.

To try a change before publishing it, with both repos side by side:

```sh
cd ../fra.ktu.red-component && bun run build && bun link
cd ../fra.ktu.red && bun link fra.ktu.red-component
```

`bun install --force` goes back to the published one. Never commit a `link:` in `package.json` or `bun.lock`.

## Desktop app

`src-tauri/` is the start of a desktop version with Tauri. It is parked: the web version comes first.

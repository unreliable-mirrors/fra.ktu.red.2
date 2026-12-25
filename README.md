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
bun run preview    # the built site
```

Every push to `master` is tested, built and published at fra.ktu.red.

### Tests

`tests/commands/` does, undoes and redoes every command in `src/editor/commands/`. A new command needs a
case in `cases.ts`, or the tests fail. Known bugs are marked as expected to fail: when one is fixed, its
test says so, and the mark comes off.

### Changing the library

`package.json` pins one exact version of the library. After a new one is published, raise it with
`bun add --exact fra.ktu.red-component@<version>`.

To try a change before publishing it, with both repos side by side:

```sh
cd ../fra.ktu.red-component && bun run build && bun link
cd ../fra.ktu.red && bun link fra.ktu.red-component
```

`bun install --force` goes back to the published one. Never commit a `link:` in `package.json` or `bun.lock`.

## Desktop app

`src-tauri/` is the start of a desktop version with Tauri. It is parked: the web version comes first.

# Presentations

Slide decks for merit badge classes and similar talks, made with [reveal.js](https://revealjs.com/). They are published at <https://fidian.github.io/presentations/>.

Each folder is one deck: an `index.html` with the slides written in Markdown, next to its images and videos.

## Presenting

You need [Bun](https://bun.sh/).

```
bun run start
```

This opens <http://localhost:4000/> and reloads the page when a deck, `js/` or `css/` changes. When [fidian/arcade](https://github.com/fidian/arcade) is cloned next to this repo as `../arcade`, with its libraries installed, it also starts the multiplayer arcade on port 3000.

Settings are environment variables:

| Variable | Meaning |
|---|---|
| `SLIDES_PORT` | Port for the slides (default 4000). |
| `SLIDES_HOST` | Address to listen on. The default, `127.0.0.1`, is this computer only; `0.0.0.0` lets other devices on the network connect. |
| `NO_OPEN` | Set to anything to not open a browser. |
| `ARCADE_DIR` | Where the arcade is, if not `../arcade`. |

`bun run start:slides` starts only the slides.

## Changing decks

- After adding or renaming a deck, run `./build-index > index.html`. It needs [pup](https://github.com/ericchiang/pup).
- `bun run check` finds images, scripts and styles that don't exist or differ in upper/lower case, and duplicate ids.
- `bun run test` tests the programs in `tools/`.

## Updating reveal.js and fudgel

GitHub Pages serves the copies in `js/` and `css/`, so presenting needs no installation. To update them, use npm; `npm install` also refreshes the copies:

```
npm update --save && npm install
```

Then commit `package.json`, `package-lock.json`, `js/` and `css/` together. A Dependabot pull request changes only the first two, so its check fails until you run `npm install` on its branch and commit the refreshed copies.

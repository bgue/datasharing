# Gridlet

A small spreadsheet for web pages, with buttons and scripts in plain words. Simple enough for a child, and made to be put inside other applications.

![A Gridlet sheet on its front page](site/picture.png)

**Early:** there is no released version yet, and names may still change. MIT licence.

```html
<div id="sheet" style="height: 300px"></div>
<script type="module">
  import { createGridlet } from '/gridlet/gridlet.js';

  const grid = await createGridlet(document.getElementById('sheet'), {
    book: [{ item: 'Tea', price: 2, sold: 120 }, { item: 'Cake', price: 3.5, sold: 48 }],
  });
  grid.on('change', ({ cells }) => console.log(cells));
</script>
```

## What it does

| | |
|---|---|
| **Familiar** | Formulas such as `=SUM(B2:B9)`, or by name: `=sum(price)`. Fill, sort, filter, undo, touch and keyboard |
| **Scripts** | `on click of [New week]` … `end`. Written, recorded or read by anyone |
| **Yours** | Set its look with CSS. Leave out the line on top, the addresses or the titles |
| **Optional** | Forms that wait while offline, Excel and CSV files, SurveyJS forms, ready-made sheets. Each is fetched when first used |
| **Quiet** | Calls nobody except the services you name |
| **Quick** | The core is WebAssembly, with a JavaScript fallback. 265 KB for a sheet, compressed |

## Where things are

| | |
|---|---|
| [guide/](guide/README.md) | **Start here** to put it in your page |
| [site/](site) | The front page |
| [docs/LANGUAGE.md](docs/LANGUAGE.md) | Formulas and scripts |
| [docs/SPEC.md](docs/SPEC.md), [docs/ROADMAP.md](docs/ROADMAP.md) | How it is designed, and what comes next |
| [server/](server/README.md) | An optional small server that shares forms and sheets by link |
| [samples/assistant/](samples/assistant) | A sidebar that changes the sheet when asked in words |
| `core/`, `shell/`, `contracts/` | The engine in Rust, what you see in TypeScript, and what they agree on |

## Build it

You need Node 22.13 or later, and Rust 1.100.1 with `rustup target add wasm32-unknown-unknown` and `rustup component add rust-src`. [The test file](../.github/workflows/gridlet.yml) has every command in order.

```
cd shell
npm ci
node test/engine/core.mjs   # compiles the core
node build.mjs             # makes dist/, the files for your site
node ../site/build.mjs     # makes site/out/, the front page
npm test
```

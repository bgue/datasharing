# Gridlet for developers

A small, fast spreadsheet for your web page. MIT licence. This is an early version: names may still change.

## Try the example

Pages opened straight from a folder can't load it, so serve the folder:

```sh
cd gridlet
python3 -m http.server 8000
```

Then open <http://localhost:8000/example/>. It is one page, and [example.js](example/example.js) is about 50 lines with comments.

## Put it in your page

1. Copy the folder `files` to your site. All of it stays together, on **your own** site.
2. Add this:

```html
<div id="sheet"></div>
<script type="module">
  import { createGridlet } from '/files/gridlet.js';
  const grid = await createGridlet(document.getElementById('sheet'), {
    book: [{ item: 'Tea', price: 2 }, { item: 'Cake', price: 3.5 }],
  });
</script>
<style> grid-let { height: 400px } </style>
```

Without any script of your own, `<grid-let keep="shopping"></grid-let>` works too, once `gridlet.js` is loaded.

**With a bundler** (Vite, webpack): put `files` with what is served as it is, often `public`, and say where: `createGridlet(el, { assetBase: '/files/' })`. TypeScript finds its types by itself.

## Read and change it

Everything answers with a promise.

```js
await grid.get('b1');                                // one value
await grid.read('price');                            // a named column, as a list
await grid.read('a1:b2');                            // rows of values
await grid.set('b1', 2.5);                           // a value, stored as it is
await grid.set('a4:b5', [['Milk', 1], ['Jam', 4]]);  // several
await grid.type('c1', '= b1 * 2');                   // as if a person typed it: this can be a formula
await grid.undo();
await grid.select('b3');                            // or 'Orders!a2:c2'
```

Use `set` for your data: text that begins with `=` stays text. Only `type` makes formulas.

**Your own ids.** Say which column holds them with `rowKey: 'id'`. Then `grid.set({ key: 'A-17', column: 'price' }, 3)` finds the row, even after someone has sorted the sheet.

**Run a few lines of script**, without keeping them. It is one step to undo. If something is wrong with them, it throws a sentence that says what, and nothing has changed:

```js
await grid.run('insert row in Sheet1 with item: "Honey", price: 5');
```

To see first what a script would do, run it on a copy that nobody sees: `createGridlet(document.createElement('div'), { view: null, book: await grid.save() })`. There `run` also gives back what the script tells, and it can't ask, call or send anything. The assistant sample in Gridlet's source, in `samples/assistant`, works this way.

**Several things as one step to undo:**

```js
await grid.apply({ label: 'Prices', ops: [
  { op: 'set', at: 'b1:b2', cells: [[{ t: 'number', v: 3 }], [{ t: 'number', v: 4 }]] },
  { op: 'style', at: 'b1:b2', style: { format: '0.00', bold: true } },
] });
```

All operations are in `types/c1.d.ts`.

## Hear what happens

```js
const stop = grid.on('change', ({ by, cells = [] }) => {
  for (const c of cells) console.log(c.key, c.column, c.before, '→', c.after, 'by', by);
});
stop(); // no longer
```

| Event | When |
|---|---|
| `change` | Cells changed. `by` says who: a person, your code, a script or an undo |
| `select` | Something else is selected |
| `save` | Time to save: at most once a second |
| `status` | Editing or storage changed, as when another tab took over |
| `problem` | Something had to be left out, or it has stopped. The message is for the person |

## Save

```js
grid.on('save', async getBook => {
  const book = await getBook();                 // plain JSON
  localStorage.setItem('book', JSON.stringify(book)); // or send it to your server
});
const book = await grid.save();                 // or ask whenever you like
await grid.load(book);
```

Or let the browser keep it: `keep: 'shopping'` saves every change on this device.

## Files

```js
const { file } = await grid.saveFile({ as: 'csv' });  // or 'gridlet', which keeps everything, or 'excel'
const { summary } = await grid.openFile(file);        // finds out by itself what kind it is
console.log(summary);
```

- With `extensions: ['files']`, people find *Open a file*, *Save a copy* and *Save this sheet as CSV* under **Do…**. `onFile` hands you the finished file instead of downloading it.
- Codes such as `007`, long numbers and text that begins with `=` stay as they are written.
- When a CSV file is read wrongly, say how it is written: `openFile(file, { csv: { separator: ';', decimal: ',', dates: 'dmy', names: true } })`.
- The scripts in a file stay off, unless you add `trusted: true`.

## Make it look like yours

It takes your page's font. The rest is CSS:

```css
grid-let { --ink: #1b1b1b; --paper: #fff; --lines: #e6e6e2; --accent: #d9480f; --row-height: 32px; --corner: 8px }
grid-let::part(heading) { font-weight: 600 }
```

Other parts are `cell`, `row-number`, `total`, `selection`, `line`, `button`, `menu`, `dialog`, `field` and `beside`.

## Only a few cells: a tiny grid

For a calculation inside a quote, an order or an article. It looks like a part of your page, and is as tall as what is in it.

1. Build it as an ordinary sheet. Select each cell that people may fill in, and choose **Do… → Name this cell…**. Name the cells with the answers too.
2. Save it with **Do… → Save a copy**, and put the file on your site.

```html
<tiny-grid src="/quote.gridlet"></tiny-grid>
<script type="module" src="/files/gridlet-tiny.js"></script>
```

**A cell with a name can be filled in. A cell with a name and a formula is an answer.** Everything else is text around them.

**Lock what must stay as it is:** select it, then **Do… → Lock these cells**. A locked cell can't be filled in, whether it has a name or not. That goes for a whole Gridlet too.

**Show only a part:** `show="A1:C8"`, or the name of some cells. To choose the part in the sheet itself, select it and name it `shown` (**Do… → Name these cells…**). A tiny grid then shows that part unless the page asks for another. Formulas still use the rest, and the rest still comes along, so this keeps nothing secret.

**In a form it is one of the fields:** `<tiny-grid name="quote" …>` sends `{"hours":3,"rate":40,"price":120}`. While something in it is wrong, the form can't be sent.

**Check on your server what matters.** Whoever sends the form can send any price.

From your code:

```js
import { createTiny, calc } from '/files/gridlet-tiny.js';

const quote = await createTiny(element, { book, values: { hours: 3 } });
quote.values;                       // { hours: 3, rate: 40, price: 120 }
await quote.set({ hours: 4 });
quote.addEventListener('change', e => console.log(e.detail.values)); // a person changed something
const kept = await quote.save();    // one piece of JSON for your record. Give it back later as `book`

await calc(book, { hours: 3 });                  // without showing anything: { values, problems }
await calc(book, [{ hours: 3 }, { hours: 8 }]);  // one answer for each
```

| Option | Attribute | What it does |
|---|---|---|
| `book` or `src` | `src` | The sheet, or its address |
| `values` | `values='{"hours":3}'` | What to fill in |
| `fixed: ['rate']` | `fixed="rate"` | These can't be changed, though they have a name |
| `sheet` | `sheet` | Which sheet to show. The first, if left out |
| `readOnly` | `read-only` | Nothing can be changed |
| `show: 'A1:C8'` | `show="A1:C8"` | Shows only these cells. It can also be `Orders!A1:C8`, or a name: then it grows when rows are added in the middle. What would change cells that can't be seen, such as sorting or deleting rows, isn't offered. The whole sheet still comes along, so **this keeps nothing secret** |
| `fresh: true` | | Works it out again at once, and doesn't show the kept answers first |
| `assetBase` | `asset-base` | Where Gridlet's files are |

- **What `save()` gave is shown at once**, with only `gridlet-tiny.js` (7 KB). The engine comes when somebody changes something. All tiny grids on a page share one.
- Dates in `values` are `2027-01-31`. What can't be worked out is `null`, and `problems` says why.
- 200 rows and 30 columns are the most. Scripts and buttons in the sheet stay off.
- It takes your page's font. Parts for your CSS: `cell`, `answer`, `input`, `field` and `heading`.
- A sheet shared by Gridlet's small server works too: `src="https://…/s/<sheet>.gridlet"`.

## Options

| Option | What it does |
|---|---|
| `book` | A saved book, your rows, or CSV text |
| `rowKey` | The column with your own ids |
| `keep` | Saves on this device, under this name |
| `style: 'professional'` | The look for work: blue, smaller, quieter. Your CSS still wins |
| `titles: false` | Leaves out the columns' names |
| `textSize: 'large'` | How big the text, rows and columns are: `'normal'`, `'large'` or `'largest'`. People change it under **Do…**, and their choice stays on their device. `false` takes that choice away |
| `beside: ['notes', 'who to call']` | These columns stand beside the sheet, as text about the selected row, and not in it. On a phone they are a bar below. People can choose others under **Do…**; `false` takes that away |
| `addresses: false` | Leaves out row numbers and column letters. What is left is a plain table |
| `line: false`, `search: false` | Leaves out the line on top, or the search window |
| `readOnly: true` | People can look and copy, not change. Your code still can |
| `region: 'de-DE'` | How dates and numbers are read and shown |
| `scripts: true` | People can write scripts, put dialogs together, and give them buttons |
| `services` | Your web addresses that scripts and forms may use |
| `extensions: ['files', 'excel', 'forms']` | People can open and save files; Excel files; forms that wait while offline. Each is downloaded when first used |
| `forms: { Visits: { service: 'clinic', mode: 'collect' } }` | A shared tablet: one blank form after another. Nobody sees earlier entries, and each is forgotten once your service accepts it. A form left alone clears itself after 5 minutes: `clearAfter: 10` for another time, `clearAfter: false` for never, and `clearWarning: 60` for a longer warning, in seconds |
| `forms: { Visits: { browse: true } }` | People can look through earlier entries and search them. Off if left out. With `mode: 'collect'` your service must answer `GET <url>?find=…&before=…` with `{ rows: [{ values, came }], next }` |
| `forms: { Visits: { photoSize: 1600 } }` | A column can ask for a photo (**Do… → Check what goes in…**). It is made this small, in pixels, before it leaves the device, and where it was taken is left out |
| `extensions: ['starters']` | **Do… → Add a ready-made sheet…** offers eight, such as bills, birthdays and a timesheet. From your code: `grid.addStarter('stock')`. Their ids are in `starters` from `gridlet-starters.js` |
| `extensions: ['survey']` | People can also open and save SurveyJS forms. Brings `forms` and `questions` |
| `services: { shop: { url, answers: 'plain', accept: 'any' } }` | Sends what SurveyJS would send: one flat object for each entry, and any 2xx answer is a yes |
| `trusted: false` | For a book from a stranger: its scripts stay off |

## Good to know

- **Security policy.** With a strict `Content-Security-Policy`, allow `script-src 'self'`, `style-src 'self'`, `worker-src 'self'` and `connect-src 'self'`. Don't send the policy with `gridlet-worker.js` itself, or add `'wasm-unsafe-eval'` there. If WebAssembly is blocked, it works all the same, only slower; `grid.engine` says which is running.
- **Errors** have a fixed `code`, such as `unknown` or `read_only`, and a sentence you can show to people.
- **When you are done** with it, call `grid.destroy()`. It finishes what is being saved first.
- **Size:** 266 KB if your server compresses with Brotli. Sheets with scripts fetch 92 KB more. Put **all** the files on your site: each is fetched only when it is needed.
- **Nothing is sent to anyone.** Gridlet fetches its own files from your site, and calls only the services you name. A test chooses everything in the menu and checks this.
- **Not there yet:**
  - several people editing one sheet at once, charts, merged cells, and headings that stay in view as you scroll
  - an app that opens without a connection by itself (a page that is already open works offline)
  - Excel files: drop-down lists, conditional colours, charts and comments stay behind; the report says so each time
- **Tried so far** in Chrome's and Safari's engines by automatic tests. Firefox hasn't been tested.

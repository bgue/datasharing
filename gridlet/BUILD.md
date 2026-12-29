# Building M1, the thin slice

Work packets for the first build. [contracts](contracts/README.md) say what to build; this page says who builds which file and how it is checked. The signatures in the skeleton are part of the contract: fill them in, don't change them. If one can't work, stop and report.

| | Packet | Owns | Done when |
|---|---|---|---|
| **A** | Reading formulas and typed text, rewriting references | `core/src/patter/`, `core/tests/patter.rs` | `parse`, `typed` and `references` fixtures pass; random input never crashes |
| **B** | Book, operations, undo, journal | `core/src/book/`, `core/tests/book.rs` | `operations` fixtures pass, except those needing A's rewriting; random undo, redo and replay are exact |
| **C** | How values combine; all functions | `core/src/values/`, `core/tests/values.rs` | Every C4 example passes; conversions and comparisons as C2 section 4 |
| **D** | Memory layout; steps to WebAssembly | `core/src/store/`, `core/src/codegen/`, `core/tests/codegen.rs` | Modules validate; answers match a simple model on random steps |
| **E** | Names, dependencies, recalculation, requests | `core/src/engine/`, `core/tests/engine.rs` | `values` fixtures pass through real WebAssembly. Second wave |
| **F** | Worker, messages, journal on the device, public API | `shell/src/bridge/`, `shell/test/bridge*` | Killing the worker at random loses nothing finished |
| **G** | Grid, cell editor, the line | `shell/src/grid/`, `shell/src/edit/`, `shell/test/grid*` | Typing, selection, scrolling and Japanese input work against a pretend core |
| **S** | A paused script, end to end | `core/src/script/` | Third wave |
| **I** | Putting it together | everything | M1 gate in the [roadmap](docs/ROADMAP.md) |

**Rules**

- Change only the files you own. Never change contracts, fixtures or tests that came with the packet.
- No new dependencies beyond `Cargo.toml` and `package.json` as they stand.
- Text a person can see lives in one place per packet (`words.rs`, `words.ts`), so that it can be replaced.
- Code for a slow school tablet: no work per row of the sheet when only the visible part is needed.
- Comments say why, not what. Match the style around you.

`cd core && cargo test --test patter` and so on; `cd shell && npm install && npm run check && npm test`. Playwright and Chromium are already on the machine: `require('playwright')` works from any folder; don't install them.

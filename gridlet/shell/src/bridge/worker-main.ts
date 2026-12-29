// Entry point of gridlet-worker.js.
import { loadWasmCore } from './wasm-core';
import { serve } from './worker';
serve(loadWasmCore);

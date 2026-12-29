// Entry point of gridlet-worker.js.
import { loadCore } from './js-core';
import { serve } from './worker';
serve(loadCore);

// Entry point of gridlet-worker.js.
import { loadCore } from './load';
import { serve } from './worker';
serve(loadCore);

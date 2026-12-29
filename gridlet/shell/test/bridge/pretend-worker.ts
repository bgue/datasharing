import { serve } from '../../src/bridge/worker';
import { pretend } from './pretend';
serve(out => pretend(out, true));

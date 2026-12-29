import { serve } from '../../src/bridge/worker';
import { pretend } from '../bridge/pretend';
serve(out => pretend(out));

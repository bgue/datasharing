/** Things from a file that anyone may have made: every use looks at what it gets. */
export type Any = Record<string, unknown>;
export const is = (v: unknown): v is Any => !!v && typeof v === 'object' && !Array.isArray(v), list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
/** Whether a JSON text is a SurveyJS form. */
export const isSurvey = (v: unknown): boolean => is(v) && !('gridlet' in v) && (list(v.pages).some(p => is(p) && (Array.isArray(p.elements) || Array.isArray(p.questions))) || [...list(v.elements), ...list(v.questions)].some(q => is(q) && typeof q.type === 'string'));

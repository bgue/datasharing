import type { Stage } from '../bridge/view';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import type { Action } from './actions';
import { words } from './words';

/** Opening and saving files. All but the list and the picker is fetched when it is first needed. */
export function files(g: Grid, box: HTMLDialogElement, { own, host, load, give }: NonNullable<Stage['files']>, sheet: () => string): Action[] {
  const desk = { g, box, host, give }, failed = (e: Error) => g.notes.show(e.message);
  const save = (label: string, as: 'excel' | 'csv' | 'gridlet' | 'survey'): Action => ({ label, safe: true, run: () => load().then(f => f.saveFile(desk, { as, sheet: sheet() })).catch(failed) });
  // The picker is opened here and at once, because Safari allows that only right after a tap.
  const pick = () => {
    const input = make('input', '', { type: 'file', accept: [...own ? ['.json', '.csv', '.tsv', '.tab', '.txt'] : host.survey ? ['.json'] : [], ...host.excel ? ['.xlsx', '.xlsm'] : []].join(), hidden: '' }); g.app.append(input);
    input.addEventListener('cancel', () => input.remove());
    input.addEventListener('change', () => {
      const file = input.files?.[0], { used } = g.scene.layout; input.remove();
      if (file) load().then(f => f.openFile(desk, file, used.rows || used.cols ? { as: own ? 'gridlet' : host.excel ? 'excel' : 'survey' } : null)).catch(failed);
    });
    input.click();
  };
  return [{ label: own || host.excel && host.survey ? words.openFile : host.excel ? words.openExcel : words.openSurvey, run: pick }, ...own ? [save(words.saveCopy, 'gridlet'), save(words.saveCsv, 'csv')] : [], ...host.excel ? [save(words.saveExcel, 'excel')] : [], ...host.survey ? [save(words.saveSurvey, 'survey')] : []];
}

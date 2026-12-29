import type { Report, Stage } from '../bridge/view';
import type { Grid } from '../grid/grid';
import { make } from '../grid/rows';
import { button, cross } from '../script/parts';
import type { Action } from './actions';
import { words } from './words';

/** Opening and saving Excel files. The code for the files themselves is fetched when it is first needed. */
export function files(g: Grid, box: HTMLDialogElement, excel: NonNullable<Stage['excel']>): Action[] {
  const close = () => { box.close(); g.focus(); };
  const show = (title: string, body: HTMLElement[], ...buttons: HTMLElement[]) => {
    g.notes.hide();
    box.replaceChildren(make('div', 'ask', {}, make('header', '', {}, make('h2', '', {}, title), cross(words.close, close)), ...body, make('div', 'foot', {}, ...buttons)));
    box.setAttribute('aria-label', title); if (!box.open) box.showModal(); buttons.at(-1)!.focus();
  };
  const ok = () => button('key', words.ok, close), text = (t: string, cls = 'hint') => make('p', cls, {}, t);
  const failed = (e: unknown) => show(words.couldnt, [text((e as Error).message)], ok());
  const list = (title: string, all: string[]) => all.length ? [make('section', 'told', {}, make('h3', '', {}, title), make('ul', '', {}, ...all.map(t => make('li', '', {}, t))))] : [];
  const report = (title: string, { summary, changed, left }: Report) => {
    if (!changed.length && !left.length) return g.notes.show([title, summary].filter(Boolean).join(' '));
    show(title, [...summary ? [text(summary)] : [], ...list(words.changedParts, changed), ...list(words.leftParts, left)], ok());
  };
  const save = async () => {
    g.editor.commit(); g.notes.show(words.saving);
    try { const r = await excel.save(); await excel.give(r.file); report(words.fileReady(r.file.name), r); return true; } catch (e) { failed(e); return false; }
  };
  const open = async (file: File) => { if (box.open) close(); g.notes.show(words.opening(file.name)); try { report(words.opened, await excel.open(file)); } catch (e) { failed(e); } };
  const pick = () => {
    const input = make('input', '', { type: 'file', accept: '.xlsx,.xlsm', hidden: '' }); g.app.append(input);
    input.addEventListener('cancel', () => input.remove());
    input.addEventListener('change', () => {
      const file = input.files?.[0]; input.remove(); if (!file) return;
      const { used } = g.scene.layout; if (!used.rows && !used.cols) return void open(file);
      show(words.replaceAsk(file.name), [text(words.replaceHint)], button('quiet', words.saveFirst, () => { close(); void save(); }), button('key', words.openIt, () => { void open(file); }));
    });
    input.click();
  };
  return [{ label: words.openExcel, run: pick }, { label: words.saveExcel, run: save, safe: true }];
}

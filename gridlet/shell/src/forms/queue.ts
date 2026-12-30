import type { Grid } from '../grid/grid';
import { Still } from '../edit/still';
import { make } from '../grid/rows';
import { box, button, cross } from '../script/parts';
import { explain } from './form';
import type { Kit } from './index';
import { words } from './words';

const MOST = 100;
/** Everything that was handed in, the latest first, and what became of it. */
export async function queueWindow(kit: Kit, g: Grid, over?: HTMLElement) {
  g.editor.commit();
  const close = () => { kit.redraw = null; dialog.close(); dialog.remove(); if (over) over.querySelector<HTMLElement>('h2')?.focus(); else g.focus(); }, dialog = box(over ?? g.app, '', close), list = make('ul', 'queue'), top = make('p', 'state', { role: 'status' }), foot = make('div', 'foot');
  dialog.setAttribute('aria-label', words.outbox);
  const still = new Still(dialog), draw = async () => {
    const all = (await kit.outbox.list()).reverse(), c = await kit.outbox.counts();
    if (still.busy(() => { void draw(); })) return;
    // Those that need someone come first.
    const rank = (s: string) => ['fix', 'clash', 'help'].includes(s) ? 0 : ['waiting', 'sending'].includes(s) ? 1 : 2; all.sort((a, b) => rank(a.state) - rank(b.state));
    top.textContent = c.signIn ? words.signInFirst : c.waiting || c.attention ? [c.attention ? words.toFix(c.attention) : '', c.waiting ? words.toSend(c.waiting) : ''].filter(Boolean).join(', ') + '.' : all.length ? words.allSent : words.noneYet;
    const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    list.replaceChildren(...all.slice(0, MOST).map(e => {
      const bad = !rank(e.state), what = make('span', '', {}, `${e.form}, ${time.format(Date.parse(e.savedAt))}`, make('small', bad ? 'bad' : '', {}, words.short[e.state] + (e.state === 'help' ? `. ${explain(e.message)}` : '')));
      return make('li', '', {}, what, ...e.state === 'help' ? [button('quiet', words.retry, () => { void kit.outbox.retry(e.id); })] : [],
        ...e.state === 'waiting' && !e.tries && !e.collect ? [button('quiet', words.takeBack, () => { void kit.outbox.remove(e.id); })] : bad ? [button('quiet', words.drop, () => { void kit.outbox.remove(e.id); })] : [],
        ...e.home === kit.host.home && (!e.collect || e.state === 'fix') ? [button('quiet', words.show, async () => { close(); if (!await kit.openEntry(e)) g.notes.show('That row isn\'t there any more.'); })] : []);
    }));
    foot.replaceChildren(...c.signIn ? [button('quiet', words.signedIn, () => { void kit.outbox.send(); })] : c.waiting ? [button('quiet', words.retry, () => { void kit.outbox.send(); })] : [], button('key', words.checks.ok, close));
  };
  await draw(); kit.redraw = () => { void draw(); };
  dialog.replaceChildren(make('div', 'ask', {}, make('header', '', {}, make('h2', '', {}, words.outbox), cross(words.close, close)), top, list, foot));
  dialog.showModal(); foot.querySelector<HTMLElement>('.key')!.focus();
}

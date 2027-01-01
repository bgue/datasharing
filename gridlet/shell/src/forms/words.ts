import type { Check } from '../c1';
// Every text a person can see or hear in forms, the outbox and the window for checks.
export const words = {
  fillIn: 'Fill in as a form', checkColumn: (n: string) => `Check what goes in ${n}…`, outbox: 'What is waiting to be sent',
  column: (l: string) => `Column ${l}`, close: 'Close', row: (n: number, of: number) => `${n} of ${of}`, newRow: 'New', before: 'The one before', after: 'The next one', another: 'New entry', done: 'Done', thanks: 'Thank you', again: 'Start again', sureAgain: 'Clear everything?', there: 'Are you still there?', soon: (n: number) => n === 1 ? 'This form clears itself in 1 second.' : `This form clears itself in ${n} seconds.`, here: 'I\'m still here', badTime: (k: string) => `${k} must be a number above 0, and at most 1440${k === 'clearAfter' ? ', or false' : ''}.`, onlyNew: (n: string) => `"${n}" only collects new entries.`,
  addPhoto: 'Take or choose a photo', otherPhoto: 'Another photo', removePhoto: 'Remove', yourPhoto: 'Your photo', shrinking: 'Making it smaller…', badPhoto: 'This picture can\'t be opened. Try another.', photoGone: 'This photo isn\'t on this page any more. Add it again.', photosBig: 'The photos are too big together. Remove one.', badSize: 'photoSize must be from 200 to 4096.',
  submit: 'Submit', submitAgain: 'Submit again', retry: 'Try again', takeBack: 'Take back', drop: 'Don\'t send', show: 'Show', signedIn: 'I\'ve signed in', choose: 'Choose one',
  saving: 'Saving…',
  states: {
    offline: 'Saved on this device. It will be sent when you\'re online.', waiting: 'Saved on this device. Waiting to send.', later: 'Saved on this device. The service isn\'t answering, so it will be tried again.', loose: 'This couldn\'t be saved on this device. Keep this page open until it\'s sent.',
    signIn: 'Saved on this device. Sign in again to send it.', sending: 'Sending…', accepted: 'Sent.', sent: 'Sent.', takenBack: 'Taken back. It wasn\'t sent.', tooLate: 'It\'s too late to take this back. The service may have it already.',
    fix: 'The service found something to fix. Change it, then submit again.', help: (m: string) => `The service didn't take this. ${m}`, clash: 'Someone changed this first. Which one is right?',
  },
  strange: { unreadable: 'It gave an answer that Gridlet can\'t read.', redirect: 'It sent Gridlet to another address.' } as Record<string, string>, code: (n: string) => `Its answer was ${n}.`,
  mine: 'Yours', theirs: 'Theirs', keepMine: 'Send mine', keepTheirs: 'Use theirs', nothing: '(blank)',
  short: { waiting: 'Waiting', sending: 'Sending', accepted: 'Sent', sent: 'Sent', fix: 'Needs fixing', clash: 'Changed by someone else', help: 'Needs help' },
  toSend: (n: number) => `${n.toLocaleString()} waiting to send`, toFix: (n: number) => n === 1 ? '1 needs fixing' : `${n.toLocaleString()} need fixing`, allSent: 'Everything has been sent.', noneYet: 'Nothing has been submitted yet.', signInFirst: 'Sign in again to send these.',
  fixFirst: (n: number) => n === 1 ? 'One thing needs fixing.' : `${n} things need fixing.`, blankRow: 'Fill something in first.', notReady: 'This is still being worked out. Try again in a moment.', problem: 'This has a problem: fix the sheet first.',
  wrongRow: (n: number, field: string | undefined, m: string) => field ? `Row ${n}, ${field}: ${m}` : `Row ${n}: ${m}`, andMore: (n: number) => n === 1 ? 'One more thing needs fixing.' : `${n} more things need fixing.`,
  notOn: 'Forms are not switched on here. Add extensions: [\'forms\'].', noService: (n: string) => `There is no service called "${n}".`, badUrl: (n: string) => `The address of "${n}" must begin with https.`, noTarget: (n: string) => `No service is set for "${n}". Add it to forms.`, oneRow: (n: string) => `"${n}" takes plain answers, so hand in one row at a time.`, noRows: 'Give one or more whole rows, such as Orders!2:4.',
  look: { open: 'Earlier entries', title: 'Earlier entries', find: 'Search', more: 'Show more', back: 'Back to the list', newer: 'The one after this', older: 'The one before this', looking: 'Looking…', none: 'Nothing found.', empty: 'There are none yet.', notYet: 'Nothing found so far.', blank: '(blank)', photo: 'A photo', yes: 'Yes', no_: 'No',
    offline: 'Earlier entries can\'t be reached right now. New ones can still be filled in.', signIn: 'Sign in again to see earlier entries.', no: 'Earlier entries can\'t be looked at here.', failed: 'The service didn\'t give any earlier entries.' },
  answer: 'Answer from the service', theirsLabel: 'Use their version', checkLabel: 'Check a column',
  checks: { title: (n: string) => `What may go in ${n}?`, needed: 'It must be filled in', kind: 'It must be', any: 'Anything', number: 'A number', date: 'A date', list: 'One of a list', photo: 'A photo', many: 'They can choose several', from: 'From', to: 'To', whole: 'Whole numbers only', items: 'The list, one on each line', ok: 'OK', badNumber: 'That needs a number, such as 10.', badOrder: '"From" must come before "To".', noItems: 'Write at least one.', more: 'Other checks on this column stay as they are.' },
};
/** What to say about a check that fails. */
export function sentence(c: Check, number: (n: number) => string, date: (n: number) => string): string {
  const between = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined ? ` from ${a} to ${b}` : a !== undefined ? `, ${a} or more` : b !== undefined ? `, ${b} or less` : '';
  switch (c.check) {
    case 'needed': return 'Fill this in.';
    case 'number': return `This needs a ${c.whole ? 'whole ' : ''}number${between(c.min === undefined ? undefined : number(c.min), c.max === undefined ? undefined : number(c.max))}.`;
    case 'date': return c.min !== undefined && c.max !== undefined ? `This needs a date from ${date(c.min)} to ${date(c.max)}.` : c.min !== undefined ? `This needs a date, ${date(c.min)} or later.` : c.max !== undefined ? `This needs a date, ${date(c.max)} or earlier.` : 'This needs a date.';
    case 'photo': return 'This needs a photo.';
    case 'from': return 'Choose one from the list.';
    case 'list': if (c.many) return 'Choose one or more from the list.'; return c.values.length <= 5 ? `Choose ${(c.texts ?? c.values).join(', ').replace(/, ([^,]*)$/, ' or $1')}.` : 'Choose one from the list.';
    default: return 'This isn\'t written the right way.';
  }
}

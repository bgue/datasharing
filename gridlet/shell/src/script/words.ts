// Every text a person can see or hear about scripts, except the sentences that come from the core.
export const words = {
  buttons: 'Buttons',
  running: (what: string) => `${what || 'Script'} is running…`,
  stop: 'Stop', stopping: 'Stopping…', stopScript: 'Stop the script',
  finished: (what: string) => `${what || 'Script'} is done.`,
  /** The sentence is the core's own. */
  failed: (what: string, line: string, where: string, sentence: string) => `${what ? `"${what}"` : 'The script'} stopped at line ${line}${where ? `, in ${where}` : ''}. ${sentence} Nothing was changed.`,
  showMe: 'Show me', hide: 'Hide',
  ok: 'OK', yes: 'Yes', no: 'No',
  close: 'Close without answering',
  closeDialog: 'Close', needed: 'needed',
  answer: 'Your answer',
  progress: (what: string, at: string, of: string) => `${what || 'Script'}: ${at} of ${of}`,
  // What a call says in `answer.message` when there was no answer.
  offline: "You're offline.",
  unreachable: (who: string) => `Couldn't reach ${who}.`,
  late: (who: string) => `${who} took too long to answer.`,
  moved: (who: string) => `${who} sent this somewhere else, which isn't allowed.`,
  tooLong: (who: string) => `The answer from ${who} is too big.`,
  refused: (who: string, status: number) => `${who} said no (${status}).`,
  signIn: 'You need to sign in first.',
  noService: (name: string) => `There is no service called ${name} here.`,
  noForms: "Rows can't be checked or sent here. The page has forms switched off.",
  unsafe: 'A web address has to begin with https://.',
  notAllowed: (site: string) => `Scripts here may not use ${site}.`,
  mayUse: (site: string) => `This script wants to use ${site}. It can send what is in this sheet there. Is that all right?`,
};

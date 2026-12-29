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
  answer: 'Your answer',
  // The script editor
  scripts: 'Scripts',
  closeEditor: 'Close',
  add: 'New script',
  list: 'All scripts',
  text: 'The script',
  unnamed: 'Unnamed script',
  functionNamed: (name: string) => `Function ${name}`,
  run: 'Run', save: 'Save', remove: 'Delete',
  leaveAnyway: 'Close again to leave without saving.',
  removed: 'The script is deleted.', undo: 'Undo',
  noMistakes: 'Saved. No mistakes found.',
  mistakes: (n: number) => n === 1 ? '1 thing to fix' : `${n} things to fix`,
  next: 'Next',
  line: (n: number, sentence: string) => `Line ${n}: ${sentence}`,
  nothingToRun: 'There is nothing to run here yet. Start with a line such as: on click of [My button]',
  addButton: (label: string) => `Put a "${label}" button above the sheet`,
  buttonAdded: (label: string) => `The "${label}" button is above the sheet now.`,
  starter: 'on click of [My button]\n  tell "Hello!"\nend\n',
  // Names of steps in the undo list.
  labels: { save: 'Change script', remove: 'Delete script', button: 'Add button' },
};

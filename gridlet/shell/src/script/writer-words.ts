// Every text a person can see or hear in the script editor, except the sentences that come from the core.
export const words = {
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
  changeDialog: 'Change the dialog', onlyHere: 'This dialog can only be changed here.',
  // Names of steps in the undo list.
  labels: { save: 'Change script', remove: 'Delete script', button: 'Add button' },
};

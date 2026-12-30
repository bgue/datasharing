// Every sentence about opening and saving files that a person can see. Those only about Excel are in ../excel/words.ts.
const many = (n: number, one: string, more: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
export const words = {
  close: 'Close', ok: 'OK',
  opening: (n: string) => `Opening "${n}"…`, saving: 'Making the file…', opened: 'It\'s open.', fileReady: (n: string) => `"${n}" is ready.`, couldnt: 'That didn\'t work',
  openAsk: (n: string) => `Open "${n}"?`, replaceHint: 'It takes the place of what is open now. That can\'t be undone.', saveFirst: 'Save this one first', openIt: 'Open it',
  changedParts: 'What is different', leftParts: 'What didn\'t come along',
  runScripts: 'Let its scripts run', scriptsHint: 'There are scripts in this file. They can change the sheet and use the services of this page, so only let them run if you know who made it.', scriptsOff: 'Its scripts are off.',
  // The window for text files.
  looksWrong: 'Does it look wrong?', separator: 'Between the values', decimal: 'Decimals', dates: 'Dates', names: 'The first row has the names of the columns', preview: 'How it will look',
  separators: { ',': 'Comma', ';': 'Semicolon', '\t': 'Tab', '|': 'Upright line' }, decimals: { '.': 'Point, as in 1.5', ',': 'Comma, as in 1,5' }, orders: { dmy: 'Day first, as in 31/12/2026', mdy: 'Month first, as in 12/31/2026' },
  unsureDate: (t: string, a: string, b: string) => `"${t}" could be ${a} or ${b}. Which is right?`, unsureNumber: (t: string, a: string, b: string) => `"${t}" could be ${a} or ${b}. Which is right?`,
  // Reports.
  table: (rows: number, cols: number) => `${many(rows, 'row', 'rows')} and ${many(cols, 'column', 'columns')}.`,
  formulas: (n: number) => `${many(n, 'cell begins', 'cells begin')} with = in the file. ${n === 1 ? 'It is' : 'They are'} here as text, not as ${n === 1 ? 'a formula' : 'formulas'}.`,
  headingRow: 'The first row stays a row, because not every name in it can be the name of a column.',
  csvHolds: 'It holds the values of this sheet, without formulas, colours or scripts.', csvRisky: (n: number) => `${many(n, 'cell begins', 'cells begin')} with =, +, - or @. Another spreadsheet may take ${n === 1 ? 'it' : 'them'} for a formula.`,
  riskyAsk: 'Some text looks like formulas', riskyHint: 'With a \' in front they stay text there.', asIs: 'Leave as is', makeSafe: 'Put a \' in front',
  // Refusals.
  notBook: 'This is not a Gridlet file.', noSheet: (n: string) => `There is no sheet called "${n}".`, nothing: 'There is nothing in this file.', tooBig: 'This file is too big to open here.', unknown: 'This kind of file can\'t be opened here.',
  surveyOff: 'SurveyJS forms are not switched on here. Add extensions: [\'survey\'].', notOn: 'Excel files are not switched on here. Add extensions: [\'excel\'].', slowFile: 'This Excel file took too long, so it was stopped.', noFiles: (url: string) => `Could not start ${url}. Check assetBase: the files must be on your own site.`,
};

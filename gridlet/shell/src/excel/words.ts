// Every sentence about Excel files that a person can see.
const many = (n: number, one: string, more: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
export const words = {
  old: 'This is an older kind of Excel file, or it has a password. Open it in Excel, save it as .xlsx without a password, and try again.',
  notExcel: 'This is not an Excel file.', damaged: 'This Excel file is damaged and can\'t be opened.', tooBig: 'This Excel file is too big to open here.',
  opened: (sheets: number, cells: number, formulas: number) => `${many(sheets, 'sheet', 'sheets')}, ${many(cells, 'filled cell', 'filled cells')} and ${many(formulas, 'formula', 'formulas')}.`,
  // opening
  stuck: (n: number) => `${many(n, 'formula uses', 'formulas use')} something Gridlet doesn't have. The last answer is there, but it won't change by itself. The formula is kept for when you save to Excel again.`,
  noAnswer: (n: number) => `${many(n, 'formula uses', 'formulas use')} something Gridlet doesn't have, and the file holds no answer for ${n === 1 ? 'it' : 'them'}.`,
  differs: (n: number, today: boolean) => `${many(n, 'answer is', 'answers are')} different from the one in the file.${today ? ' Some may only have changed with today\'s date or a random number.' : ''}`,
  merged: (n: number) => `${many(n, 'group of joined cells was', 'groups of joined cells were')} separated. The text is in the first cell.`,
  hiddenRows: 'Hidden rows and columns are shown.', hiddenSheets: 'Hidden sheets are shown.',
  formats: (n: number) => `${many(n, 'way of showing numbers isn\'t', 'ways of showing numbers aren\'t')} available here, so those numbers look plain.`,
  arrays: (n: number) => `${many(n, 'formula that fills', 'formulas that fill')} several cells came in as answers only.`,
  names: (n: number) => `${many(n, 'named cell or value', 'named cells or values')} couldn't be kept.`, renamed: (a: string, b: string) => `The sheet "${a}" is now called "${b}".`,
  left: { charts: 'Charts and pictures', pivots: 'Pivot tables', macros: 'Excel macros', rules: 'Colours that depend on values', checks: 'Rules about what may be typed', notes: 'Comments' },
  leftOut: (what: string) => `${what} were left out.`,
  // saving
  heads: 'Column names are in a row of their own at the top, so everything sits one row lower.', namesGone: 'Column names that aren\'t typed in a cell were left out.',
  totals: 'Totals are in the row below the last one.',
  values: (n: number) => `${many(n, 'formula has', 'formulas have')} no match in Excel, so only the ${n === 1 ? 'answer is' : 'answers are'} in the file.`,
  scripts: 'Buttons and scripts', beside: 'Showing columns beside the sheet', whens: 'Colours that depend on values', checks: 'Rules about what may be typed', cut: 'Some very long texts were cut to the 32,767 characters that Excel allows.',
};

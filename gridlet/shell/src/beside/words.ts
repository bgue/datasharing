import { letters } from '../grid/address';
// Every text a person can see or hear beside the sheet.
export const words = {
  about: 'About this row', aboutRow: (name: string) => `About ${name}`, row: (n: number) => `row ${n}`, column: (col: number) => `Column ${letters(col)}`,
  before: 'Previous', after: 'Next', of: (n: number, all: number) => `${n} of ${all}`,
  change: 'Change', changeIt: (name: string) => `Change "${name}"`, add: (name: string) => `Add "${name}"`, save: 'Save', cancel: 'Cancel',
  nothing: 'There is nothing beside this row.', problem: "This can't be worked out.",
};

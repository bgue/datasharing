// Every text a person can see or hear in a tiny grid.
export const words = {
  number: (n: string) => `"${n}" needs a number.`, date: (n: string) => `"${n}" needs a date.`, formula: (n: string) => `"${n}" takes a number or words, not a formula.`,
  problem: (n: string, why: string) => `"${n}" can't be worked out: ${why}`, unknown: "It can't be worked out.", coming: 'One moment…',
  noName: (n: string) => `No cell to fill in is called "${n}".`, badValues: 'The values must be a JSON object, such as {"hours": 3}.', bad: (n: string) => `That value doesn't fit "${n}".`,
  big: (rows: number, cols: number) => `This sheet is too big for a tiny grid. ${rows} rows and ${cols} columns are the most.`, noSheet: (n: string) => `There is no sheet called "${n}".`, none: 'A tiny grid needs a "book" or a "src".', fetch: "The sheet can't be fetched.",
};

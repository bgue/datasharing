// Every sentence about SurveyJS forms that a person can see.
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`, q = (s: string) => `"${s}"`;
const some = (all: string[], most = 6) => all.slice(0, most).map(q).join(', ') + (all.length > most ? ` and ${all.length - most} more` : '');
export const words = {
  opened: (n: number) => `${many(n, 'question', 'questions')}, a column for each. To answer them, choose Do… and then "Fill in as a form".`,
  saved: (n: number) => `It holds ${many(n, 'question', 'questions')}, without the answers in the sheet.`,
  empty: (kinds: string[]) => `There are no questions in this form that can be opened here${kinds.length ? `, only ${kinds.join(', ')}` : ''}.`, nothing: 'This sheet has no named columns, so there is nothing to ask.', tooMany: 'This form has too many questions to open here.',
  // What is different.
  pages: (n: number) => `Its ${n} pages are one page here.`, asLists: (all: string[]) => `These are lists to choose from here, however they looked: ${some(all)}.`,
  renamed: (was: string, now: string) => `"${was}" is the column "${now}". Entries still call it "${was}".`, numerals: (all: string[]) => `Choices that are numbers in quotes are sent as numbers: ${some(all)}.`,
  language: 'Only one of its languages came along.', piped: (all: string[]) => `Texts with { } are shown as they are written: ${some(all)}.`, asText: (all: string[]) => `These are typed as plain text: ${some(all)}.`, ownWords: (all: string[]) => `Gridlet's own words are used when something is wrong: ${some(all)}.`,
  frozen: (all: string[]) => `The choices are those in the other sheet right now: ${some(all)}.`,
  // What didn't come along.
  kind: (type: string, all: string[]) => `Questions of the kind ${type}: ${some(all)}.`, twice: (all: string[]) => `Questions that share one answer with another: ${some(all)}.`,
  other: (all: string[]) => `The box to write in after "Other", but not the choice itself: ${some(all)}.`, headings: (all: string[]) => `Headings of pages and panels: ${some(all)}.`,
  setting: (key: string, all: string[]) => `The setting ${key} of ${some(all)}.`, formSettings: (all: string[]) => `Settings of the whole form: ${all.join(', ')}.`, looks: (all: string[]) => `Settings about looks: ${all.join(', ')}.`,
  condition: (key: string, name: string, text: string) => `The rule ${key} of "${name}", so it always applies: ${text}`,
  never: (key: string, name: string, text: string) => `The rule ${key} of "${name}", so it never applies: ${text}`,
  worked: (all: string[]) => `Columns that are worked out: ${some(all)}.`, script: (all: string[]) => `Checks made by a script: ${some(all)}.`, sheets: (n: number) => many(n, 'other sheet.', 'other sheets.'), choices: (all: string[]) => `Choices from another sheet that has too many or none: ${some(all)}.`,
};

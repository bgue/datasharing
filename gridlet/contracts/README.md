# Contracts

**Version 0.1, provisional.** These files are what every building agent works from. They are revised once at the M1 gate, then frozen. If a contract and [SPEC](../docs/SPEC.md) disagree, the contract wins and the difference is a bug to report.

| | File | Settles |
|---|---|---|
| C1 | [c1-types.json](c1-types.json), [c1-operations.md](c1-operations.md) | Data types, what each operation does, messages between the screen and the core |
| C2 | [c2-formulas.md](c2-formulas.md) | Reading typed text, the parser's tree and errors, how values combine, the compiler's steps |
| C3 | [c3-memory.md](c3-memory.md) | Bytes in memory, and how compiled code is called |
| C4 | [c4-functions.json](c4-functions.json) | Every built-in function: inputs, answer, examples |
| C5 | [fixtures/](fixtures/) | Test cases, in JSON |

`node contracts/check.mjs` checks that they agree with each other. `node contracts/generate.mjs ts` or `rust` prints the C1 types.

**Rules for a building agent**

1. If something you need isn't here, stop and report it. Don't guess.
2. Don't change a contract or a fixture. Report the mistake.
3. Fixtures are examples, not the whole rule. The text is the rule.

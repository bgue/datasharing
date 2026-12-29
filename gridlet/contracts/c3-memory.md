# C3: memory and compiled code

All numbers are little-endian. Addresses are 32-bit byte offsets into the core's one memory. Address 0 is never used.

## 1. Tags

| Tag | Kind | Payload (8 bytes) |
|---|---|---|
| 0 | blank | f64 `0.0` |
| 1 | number | f64, never infinite or not-a-number |
| 2 | yes or no | f64 `1.0` or `0.0` |
| 3 | date | f64 days |
| 4 | text | u32 string id, then u32 0 |
| 5 | loose text | u32 address, then u32 length in bytes |
| 6 | problem | see section 3 |
| 7 | waiting | f64 `0.0` |
| 8 | list | u32 address of a list header, then u32 0 |

**Tags 0 to 3 can be used as a number directly**, so `tag < 4` is the only check arithmetic needs.

## 2. Chunks

A column is stored in chunks of 1,024 rows. A chunk is **9,216 bytes, aligned to 8**:

| At | Size | Holds |
|---|---|---|
| 0 | 1,024 | One tag per row |
| 1,024 | 8,192 | One payload per row |

Row `r` of the sheet is in chunk `r >> 10`, at place `i = r & 1023`: its tag at `chunk + i`, its payload at `chunk + 1024 + 8*i`.

A column's chunk list is 1,024 addresses of u32. **Empty chunks all point at one shared blank chunk**, filled with zeros, which must never be written to. Chunks hold values by position; formulas, styles and ids are kept elsewhere by the core.

*Example.* Row 1,026 (the 1,027th) holds 2.5. It is chunk 1, place 2. If that chunk is at 65,536, then byte 65,538 is `01`, and bytes 66,576 to 66,583 are `00 00 00 00 00 00 04 40`.

**Limit:** 1,048,576 number cells in one column use at most 10 MB, and 24 MB with row ids, no styles and no formulas.

## 3. Problems

A problem that starts in the cell being worked out is written by library code with **bits 8 to 49 all ones** ("here"). The kernel, or whoever stores the answer, replaces them with the cell's place.

| Bits | Holds |
|---|---|
| 0–7 | Code: its place in `ProblemCode` in C1, from 0 |
| 8–15 | Sheet it started in, by position |
| 16–29 | Column |
| 30–49 | Row |
| 50–63 | Index into the table of `parts`, or 0 for none |

*Example.* `div0` from sheet 0, column 2, row 5, no parts: `0x0000000140020000`.

## 4. Text

- A string table entry is 16 bytes: u32 address, u32 length in bytes, u32 id of its case-folded string (its own id if the same), u32 use count. Bytes are UTF-8, without a zero at the end.
- **Id 0 is the empty string.** Equal ids mean identical text. For `=`, compare folded ids.
- *Loose text* is the answer of a calculation, in the core's scratch memory. It becomes table text only when it is compared, looked up or saved. Kernels may read both kinds and only write loose text.

## 5. Calling a kernel

A compiled module exports functions `k0`, `k1`, …, one per shape:

```
k(frame: i32, n: i32) -> i32        // 0 finished, 1 out of fuel
```

It works out `n` rows, 1 to 1,024. The caller splits the work so that every input and the output stay inside one chunk for the whole call.

| Frame, at | Holds |
|---|---|
| 0 | u32 row of the first cell |
| 4 | u32 column, and sheet in the top 8 bits |
| 8 | u32 address of the first output tag |
| 12 | u32 address of the first output payload |
| 16 + 8·j | For input `j`: u32 address of its first tag, u32 address of its first payload |

Inputs come in the order their steps first appear. **An input that is the same for all rows**, such as `$B$1` or a constant, has bit 0 of its *payload* address set to 1; the real address is without it, and the kernel reads that same place each time. A module is told at compile time which inputs are constant, so it needn't test the bit; it is there for checking.

After the inputs come the address of the string table and room for library slots; `codegen::frame` gives the exact size. Kernels for row-by-row lists are compiled separately: they keep blanks and leave problems marked "here".

Rules for kernels:

- Write the payload before the tag, and every row's output, whatever the inputs.
- Results that are not finite become `number` problems. Minus zero becomes zero.
- Read or write nothing but the frame, its inputs, its output, and what a library call returns.

## 6. What a module imports

| Name | Type | |
|---|---|---|
| `g.memory` | memory | Shared by the core and all modules. It may grow, so addresses stay good but JavaScript views must be made again |
| `g.fuel` | mutable i32 global | Take 1 per 1,024 rows or part, per loop turn in a script, and per function call. At 0 or below, return 1 before starting the next piece |
| `g.lib` | table of functions | Library functions, by their place in C4 |

A library function is `(args: i32, count: i32, out: i32) -> ()`. `args` points at `count` slots and `out` at one. **A slot is 16 bytes:** tag as u32, u32 0, then the payload.

**Helpers** follow the C4 functions in the same table, from place 512, with the same signature:

| Place | Helper | Inputs |
|---|---|---|
| 512 | number | value |
| 513 | yes or no | value |
| 514 | text | value |
| 515 | date | value |
| 516 | join | a, b |
| 517 | compare | a, b, number: `How` in the order Same, Differs, Less, More, AtMost, AtLeast, Contains |
| 518 | power | a, b, already numbers |

Places 640 to 653 are the script helpers in `core/src/script/`.

Kernels do the quick cases themselves: numbers with numbers, and folded string ids for *Same* and *Differs*. A `Lib` step with `only` passes it as one extra last slot, and adds 65,536 to `count`, which doesn't include it. An input left empty is a slot with tag 255.

A **list header** is u32 kind, u32 rows, u32 columns, u32 address. Kind 0: the address is of `rows × columns` slots, row by row. Kind 1: it is of a list of `columns` u32 addresses of chunk lists, followed by u32 first row. Lists live until the current recalculation ends.

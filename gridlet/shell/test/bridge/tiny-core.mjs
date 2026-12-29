// The smallest core that tests the loader, put together by hand. For any message it sets the fuel to 1, hands over a module,
// and calls its k0 through the table. k0 writes the fuel, as a digit, into the shared memory, inside the answer {"n":0,…}.
// So the answer is only right if memory, fuel, table and compile all work.
const vec = (...items) => [items.length, ...items.flat()], str = s => [s.length, ...Buffer.from(s)];
const leb = n => { const out = []; do { out.push(n & 127 | (n > 127 ? 128 : 0)); n >>= 7; } while (n); return out; };
const s32 = n => { const out = []; for (;;) { const b = n & 127; n >>= 7; if ((n === 0 && !(b & 64)) || (n === -1 && b & 64)) return [...out, b]; out.push(b | 128); } };
const part = (id, body) => [id, ...leb(body.length), ...body], I = 0x7f;
const file = (...parts) => Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, ...parts.flat()]);
const fn = (params, results) => [0x60, ...vec(...params.map(p => [p])), ...vec(...results.map(p => [p]))];
const body = code => [...leb(code.length + 2), 0, ...code, 0x0b], num = n => [0x41, ...s32(n)];

const ANSWER = '{"n":0,"reply":{"say":"done"}}', ANSWER_AT = 1024, MODULE_AT = 2048;
const kernel = file(
  part(1, vec(fn([I, I], [I]))),
  part(2, vec([...str('g'), ...str('memory'), 2, 0, 0], [...str('g'), ...str('fuel'), 3, I, 1], [...str('g'), ...str('lib'), 1, 0x70, 0, 0])),
  part(3, vec([0])),
  part(7, vec([...str('k0'), 0, 0])),
  part(10, vec(body([...num(ANSWER_AT + 5), 0x23, 0, ...num(48), 0x6a, 0x3a, 0, 0, ...num(0)]))));

export const tinyCore = file(
  part(1, vec(fn([I, I, I, I], []), fn([I, I, I], [I]), fn([I], []), fn([I], [I]), fn([I, I], []), fn([I, I], [I]))),
  part(2, vec([...str('host'), ...str('answer'), 0, 0], [...str('host'), ...str('compile'), 0, 1], [...str('host'), ...str('set_fuel'), 0, 2])),
  part(3, vec([3], [4])),
  part(4, vec([0x70, 0, 1])),
  part(5, vec([0, 1])),
  part(7, vec([...str('memory'), 2, 0], [...str('__indirect_function_table'), 1, 0], [...str('gridlet_alloc'), 0, 3], [...str('gridlet_ask'), 0, 4])),
  part(10, vec(
    body(num(8192)),
    body([
      ...num(1), 0x10, 2,
      ...num(0), ...num(0), ...num(MODULE_AT), ...num(kernel.length), ...num(1), 0x10, 1, 0x11, 5, 0, 0x1a,
      ...num(ANSWER_AT), ...num(ANSWER.length), ...num(0), ...num(0), 0x10, 0]))),
  part(11, vec([0, ...num(ANSWER_AT), 0x0b, ...str(ANSWER)], [0, ...num(MODULE_AT), 0x0b, ...leb(kernel.length), ...kernel])));

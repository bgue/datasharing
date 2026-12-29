// A small service for forms, as SPEC 8.3 says one must be: it remembers every key with its answer, and keeps entries once.
// `behave(entry, request)` may give another answer, or 'cut' (no answer), or 'late' (does the work, then loses the answer).
export function makeService(behave = () => undefined) {
  const taken = new Map(), requests = [], service = { taken, requests, behave, entries: () => [...taken.values()].map(x => x.entry) };
  const send = (a, [status, body, headers = {}]) => { a.writeHead(status, { 'content-type': 'application/json', ...headers }); a.end(typeof body === 'string' ? body : JSON.stringify(body ?? {})); };
  service.handle = (q, a) => {
    let text = ''; q.on('data', d => { text += d; }); q.on('end', () => {
      const id = q.headers['idempotency-key'], entry = JSON.parse(text); requests.push({ id, entry, headers: q.headers });
      if (taken.has(id)) return send(a, taken.get(id).answer);
      const other = service.behave(entry, q);
      if (other === 'cut') return q.socket.destroy();
      if (Array.isArray(other) && (other[0] >= 300 || typeof other[1] === 'string')) return send(a, other);
      const answer = Array.isArray(other) ? other : [200, { rows: entry.rows.map(r => ({ id: r.id, values: { status: 'accepted' } })) }];
      taken.set(id, { entry, answer }); // the key and the result together
      if (other === 'late') return q.socket.destroy();
      send(a, answer);
    });
  };
  return service;
}

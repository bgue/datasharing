// Where answers come from. The person chooses one in the preferences; nothing is fetched or sent before that.
// Each: ready(say) gets it ready, and say hears how far it is. write(messages, { grammar, signal }) gives a script.

/** Sizes as WebLLM says: what the graphics memory has to hold. The download is a good deal smaller. */
export const MODELS = [
  { id: 'Qwen2.5-Coder-0.5B-Instruct', name: 'Small', memory: 1.0, note: 'Wrong about half the time in our test' },
  { id: 'Qwen2.5-Coder-1.5B-Instruct', name: 'Medium', memory: 1.7, note: 'Start with this one. Right 69 times out of 80 in our test' },
  { id: 'Qwen2.5-Coder-3B-Instruct', name: 'Large', memory: 2.5, note: 'Right 65 times out of 80 in our test, so no better than Medium' },
];

/** Runs in this browser, with WebLLM in a worker. Nothing that is asked leaves the device. */
export function here(id) {
  let engine = null, full = '';
  return {
    async ready(say) {
      if (engine) return;
      const adapter = await navigator.gpu?.requestAdapter(); if (!adapter) throw Error('This browser can\'t run a model itself. Choose another way in the preferences.');
      const { CreateWebWorkerMLCEngine } = await import('./web-llm.js'); full = `${id}-q4${adapter.features.has('shader-f16') ? 'f16' : 'f32'}_1-MLC`;
      engine = await CreateWebWorkerMLCEngine(new Worker(new URL('./model-worker.js', import.meta.url), { type: 'module' }), full, { initProgressCallback: p => say(p.progress, p.text) });
    },
    async write(messages, { grammar, signal }) {
      const stop = () => { void engine.interruptGenerate(); }; signal?.addEventListener('abort', stop);
      try {
        const r = await engine.chat.completions.create({ messages, temperature: 0, max_tokens: 400, ...(grammar ? { response_format: { type: 'grammar', grammar } } : {}) });
        signal?.throwIfAborted(); return r.choices[0].message.content;
      } finally { signal?.removeEventListener('abort', stop); }
    },
    async forget() { const { deleteModelAllInfoInCache, hasModelInCache } = await import('./web-llm.js'); for (const f of ['f16', 'f32']) { const m = `${id}-q4${f}_1-MLC`; if (await hasModelInCache(m)) await deleteModelAllInfoInCache(m); } },
  };
}

/** A service that speaks as OpenAI's does. Many do, and so do programs such as Ollama and LM Studio on your own computer. */
export function service({ url, model, key }) {
  return {
    async ready() { if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) throw Error('The address must begin with https://.'); if (!model) throw Error('Say which model it should use.'); },
    async write(messages, { signal }) {
      let r; try { r = await fetch(url.replace(/\/+$/, '') + '/chat/completions', { method: 'POST', signal, headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify({ model, messages, temperature: 0, max_tokens: 1000 }) }); }
      catch (e) { if (signal?.aborted) throw e; throw Error('The service can\'t be reached from this page.'); }
      if (!r.ok) throw Error(r.status === 401 ? 'The service doesn\'t accept this key.' : `The service answered with an error (${r.status}).`);
      return (await r.json()).choices?.[0]?.message?.content ?? '';
    },
  };
}

/** Claude, where this page is an artifact on claude.ai. */
export function claude() {
  let ask = null;
  return {
    async ready() { ask ??= await self.claude?.use('sample'); if (!ask) throw Error('Claude can only be asked on claude.ai.'); },
    async write(messages, { signal }) {
      const [{ content: system }, ...rest] = messages;
      try { return (await ask([{ role: 'user', content: `${system}\n\n${rest[0].content}` }, ...rest.slice(1)], { signal, cache: false })).text; }
      catch (e) { if (signal?.aborted) throw e; throw Error(e.code === 'rate_limited' ? 'Claude has had enough questions for now. Try again later.' : e.code === 'not_granted' ? 'Claude wasn\'t allowed to answer.' : e.message ?? 'Claude didn\'t answer.'); }
    },
  };
}

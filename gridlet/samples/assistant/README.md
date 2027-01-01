# Ask the sheet: a sample

A Gridlet with an assistant beside it. You write what you want, see what would change, and say yes or no. It shows what can be built **on** Gridlet. Gridlet itself knows nothing of AI.

```
cd gridlet/samples/assistant
npm install        # WebLLM, for models that run in the browser
npm start          # needs Gridlet built first: node ../../shell/build.mjs
```

## Who answers

Whoever uses it chooses in **Preferences**. Nothing is fetched or sent before that.

| | Goes out | Needs |
|---|---|---|
| A model **in this browser** (WebLLM) | Nothing | WebGPU, and one large download |
| **My own service**, such as Ollama | The request, the columns' names, the first three rows of each sheet | An address that speaks as OpenAI's does |
| **Claude** | The same | Only where the page is an artifact on claude.ai |

## How it works

```mermaid
flowchart LR
  A[Your words] --> B[Model writes a script<br>held to the grammar]
  B --> C[Runs on a hidden copy]
  C -->|it can't run| B
  C --> D[You see what would change]
  D -->|Do it| E[Runs on your sheet<br>one undo]
```

| File | |
|---|---|
| `app/teach.js` | One page about the language, and a grammar made from the sheet's own names |
| `app/assistant.js` | Asks, tries out on a copy, compares |
| `app/models.js` | The ways to get an answer |
| `app/sidebar.js` | The page |

What it asks of Gridlet: `save()`, `run()`, `undo()`, and `createGridlet` with `view: null` for the copy.

## How good are small models?

| Model | Right, out of 100 | Can't run |
|---|---|---|
| Small (Qwen2.5 Coder 0.5B) | 50 | 14 |
| **Medium** (1.5B) | **86** | 0 |
| Large (3B) | 81 | 1 |
| Medium, without the grammar | 73 | 11 |

The lesson was written while trying the small and medium ones, which may be why the large one does no better.

Right means: the sheet ends up as it should, or the answer is the right one. 100 requests are in `score/requests.mjs`. Twenty of them were used to write the lesson, so these numbers come from the other 80, turned into percentages. Measured with the same models in `node-llama-cpp`, not in a browser:

```
node score/run.mjs model.gguf --unseen
```

**The grammar makes a script readable, not right.** Small models also seldom say "I can't": asked to make the headings blue, one put everything in capitals. That is why nothing happens without your yes.

## What it can't do

- Add columns, formulas, colours or charts. Scripts can't do that yet.
- Find its way in columns without names.
- We have not yet seen a model answer inside a browser: here, without a graphics card, the browser gave up. The same models, grammar and page are tested separately.

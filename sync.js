// The player's helper thread (a module Web Worker): long catch-ups run here, never on the audio thread.
// helper.js comes with this file's own ?v=<build>, so a new deploy never mixes with a cached copy.
const loading = import(`./helper.js${new URL(import.meta.url).search}`);
let helper = null;

// Messages run one at a time, in order, each after the one before has finished.
let queue = Promise.resolve();
onmessage = ({ data }) => { queue = queue.then(() => handle(data)); };

async function handle(data) {
  try {
    if (data.type === 'init') {
      const { Helper } = await loading;
      helper = new Helper(data.wasm, data.configs);
      postMessage({ type: 'ready' });
    } else if (data.type === 'job') {
      const began = performance.now();
      const result = helper.run(data.job);
      postMessage({ type: 'done', id: data.id, ...result, tookMs: performance.now() - began });
    }
  } catch (error) {
    postMessage({ type: 'failed', id: data.id, text: String(error?.message ?? error) });
  }
}

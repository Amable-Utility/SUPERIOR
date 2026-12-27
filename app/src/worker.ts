import { startEngine, type Ask } from './engine.ts';

let engine: Promise<Ask>;
addEventListener('message', async (m: MessageEvent<string | [number, string]>) => {
  // The first message says where the core is.
  if (typeof m.data === 'string') {
    engine = startEngine(m.data);
    engine.then(() => postMessage('ready'), e => postMessage({ failed: String(e) }));
    return;
  }
  const [id, question] = m.data;
  postMessage([id, (await engine)(question)]);
});

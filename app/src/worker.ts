import { startEngine, type Ask } from './engine.ts';

let engine: Promise<Ask>;
addEventListener('message', async (m: MessageEvent<ArrayBuffer | [number, string]>) => {
  // The first message is the core itself: a page opened from disk may load files, but its threads may not.
  if (m.data instanceof ArrayBuffer) {
    engine = startEngine(m.data);
    engine.then(() => postMessage('ready'), e => postMessage({ failed: String(e) }));
    return;
  }
  const [id, question] = m.data;
  postMessage([id, (await engine)(question)]);
});

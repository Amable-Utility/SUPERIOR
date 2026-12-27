// Loads the flight core and turns one JSON question into one JSON answer.

interface Exports {
  memory: WebAssembly.Memory;
  room(len: number): number;
  answer(): number;
  answer_at(): number;
}

export type Ask = (question: string) => string;

export async function startEngine(url: string): Promise<Ask> {
  const file = await fetch(url);
  if (!file.ok) throw new Error(`the flight core did not load (${file.status})`);
  // Not instantiateStreaming: that needs a file type the host may not send.
  const { instance } = await WebAssembly.instantiate(await file.arrayBuffer(), {});
  const x = instance.exports as unknown as Exports;
  const write = new TextEncoder(), read = new TextDecoder();
  return question => {
    const bytes = write.encode(question);
    const at = x.room(bytes.length);
    new Uint8Array(x.memory.buffer, at, bytes.length).set(bytes);
    const len = x.answer();
    return read.decode(new Uint8Array(x.memory.buffer, x.answer_at(), len));
  };
}

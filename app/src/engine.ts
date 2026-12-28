// Loads the flight core and turns one JSON question into one JSON answer.

interface Exports {
  memory: WebAssembly.Memory;
  room(len: number): number;
  answer(): number;
  answer_at(): number;
}

export type Ask = (question: string) => string;

/** Not `instantiateStreaming`: that needs a file type the host may not send. */
export async function startEngine(program: ArrayBuffer): Promise<Ask> {
  const { instance } = await WebAssembly.instantiate(program, {});
  const x = instance.exports as unknown as Exports;
  const write = new TextEncoder(), read = new TextDecoder();
  return question => {
    try {
      const bytes = write.encode(question);
      const at = x.room(bytes.length);
      new Uint8Array(x.memory.buffer, at, bytes.length).set(bytes);
      const len = x.answer();
      return read.decode(new Uint8Array(x.memory.buffer, x.answer_at(), len));
    } catch (e) {
      console.error(e);
      return JSON.stringify({ error: 'The flight core stopped. Reload the page to go on. Your rocket is kept.' });
    }
  };
}

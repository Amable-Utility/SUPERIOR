// Measured heights of the real places. Each is loaded when it is first needed.
interface Packed { span_m: number; cells: number; unit_m: number; pad_m: number; heights: string }
const maps = import.meta.glob<Packed>('@assets/terrain/*.json', { import: 'default' });

/** What the core wants to know: the same map with its zlib packing taken off. */
export async function terrain(id: string): Promise<{ span_m: number; cells: number; unit_m: number; pad_m: number; steps: string }> {
  const load = Object.entries(maps).find(([k]) => k.endsWith(`/${id}.json`))?.[1]; if (!load) throw new Error('There is no map of that place.');
  const { span_m, cells, unit_m, pad_m, heights } = await load(), packed = Uint8Array.from(atob(heights), c => c.charCodeAt(0));
  const raw = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  let text = ''; for (let i = 0; i < raw.length; i += 0x8000) text += String.fromCharCode(...raw.subarray(i, i + 0x8000));
  return { span_m, cells, unit_m, pad_m, steps: btoa(text) };
}

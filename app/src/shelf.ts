// The player's own rockets, kept in this browser. One that is about to be replaced is put here by itself.
import type { Build, Design } from './contract.ts';
import { presets, sideItems, toItems } from './kit.ts';
import { farther, missions } from './missions.ts';
import { forSharing, fromPreset, readDesign } from './store.ts';

const KEY = 'superior.shelf.v1', MOST = 40;
export interface Kept { id: string; name: string; at: number; design: Design }

const shape = (b: Build) => JSON.stringify([toItems(b), (b.sides ?? []).map(s => [s.count, sideItems(s)])]);
let ready: Set<string> | null = null;
/** Not one of the ready-made rockets as it comes. */
export function isOwn(d: Design): boolean {
  ready ??= new Set([...presets.map(p => fromPreset(p.id)), farther(), ...missions.map(m => m.design())].map(x => shape(x.build)));
  return d.build.stages.length > 0 && !ready.has(shape(d.build));
}
export function kept(): Kept[] {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Kept[];
    return Array.isArray(all) ? all.flatMap(k => { const design = readDesign(k?.design); return design && typeof k.id === 'string' ? [{ id: k.id, name: design.name, at: Number(k.at) || 0, design }] : []; }) : [];
  } catch { return []; }
}
const write = (all: Kept[]) => { try { localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; } };
export const drop = (id: string) => write(kept().filter(k => k.id !== id));
/** Puts a rocket on the shelf, or brings the one it was opened from up to date. False if there is nothing to keep. */
export function keep(d: Design, now = Date.now()): boolean {
  if (!isOwn(d)) return false;
  const design = structuredClone(forSharing(d)), all = kept(), old = all.find(k => k.id === d.shelf) ?? all.find(k => k.name === d.name && shape(k.design.build) === shape(d.build));
  const id = old?.id ?? now.toString(36) + Math.floor(Math.random() * 1e6).toString(36); design.shelf = id;
  // Many start as "New rocket", so a second one of that name gets a number.
  if (!old) { let name = design.name, n = 1; while (all.some(k => k.name === name)) name = `${design.name} ${++n}`; design.name = name; }
  return write([{ id, name: design.name, at: now, design }, ...all.filter(k => k.id !== id)].slice(0, MOST));
}

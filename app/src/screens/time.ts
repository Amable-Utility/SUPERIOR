// The list with times of day. It only changes the light, not how anything flies, so it is kept apart from the design.
import { h } from '../ui.ts';
import { times } from '../view/light.ts';
import type { TimeOfDay } from '../view/light.ts';
import type { View } from '../view/view.ts';

let made = 0;
export function timePick(view: View): HTMLSelectElement {
  const pick = h('select', { id: `time-of-day-${++made}`, onchange: () => view.setTime(pick.value as TimeOfDay) }, times.map(([id, name]) => h('option', { value: id }, name)));
  pick.value = view.time;
  return pick;
}

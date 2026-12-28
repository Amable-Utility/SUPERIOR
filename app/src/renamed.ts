// Parts, engines, materials and launch sites were renamed. Saved designs from before are read with the new names.
/** New name by a short mark of the old one. */
const now: Record<number, string> = {
  0xcb14e674: 'escape_lantern', 0xcbfb3462: 'capsule_lantern', 0x13786738: 'lantern_instruments', 0x94be0df3: 'lantern_tank_fuel', 0xe534fedd: 'lantern_tank_oxidizer', 0x21f08dc0: 'engine_flint', 0x8916ba98:
  'fins_lantern', 0x7fbe6260: 'escape_meridian', 0x5aa14a0e: 'capsule_meridian', 0x7ac3eaf9: 'service_meridian', 0xad3ec731: 'adapter_meridian_lander', 0xe8120476: 'adapter_meridian', 0x8e757ef1: 'meridian_instruments',
  0xcc6cedbf: 'meridian3_tank_fuel', 0x4ed58c11: 'meridian3_tank_oxidizer', 0x1cdf3cc0: 'engine_cobalt', 0x70fbf006: 'interstage_meridian3', 0xdeee88d2: 'meridian2_tank_fuel', 0x2b1b5bb8: 'meridian2_tank_oxidizer',
  0x7d60bc75: 'engine_cobalt_cluster', 0xf4f41c8d: 'interstage_meridian2', 0xd82839aa: 'meridian1_tank_oxidizer', 0x1db5e717: 'meridian1_intertank', 0x4b8c2f74: 'meridian1_tank_fuel', 0xf6163080: 'engine_basalt_cluster',
  0x1d249c6b: 'fins_meridian', 0x7431bb7b: 'rcs_meridian', 0xb12ab6bd: 'booster_onyx', 0x246c3734: 'boreas_tank_oxidizer', 0x59551276: 'boreas_tank_fuel', 0xdc4b52c1: 'boreas_intertank', 0x4c93cb3f:
  'engine_glacier_cluster', 0xa9bef1d8: 'wing_boreas', 0x6ec64f72: 'capsule_tandem', 0x3099ec37: 'tandem_tank_fuel', 0x3994b729: 'tandem_tank_oxidizer', 0x984eafdb: 'engine_quartz', 0x7027e584: 'engine_topaz', 0xf87777dd:
  'engine_opal', 0x55a6000c: 'stage_garnet', 0x8922276: 'engine_halo', 0xcfb695eb: 'wing_dart', 0xfb091d94: 'adapter_160_200', 0x6500a872: 'adapter_200_320', 0x4e23b3c2: 'adapter_160_320', 0xbffb7aa3: 'adapter_320_390',
  0xc40cca10: 'adapter_320_320', 0xd41e2c61: 'adapter_320_420', 0x7008bed6: 'adapter_420_390', 0xb338656e: 'adapter_320_700', 0x450d4feb: 'adapter_700_880', 0x7eaa63cd: 'adapter_700_390', 0x1487585f: 'lantern', 0x8fe1d5c7:
  'meridian', 0x8945be31: 'tandem', 0x14226d78: 'basalt', 0x9f3fca5d: 'cobalt', 0xd94bdd4f: 'glacier', 0x4ced1ca: 'quartz', 0x1a24b581: 'flint', 0x39150662: 'garnet', 0xcb41525f: 'amber', 0xb82f658e: 'opal', 0xa0b87165:
  'topaz', 0xd23ce036: 'onyx', 0x4c049025: 'halo', 0x8eb49b9: 'carbon_sandwich', 0xe2c20ac9: 'aramid_cord', 0xee5fc9a0: 'kauai', 0x460289b0: 'kauai', 0xf11c02a3: 'alvord', 0xf5b00b85: 'wadi_rum',
  0x48007c62: 'kauai', 0xcaf88e24: 'kauai', 0xfc0d72e8: 'alvord', 0xcb9f3527: 'wadi_rum',
};
function mark(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h; }
/** The same saved text with today's names. The names a player gave are left alone. */
export const renamed = (json: string) => json.replace(/("(?:name|text|title)"\s*:\s*"(?:[^"\\]|\\.)*")|"([a-z][a-z0-9_]*)"/g, (all, own: string | undefined, id: string) => own ? all : `"${now[mark(id)] ?? id}"`);

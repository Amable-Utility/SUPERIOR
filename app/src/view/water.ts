// How water looks: its own colour from what it absorbs and scatters, the bed seen through it, the mirror of the sky on
// a surface of waves, the glitter of the Sun, light through crests and white water. The sea drawn by the sky and the sea
// and ponds drawn by the land of the real places use the same code, so that they meet without a seam.
// Sources are named in docs/GRAPHICS.md, "Water". Only the picture has waves: the flight core knows none.

/** Red, green and blue stand for these wavelengths, nm. */
export const WAVELENGTHS = [610, 550, 465] as const;
/** Absorption of pure water at them, 1/m (Pope and Fry 1997). */
const PURE = [0.2644, 0.0565, 0.0101];
/** Absorption by plant plankton for 1 mg of chlorophyll a in a cubic metre, m2/mg. Rounded from Bricaud et al. 1995. */
const PLANKTON = [0.008, 0.008, 0.030];

/** What is in a water: chlorophyll, mg/m3; dissolved yellow matter's absorption at 440 nm, 1/m; backscatter by particles at 550 nm, 1/m. */
export interface Water { chl: number; yellow: number; particles: number }
export const WATERS = {
  /** Clear open ocean in the subtropical Pacific, off Kauai. */
  ocean: { chl: 0.08, yellow: 0.006, particles: 0.0005 },
  /** Cool coastal water, rich in plankton: the cliff coast. */
  coast: { chl: 1.5, yellow: 0.08, particles: 0.006 },
  /** Warm shelf water with some river matter: the Florida pad. */
  shelf: { chl: 0.8, yellow: 0.05, particles: 0.004 },
  /** A small standing pond: much plankton, peat-brown matter and stirred mud. */
  pond: { chl: 20, yellow: 1.5, particles: 0.03 },
} satisfies Record<string, Water>;

/** Absorption and backscatter, 1/m, red green blue. */
export function optics(w: Water): { a: number[]; bb: number[] } {
  // Yellow matter falls off towards red (Bricaud, Morel and Prieur 1981).
  const a = WAVELENGTHS.map((l, i) => PURE[i]! + PLANKTON[i]! * w.chl ** 0.65 + w.yellow * Math.exp(-0.014 * (l - 440)));
  // Half of what pure sea water scatters goes back (Morel 1974); particles' backscatter as 1/wavelength.
  const bb = WAVELENGTHS.map(l => 0.5 * 0.00288 * (l / 500) ** -4.32 + w.particles * 550 / l);
  return { a, bb };
}
/** Share of the light coming down that comes back up out of deep water, just below the surface (Gordon; Morel and Prieur 1977). */
export const reflectance = (w: Water) => { const { a, bb } = optics(w); return a.map((x, i) => 0.33 * bb[i]! / x); };

const vec = (v: number[]) => `vec3(${v.map(x => x.toFixed(5)).join(', ')})`;
const kinds = [WATERS.ocean, WATERS.coast, WATERS.shelf].map(optics), pond = optics(WATERS.pond);

/** Uses the sky's noise, air and light, so it goes after them in the shader. */
export const waterGlsl = /* glsl */`
const vec3 WA[3] = vec3[3](${kinds.map(k => vec(k.a)).join(', ')});
const vec3 WB[3] = vec3[3](${kinds.map(k => vec(k.bb)).join(', ')});
// The four corners of a square of noise at once: much cheaper than one by one.
vec4 corners_(vec2 i) {
  vec4 a = fract((i.x + vec4(0.0, 1.0, 0.0, 1.0)) * .1031), b = fract((i.y + vec4(0.0, 0.0, 1.0, 1.0)) * .1030);
  vec4 d = a * (b + 33.33) + b * (a + 33.33) + a * (a + 33.33);
  return fract((a + b + 2.0 * d) * (a + d));
}
float noise2_(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  vec4 h = corners_(i);
  return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}
/* The light of the clear sky from the way r, seen from the sea: the same scattering as the sky's, in one step. */
vec3 skyward_(vec3 r, vec3 up) {
  float mu = max(dot(r, up), .0), cs = dot(r, uSun), muS = dot(up, uSun);
  vec3 br = BR * HR, all_ = br + BM * HM;
  vec3 c = SUN * (sunlight(1500.0, muS) * (br * .0597 * (1.0 + cs * cs) + BM * HM * phaseM(cs)) + br * .045 * smoothstep(-.1, .2, muS)) * (1.0 - exp(-all_ * airmass(mu))) / all_;
  return c;
}
/* Fresnel's share for water, index 1.34: all of it at a graze, 2% straight down (Schlick's form). */
float fresnel_(float c) { return .021 + .979 * pow(1.0 - clamp(c, 0.0, 1.0), 5.0); }

/* Depth of the reef shelf off the real island by the distance from shore, m. Invented: there is no measured depth.
 * A shallow flat some 150 m wide with sand channels, then down to the deep. */
float shelf_(float s, vec2 p) {
  float out_ = smoothstep(120.0, 800.0, s);
  return max(s, 0.0) / 75.0 * (.45 + 1.1 * noise2_(p / 90.0 + 11.0)) + 70.0 * out_ * out_ + max(s - 800.0, 0.0) * .5;
}
/* Value noise and its slopes in one go: x the value, yz how it rises. */
vec3 noised_(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec4 h = corners_(i); float k = h.x - h.y - h.z + h.w;
  return vec3(h.x + (h.y - h.x) * u.x + (h.z - h.x) * u.y + k * u.x * u.y, du * (h.yz - h.x + k * u.yx));
}
// The wind waves: length m, and way off the wind, rad.
const float WL[10] = float[10](37.0, 23.0, 14.3, 9.1, 5.7, 3.55, 2.23, 1.39, .83, .49);
const float WO[10] = float[10](.10, -.55, .62, -.25, .85, -.75, .33, -1.0, .70, -.40);
float wh_ = 0.0;   // how high the drawn wave stands here, m
/* Slopes of the waves at p. A swell of two long trains, and wind waves as layers of noise, each drawn out along its
 * crests and running at the speed of deep water waves of its length, so that nothing repeats. Waves too small for the
 * picture here are left out, and their share of the slopes' spread stays in 'rough_', which the shine is worked out with. */
vec2 waves_(vec2 p, vec2 view, float dy, float foot, float mss, vec2 wind, vec2 swell, out float rough_) {
  wh_ = 0.0; rough_ = mss;
  vec2 slope = vec2(0.0);
  float squeeze = 1.0 / max(dy * dy, 4e-4) - 1.0;
  if (foot > 30.0) return slope;
  float bend = uOct > 3 ? noise2_(p / 61.0) : .5, group_ = uOct > 3 ? noise2_(p / 23.0 - uTime * .09) : .5;
  for (int i = 0; i < 2; i++) {
    float L = i == 0 ? 113.0 : 67.0, k = 6.2831853 / L, steep = i == 0 ? .028 : .020;
    vec2 way = i == 0 ? swell : normalize(swell + wind * .45);
    float ca = dot(way, view), dot2 = foot * foot * (1.0 + ca * ca * squeeze), keep = clamp((L * L / dot2 - 10.0) / 40.0, 0.0, 1.0);
    if (keep <= 0.0) continue;
    // Deep water: the square of the turning rate is g times the wave number.
    float ph = k * dot(way, p) - sqrt(9.81 * k) * uTime + (bend - .5) * (i == 0 ? 5.0 : 9.0);
    slope += way * steep * keep * cos(ph);
    rough_ -= steep * steep * .5 * keep * keep;
  }
  for (int i = 0; i < 10; i++) {
    float L = WL[i];
    // The lengths fall: once one is too small for the picture, so are all after it.
    if (i >= uOct + 4 || L * L < 10.0 * foot * foot) break;
    float c = cos(WO[i]), s = sin(WO[i]); vec2 way = vec2(wind.x * c - wind.y * s, wind.x * s + wind.y * c), across = vec2(-way.y, way.x);
    // A dot of the picture is stretched along the way of looking.
    float ca = dot(way, view), dot2 = foot * foot * (1.0 + ca * ca * squeeze), keep = clamp((L * L / dot2 - 10.0) / 40.0, 0.0, 1.0);
    if (keep <= 0.0) continue;
    // Waves come in groups, each length in its own places.
    float steep = sqrt(mss * .11), env = .45 + 1.1 * abs(fract(group_ * 1.6 + float(i) * .37) - .5) * 2.0;
    float speed = sqrt(9.81 * L / 6.2831853);
    vec2 at = vec2((dot(p, way) - speed * uTime) / (L * .5), dot(p, across) / (L * 1.15)) + float(i) * 17.3;
    vec3 v = noised_(at);
    slope += (way * v.y + across * v.z * (.5 / 1.15)) * (1.7 * steep * env * keep);
    wh_ += (v.x - .5) * steep * env * keep * L * .6;
    rough_ -= steep * steep * .5 * keep * keep;
  }
  rough_ = max(rough_, mss * .45);
  return slope;
}

/**
 * The radiance of sea water seen along d. kind: 0 open ocean, 1 cool coast, 2 warm shelf. depth: of the bed, m. tone:
 * the bed's light and dark. white: foam of surf, 0 to 1. sunny, blue: light of Sun and sky here. high_: seen from far up.
 */
vec3 sea_(vec3 p, vec3 up, vec3 d, float t, int kind, float depth, float tone, float white, float speed, vec3 sunny, vec3 blue, float high_) {
  float foot = t * uPix, dy = max(dot(-d, up), 0.0), muS = dot(up, uSun);
  vec2 view = normalize(d.xz + vec2(1e-5));
  // Which way the wind and the swell travel: trade wind to the west-south-west off Kauai, swell from the north.
  vec2 wind = kind == 0 ? vec2(-.94, .34) : kind == 1 ? vec2(-.86, -.51) : vec2(-.98, -.2);
  vec2 swell = kind == 0 ? vec2(.17, .985) : vec2(-1.0, 0.0);
  // Gusts: the wind is stronger in long patches, which darken and roughen the water.
  float patch_ = .5;
  if (foot < 400.0) patch_ = mix(noise2_(vec2(dot(p.xz, wind) / 2100.0, dot(p.xz, vec2(-wind.y, wind.x)) / 620.0) + uTime * .004) * .65 + noise2_(p.xz / 230.0 - wind * uTime * .02) * .35 * (1.0 - smoothstep(20.0, 90.0, foot)) + .17 * smoothstep(20.0, 90.0, foot), .5, smoothstep(100.0, 400.0, foot));
  speed *= .45 + 1.1 * smoothstep(.2, .8, patch_);
  // Spread of the slopes with the wind (Cox and Munk 1954).
  float mss = .003 + .00512 * speed, rough_;
  vec2 slope = waves_(p.xz, view, dy, foot, mss, wind, swell, rough_);
  vec3 n = normalize(up - vec3(slope.x, 0.0, slope.y));
  float sigma = sqrt(rough_ * .5), cv = dot(-d, n);
  // A facet turned from the eye is hidden behind the one before it.
  if (cv < .02) { n = normalize(n - d * (.02 - cv)); cv = .02; }
  // Mean Fresnel share over the slopes that cannot be seen one by one (Bruneton, Neyret and Holzschuch 2010).
  float F = .021 + .979 * pow(1.0 - cv, 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5));
  // At a graze the facets seen are those tilted towards the eye, so the sea mirrors sky from well above the horizon.
  float tan_ = cv / sqrt(max(1.0 - cv * cv, 1e-4)), lean = sigma * sigma / (tan_ + .8 * sigma);
  vec3 r = reflect(d, n) + up * (2.0 * lean);
  r = normalize(r + up * max(.03 - dot(r, up), 0.0));
  vec3 mirror = skyward_(r, up);
  // Glitter: the share of facets that send the Sun to the eye (Cox and Munk; Torrance and Sparrow's form).
  vec3 glint = vec3(0.0);
  if (!uAll && muS > -.02) {
    vec3 h = normalize(uSun - d); float ch = max(dot(h, n), .05), s2 = rough_ + 6e-5;
    float D = exp(-(1.0 - ch * ch) / (ch * ch * s2)) / (3.1416 * s2 * ch * ch * ch * ch);
    glint = sunny * fresnel_(dot(h, uSun)) * D / (4.0 * max(max(cv, dy), sigma * .9));
  }

  // Under the surface. Light bends at it (Snell, index 1.34), so both ways through the water are fairly steep.
  float cs_ = sqrt(1.0 - (1.0 - muS * muS) / 1.7956), cv_ = sqrt(1.0 - (1.0 - cv * cv) / 1.7956);
  // Off the cliffs the rich water by the shore gives way to the clearer, bluer water of the open sea.
  float out_ = kind == 1 ? .8 * smoothstep(6.0, 45.0, depth) : 0.0;
  vec3 a = mix(WA[kind], WA[0], out_), bb = mix(WB[kind], WB[0], out_), deep = .33 * bb / a * 3.1416 / 3.6;
  vec3 body = deep;
  if (depth < 60.0) {
    // The bed lies where the bent ray meets it: it shifts against the surface as the eye moves.
    vec2 at = p.xz + view * depth * sqrt(max(1.0 - cv_ * cv_, 0.0)) / cv_ + slope * depth * .25;
    float far1 = smoothstep(3.0, 14.0, foot), far2 = smoothstep(.6, 3.0, foot);
    float big = mix(noise2_(at / 47.0) * .65 + noise2_(at / 13.0 + 5.0) * .35, .5, far1), small_ = far2 < 1.0 ? mix(noise2_(at / 2.3), .5, far2) : .5;
    // Pale sand, and darker reef or rock in patches (rounded from reef spectra, Hochberg et al. 2003).
    vec3 sand = vec3(.36, .29, .18), rock = kind == 1 ? vec3(.06, .06, .035) : vec3(.12, .10, .055);
    float stony = smoothstep(.40, .70, big + (small_ - .5) * .35) * (kind == 2 ? .35 : 1.0) * smoothstep(.15, 1.2, depth);
    vec3 bed = mix(sand, rock, stony) * (.8 + .4 * small_) * tone;
    // Two ways through the water, down and up, by Beer and Lambert (as Maritorena, Morel and Gentili 1994).
    vec3 through = exp(-(a + bb) * depth * (1.0 / cs_ + 1.0 / cv_));
    body = deep * (1.0 - through) + bed * through;
  }
  // What gets down through the surface and up out again (the 0.54 is the passage out, 0.98 / 1.34 squared).
  vec3 down_ = sunny * max(muS, 0.0) * (1.0 - fresnel_(muS)) + blue * .94;
  vec3 col = body * down_ * .546 / 3.1416 * (1.0 - F) / .979;
  // Sunlight through the thin tops of waves, strongest looking towards a low Sun. An approximation of our own.
  if (uOct > 3 && wh_ > 0.0) {
    float toward = max(dot(view, normalize(uSun.xz + vec2(1e-5))), 0.0); toward *= toward * toward;
    col += sunny * exp(-a * 4.0) * bb / (a + bb) * smoothstep(.15, .9, wh_) * clamp(dot(slope, view) * 5.0, 0.0, 1.0) * (.03 + .3 * toward * (1.0 - .7 * max(muS, 0.0))) * (1.0 - F) * smoothstep(-.02, .1, muS);
  }
  col += mirror * F + glint * (1.0 - .6 * high_);

  // Whitecaps cover a share of the sea that grows fast with the wind (Monahan and O'Muircheartaigh 1980).
  float share = 3.84e-6 * pow(speed, 3.41), cap = share * .4;
  float close = 1.0 - smoothstep(.5, 2.5, foot);
  if (close > 0.0 && uOct > 3) {
    vec2 q = p.xz - wind * uTime * 2.5; q = vec2(dot(q, wind), dot(q, vec2(-wind.y, wind.x)));
    // Where a high wave stands in a gusty patch, torn into flecks.
    float here = 0.0;
    if (wh_ > .1) here = smoothstep(.93 - speed * .022, 1.02 - speed * .022, noise2_(vec2(q.x / 3.5, q.y / 8.0)) * .7 + noise2_(q / 17.0) * .3) * smoothstep(.1, .45, wh_);
    if (here > 0.0) here *= smoothstep(.42, .72, noise2_(q / .35) * .55 + noise2_(q / 1.3 + 3.0) * .45);
    cap = mix(cap, here * .75, close);
  }
  float foam = clamp(max(white, cap), 0.0, 1.0);
  if (foam > 0.0) col = mix(col, vec3(.55) * (sunny * max(muS, 0.0) + blue) / 3.1416, foam);
  return col;
}

/** A still, murky pond: its mud through a little water, and the sky in it. depth m, 0 at the edge. */
vec3 pond_(vec3 p, vec3 up, vec3 d, float t, float depth, vec3 sunny, vec3 blue) {
  float muS = dot(up, uSun), k = 1.0 - smoothstep(.05, .5, t * uPix);
  vec2 slope = k > 0.0 ? (vec2(noise2_(p.xz / 1.3 + uTime * vec2(.21, .09)), noise2_(p.zx / 1.3 - uTime * vec2(.07, .18))) - .5) * .035 * k * smoothstep(.35, .65, noise2_(p.xz / 9.0 + uTime * .05)) : vec2(0.0);
  vec3 n = normalize(up - vec3(slope.x, 0.0, slope.y));
  float cv = max(dot(-d, n), .02), F = fresnel_(cv);
  vec3 r = reflect(d, n); r = normalize(r + up * max(.02 - dot(r, up), 0.0));
  vec3 a = ${vec(pond.a)}, bb = ${vec(pond.bb)};
  float cv_ = sqrt(1.0 - (1.0 - cv * cv) / 1.7956);
  vec3 through = exp(-(a + bb) * depth * (1.0 + 1.0 / cv_));
  vec3 body = mix(.33 * bb / a * 3.1416 / 3.6, vec3(.10, .072, .04), through);
  vec3 h = normalize(uSun - d); float ch = max(dot(h, n), .05), s2 = .00018;
  float D = exp(-(1.0 - ch * ch) / (ch * ch * s2)) / (3.1416 * s2 * ch * ch * ch * ch);
  // The ripples of still air are tiny, so the Sun in it stays nearly a disc.
  return body * (sunny * max(muS, 0.0) + blue) * .546 / 3.1416 * (1.0 - F) + skyward_(r, up) * F + sunny * fresnel_(dot(h, uSun)) * D / (4.0 * max(cv, .1));
}
`;

/**
 * The photo's half of the morph into a session (viewTransition.ts, morphIntoSession): a log
 * card's thumbnail is warped into the first image of the session's photo cube, and the cube
 * grows out of where it lands.
 *
 * A fixed WebGL canvas above the page carries the photo from the thumbnail's rect to the cube's
 * front face, and the carrying is done by a displacement map: a field of simplex noise, seeded
 * per click, that stands still on the page while the photo passes through it. The field sets
 * every point's own clock, so the photo does not leave as a rectangle: parts of it run ahead and
 * parts are held back, and it is drawn out between the two places like a liquid and gathers
 * again at the face. The same field pulls at the picture inside that shape and parts its
 * colours, by an amount that is zero at both ends: the first frame is the thumbnail as it sat in
 * the card, and the last is the photo as it sits on the face (see FRAGMENT).
 *
 * A photo whose depth is known (scripts/depth-maps.mjs estimates it with Depth Anything 3, and
 * the card names the map in data-morph-depth) crosses as a cloud of points instead: each point
 * stands off the page by how near the camera that part of the photo was, so the scene in the
 * photo is, for the length of the journey, a thing with a front and a back (see CLOUD_VERTEX).
 * Without a map, or where a vertex shader cannot read a texture, the picture is warped as above.
 *
 * The same rule as the title's flight: this may never cost navigation time.
 *
 * - Everything a morph needs is made ahead of the click. The context and program at idle
 *   (warmImageMorph; the program is drawn with once there, so no driver builds it lazily in a
 *   click). The thumbnail's texture, and the canvas's pixels at the thumbnail's size, when a
 *   pointer or the keyboard first shows interest in a card. A click then creates and resizes
 *   nothing and waits for nothing: if the texture is not there yet the overlay simply appears
 *   when it is, and if the session commits first there is no overlay at all.
 * - While the session renders, the overlay is up and still: one frame is drawn on the click and
 *   none after it, because the main thread is the navigation's until the session commits. The
 *   photo stays lit as the page recedes around it, and takes off in the session's first frame.
 * - A session's first 200ms are its heaviest on the main thread, which is where a canvas is
 *   drawn. The morph keeps its own clock, which a late frame advances by no more than
 *   MAX_STEP_MS: when the page is busy the photo slows with it rather than jump ahead.
 * - In flight the canvas covers the two places and what lies between them, at a pixel ratio
 *   capped by area (FLIGHT_PIXELS); at rest it is the size of the photo. It takes no pointer
 *   events, and after landing it runs no frame and
 *   is 1x1 and transparent. The context and program are kept: a second morph must not pay for
 *   them again, and idle they cost that 1x1 buffer. Textures are not: every one is deleted when
 *   a morph ends, and a card that was readied and then left alone gives its own back after
 *   COOL_MS.
 * - Anything missing (WebGL, the context mid-flight, a cube, the face's image in time) ends in
 *   abortImageMorph(): the canvas goes, and the cube arrives as on a plain navigation.
 */

/**
 * Device pixels per CSS pixel the canvas is drawn at, at most: while the photo travels (it is
 * moving and warped, and this is where a phone's GPU is spent), and while it stands still at
 * either end, where it must pass for the page's own picture
 */
const MAX_DPR = { travel: 2, still: 3 } as const
/**
 * The overlay comes up over the thumbnail in this long (ms), three or four frames, rather than
 * in one: its picture is the thumbnail's to within a device pixel and a filter's rounding, and
 * a fade between two such pictures cannot be seen where a cut between them sometimes can. The
 * page behind starts to recede only once it is up (viewTransition.ts).
 */
export const TAKEOVER_MS = 50
/** a card readied by a pointer and then left alone gives its texture and pixels back after this (ms) */
const COOL_MS = 8000
/** the overlay closes again this far outside such a thing (CSS px): a soft edge, no more, since what shows there is the receded page */
const UNDER_SOFT_PX = 1.5
/** and closes over what it was open for in this long (ms), once the photo is on its way */
const UNDER_CLOSE_MS = 110
/** longest side of a texture, in texels: photos larger than this are scaled down to it */
const MAX_TEXTURE = 2048
/** CSS px around the photo that the canvas allows for its drawn-out edge */
const MARGIN = 40
/** around a cloud, as a fraction of its larger end's longer side: it stands off the page, and turns */
const CLOUD_MARGIN = 0.3
/** a cloud's cells along the longer side of what it shows of the photo, and the most a grid may be across */
const CLOUD_CELLS = 200
const GRID_MAX = 224
/** the most pixels the canvas has in flight: its pixel ratio comes down to fit a long journey */
const FLIGHT_PIXELS = 2_400_000
/** how long the photo's journey takes, by distance (ms): long enough for the field to be seen at work */
const TRAVEL_MS = { min: 600, max: 780, perPx: 0.2, from: 200 } as const
/** how many times larger (as a length) the photo must arrive for the field to work on it gently, and fully */
const FORCE = { from: 1, full: 2.2 } as const
/** a frame, however late, moves the journey on by no more than this (ms) */
const MAX_STEP_MS = 64
/** the canvas's box in flight is rounded out to this (CSS px), so a cube still settling does not resize it every frame */
const BOX_STEP = 24
/** the face's image must be ready this long after the session commits, or the cube arrives plainly */
const DEST_BUDGET_MS = 350
/** and decoded on the face itself this long after the photo arrives there */
const LAND_BUDGET_MS = 250
/** the canvas fades off the real cube over this, as the cube starts to turn */
const HANDOFF_MS = 90
const VERTEX = `
attribute vec2 a_corner;
uniform vec2 u_box;
varying vec2 v_at;
void main() {
	v_at = a_corner * u_box;
	gl_Position = vec4(a_corner.x * 2.0 - 1.0, 1.0 - a_corner.y * 2.0, 0.0, 1.0);
}`

/*
 * The fragment shader. Everything is in CSS px of the canvas's box as it stands on screen
 * (u_box), whatever the canvas's own resolution.
 *
 * flow is the displacement map: 3D simplex noise (the third axis is time, so the field drifts)
 * warped by itself and carrying a finer octave, at a random offset per click. It is a field of
 * the page, in units of the taller end's height (u_unit), not of the photo: the photo moves
 * through it. How hard it works is u_force: a photo that arrives no larger than it left is large
 * on the page for its whole journey, and is handled gently (the CALM constants); one that grows
 * from a small thumbnail gets the field in full.
 *
 * It displaces three things.
 *
 * - Time. Every point of the page has its own clock, `local`: the journey's progress u_p, set
 *   back by a slower field (STAGGER) and run ahead towards the face (LEAD). The photo's rect,
 *   corners and crop are all taken at that clock, so each point sees the photo at a slightly
 *   different moment of its journey from u_rectA to u_rectB. Where the clocks run ahead the
 *   photo is already further on, where they lag it has not yet left: it is drawn out into
 *   tongues and necks along the way, and they close up as the last clocks come in. At u_p = 0
 *   every clock reads 0 and at 1 every clock reads 1, whatever the noise.
 * - The picture. Inside that shape the photo is looked up along flow, by PULL at the height of
 *   each point's own journey (swell: a sine in, its square out, so it comes to rest rather than
 *   stops), and its red and blue are parted along the same direction by PART, as inks out of
 *   register.
 * - The edge: a rounded rect (per-corner radii: a card's photo has only some of its corners
 *   rounded) pushed by flow, by EDGE.
 *
 * The photo is addressed in its own normalized space, shared by both textures (they are the same
 * photograph, possibly two files of it): u_winA is the part of the photo the thumbnail showed
 * and u_winB the part the cube's face shows, so the crop travels from one to the other and each
 * end is exactly its own crop.
 *
 * u_bevel shapes the picture into the cube's face over the last stretch. Head-on, that face is
 * not flat to its edge: within its corner radius the photo bends away round a bevel
 * (BoxCarousel's rounded box), so it is foreshortened there and shaded in steps, and the last
 * of the radius belongs to the neighbouring side. bevel() is that geometry: for a point at
 * fraction t of the radius out from the flat middle, the surface has turned asin(t), the photo
 * is tan of that far along, and the shade is BoxCarousel's 0.6 * turn^1.5, by 15-degree facet.
 * What the neighbouring sides show in that last rim (their own photos, the caps' colour) is
 * stood in for by the caps' colour, u_rim.
 *
 * u_over are up to three boxes in front of the thumbnail in its card (the vintage tag across its
 * edge, the tape on its corner, the liquor strip at its foot). The overlay is above the whole
 * page, so it would cover them at a stroke; instead it is open there (u_under = 1) for as long
 * as it stands on the card, and they recede with the page they belong to.
 *
 * Colours are never converted: texels and output are both sRGB-encoded, as the page's are, and
 * the output is premultiplied for the compositor.
 */
const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_at;
uniform vec4 u_rectA;
uniform vec4 u_rectB;
uniform vec4 u_radiiA;
uniform vec4 u_radiiB;
uniform vec4 u_winA;
uniform vec4 u_winB;
uniform float u_p;
uniform float u_unit;
uniform float u_force;
uniform float u_bevel;
uniform vec3 u_rim;
uniform float u_sharp;
uniform vec4 u_over[3];
uniform vec3 u_overRadius;
uniform float u_under;
uniform float u_time;
uniform float u_lod;
uniform vec3 u_seed;
uniform sampler2D u_src;
uniform sampler2D u_dst;

// (of each pair, the CALM value is for a photo that does not grow: see u_force)
// the displacement field: cells across the taller end's height, and how much of a finer octave rides on it
const float FIELD = 1.2;
const float FINE = 0.3;
// the clocks: cells of the slower field that sets them back, how far apart they run (as a
// fraction of the journey), and how far the points nearer the face run ahead
const float CLOCKS = 0.9;
const float STAGGER = 0.28;
const float LEAD = 0.15;
const float CALM_CLOCKS = 0.6;
const float CALM_STAGGER = 0.16;
const float CALM_LEAD = 0.08;
// a clock's own easing: how soon it is away, and how long it takes coming to rest
const float LIFT = 1.3;
const float SETTLE = 2.6;
// at the height of the journey: the pull on the picture and the parting of its colours (as
// fractions of the photo's height), and the push on its edge (CSS px)
const float PULL = 0.2;
const float CALM_PULL = 0.12;
const float PART = 0.012;
const float EDGE = 22.0;

vec3 gradient(vec3 cell) {
	cell = vec3(
		dot(cell, vec3(127.1, 311.7, 74.7)),
		dot(cell, vec3(269.5, 183.3, 246.1)),
		dot(cell, vec3(113.5, 271.9, 124.6)));
	return 2.0 * fract(sin(cell) * 43758.5453) - 1.0;
}

float simplex(vec3 p) {
	vec3 base = floor(p + (p.x + p.y + p.z) / 3.0);
	vec3 d0 = p - base + (base.x + base.y + base.z) / 6.0;
	vec3 above = step(d0.yzx, d0.xyz);
	vec3 below = 1.0 - above;
	vec3 o1 = min(above.xyz, below.zxy);
	vec3 o2 = max(above.xyz, below.zxy);
	vec3 d1 = d0 - o1 + 1.0 / 6.0;
	vec3 d2 = d0 - o2 + 1.0 / 3.0;
	vec3 d3 = d0 - 0.5;
	vec4 falloff = max(0.6 - vec4(dot(d0, d0), dot(d1, d1), dot(d2, d2), dot(d3, d3)), 0.0);
	falloff *= falloff;
	falloff *= falloff;
	vec4 along = vec4(
		dot(gradient(base), d0),
		dot(gradient(base + o1), d1),
		dot(gradient(base + o2), d2),
		dot(gradient(base + 1.0), d3));
	return dot(falloff * along, vec4(52.0));
}

float roundedRect(vec2 p, vec2 halfSize, vec4 radii) {
	float r = p.x < 0.0 ? (p.y < 0.0 ? radii.x : radii.w) : (p.y < 0.0 ? radii.y : radii.z);
	vec2 d = abs(p) - halfSize + r;
	return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - r;
}

vec2 bevel(float t) {
	const float EIGHTH = 0.7853982;
	const float FACETS = 3.0;
	float turned = asin(min(t, 0.7071068));
	float facet = t > 0.7071068 ? acos(min(t, 1.0)) : turned;
	float turn = (floor(min(facet / EIGHTH * FACETS, FACETS - 0.001)) + 0.5) / FACETS;
	return vec2(tan(turned), t > 0.0 ? turn : 0.0);
}

void main() {
	// how hard the field works: gently on a photo that arrives no larger than it left (it is
	// large on the page for the whole journey, and a little goes a long way), fully on one that grows
	float stagger = mix(CALM_STAGGER, STAGGER, u_force);
	float lead = mix(CALM_LEAD, LEAD, u_force);
	float clocks = mix(CALM_CLOCKS, CLOCKS, u_force);
	float pullBy = mix(CALM_PULL, PULL, u_force);

	// the field lives on the page, not on the photo: the photo passes through it
	vec2 s = v_at / u_unit;
	vec3 at = vec3(s * FIELD + u_seed.xy, u_time * 0.4 + u_seed.z);
	vec2 w1 = vec2(simplex(at), simplex(at + vec3(17.3, -9.1, 4.7)));
	vec3 at2 = vec3((at.xy + 0.4 * w1) * 2.3, at.z * 1.5 + 9.0);
	vec2 w2 = vec2(simplex(at2), simplex(at2 + vec3(-5.2, 13.7, 2.9)));
	vec2 flow = w1 + FINE * w2;

	// every point of the page keeps its own clock: set back by a slower field, and by how far
	// short of the destination it lies
	vec2 cA = u_rectA.xy + 0.5 * u_rectA.zw;
	vec2 cB = u_rectB.xy + 0.5 * u_rectB.zw;
	vec2 axis = cB - cA;
	float along = clamp(dot(v_at - cA, axis) / max(dot(axis, axis), 1.0), 0.0, 1.0);
	float lag = 0.5 + 0.5 * simplex(vec3(s * clocks + u_seed.yx * 1.7 + 0.25 * w1, u_time * 0.2 + u_seed.z));
	float local = clamp(u_p * (1.0 + stagger) - stagger * lag + lead * along * 4.0 * u_p * (1.0 - u_p), 0.0, 1.0);
	// away at once, and a long while coming to rest
	float e = 1.0 - pow(1.0 - pow(local, LIFT), SETTLE);
	float swell = sin(3.14159265 * e);
	swell *= mix(1.0, swell, step(0.5, e));

	vec4 rect = mix(u_rectA, u_rectB, e);
	vec4 radii = mix(u_radiiA, u_radiiB, e);
	vec2 halfSize = 0.5 * rect.zw;
	vec2 c = v_at - (rect.xy + halfSize);
	vec2 q = (v_at - rect.xy) / rect.zw;

	float shade = 1.0;
	float rim = 0.0;
	if (u_bevel > 0.0) {
		float r = radii.x;
		vec2 middle = halfSize - r;
		vec2 t = clamp((abs(c) - middle) / r, 0.0, 1.0);
		vec2 bx = bevel(t.x);
		vec2 by = bevel(t.y);
		vec2 bent = sign(c) * (min(abs(c), middle) + r * vec2(bx.x, by.x));
		q = mix(q, (bent + halfSize) / rect.zw, u_bevel);
		shade = 1.0 - 0.6 * pow(min(1.0, length(vec2(bx.y, by.y))), 1.5) * u_bevel;
		rim = 0.85 * u_bevel * max(step(0.7071068, t.x), step(0.7071068, t.y));
	}

	float aspect = rect.z / rect.w;
	vec2 pull = flow * pullBy * swell * vec2(1.0 / aspect, 1.0);
	vec2 part = flow * PART * swell * vec2(1.0 / aspect, 1.0);
	vec4 window = mix(u_winA, u_winB, e);
	vec2 uv = q + pull;
	vec3 source = vec3(
		texture2D(u_src, window.xy + (uv + part) * window.zw, u_lod).r,
		texture2D(u_src, window.xy + uv * window.zw, u_lod).g,
		texture2D(u_src, window.xy + (uv - part) * window.zw, u_lod).b);
	vec3 destination = vec3(
		texture2D(u_dst, window.xy + (uv + part) * window.zw, u_lod).r,
		texture2D(u_dst, window.xy + uv * window.zw, u_lod).g,
		texture2D(u_dst, window.xy + (uv - part) * window.zw, u_lod).b);
	vec3 color = mix(source, destination, e);
	color = shade * mix(color, u_rim, rim);

	vec2 edge = c + flow * EDGE * swell;
	float alpha = clamp(0.5 - roundedRect(edge, halfSize, radii) * u_sharp, 0.0, 1.0);
	if (u_under > 0.0) {
		float open = 0.0;
		for (int i = 0; i < 3; i++) {
			vec4 o = u_over[i];
			float away = roundedRect(v_at - (o.xy + 0.5 * o.zw), 0.5 * o.zw, vec4(u_overRadius[i]));
			open = max(open, o.z > 0.0 ? 1.0 - smoothstep(0.0, ${UNDER_SOFT_PX.toFixed(1)}, away) : 0.0);
		}
		alpha *= 1.0 - open * u_under;
	}
	gl_FragColor = vec4(color * alpha, alpha);
}`

/*
 * The cloud: the same journey for a photo whose depth is known (public/depth, made by
 * scripts/depth-maps.mjs), drawn as points instead of a warped picture.
 *
 * The photo is cut into square cells (CLOUD_CELLS along its longer side) over all of it that
 * either end shows (u_winU), one point to a cell. Lying flat, a point is its cell: a square tile
 * of the photo, and the tiles close up into the picture, which is how the journey begins and
 * ends on exactly what the page shows. Off the page a tile becomes a round dot of its cell's
 * colour, standing in front of the page or behind it by how near the camera that part of the
 * photo was, and the whole stands up as a relief of the scene: seen in perspective, banking into
 * its way, so that what was in front crosses what was behind.
 *
 * The field of noise is the one the warped picture uses, met here by points instead of pixels.
 * It sets each point's clock (with the depth: what was nearest the camera leaves first, and the
 * background streams after it), pulls the point about in all three directions, and each point
 * stands a little off the grid by a number of its own, so the cloud is a cloud and not a mesh.
 *
 * - Where the depth breaks (the edge of something in front of something else) a map can only
 *   guess, and the points there would hang between the two as a skirt: they are taken away
 *   while the photo is off the page (SKIRT).
 * - The two ends crop the photo differently. A point only one end shows grows in, or shrinks
 *   out, on the way; it is never half-clear, since a half-clear point would still hide what is
 *   behind it (the points are depth-tested, not sorted).
 * - Each end's outline (its rounded corners, and at the face its bevel, as in FRAGMENT) is cut
 *   out of the tiles while the photo lies at that end.
 */
const CLOUD_VERTEX = `
precision highp float;
attribute vec2 a_cell;
uniform vec2 u_box;
uniform vec2 u_grid;
uniform vec4 u_winU;
uniform vec4 u_winA;
uniform vec4 u_winB;
uniform vec4 u_rectA;
uniform vec4 u_rectB;
uniform float u_p;
uniform float u_unit;
uniform float u_ratio;
uniform float u_time;
uniform vec3 u_seed;
uniform sampler2D u_depth;
varying vec2 v_uv;
varying float v_e;
varying float v_swell;
varying float v_near;
varying float v_open;

// the field the points pass through: cells across the taller end's height
const float FIELD = 1.1;
// the clocks: cells of the slower field that sets them back, how far apart that sets them (as a
// fraction of the journey), and how far behind the furthest point from the camera runs
const float CLOCKS = 0.8;
const float STAGGER = 0.22;
const float DEEP = 0.14;
// a clock's own easing: how soon it is away, and how long it takes coming to rest (evener
// than the warped picture's: the cloud is worth its time in the air)
const float LIFT = 1.6;
const float SETTLE = 1.9;
// at the height of the journey: how far the photo's depth stands off the page and how far the
// field pulls a point (fractions of the taller end's height), how far it stands off the grid
// (cells), and how far the whole banks into its way and rolls about it (radians)
const float RELIEF = 0.7;
const float PULL = 0.1;
const float JITTER = 0.7;
const float TILT = 0.3;
const float SPIN = 0.12;
// the eye's distance from the page, in the same heights
const float FOCAL = 2.4;
// what is left of a large tile as a dot, and how much of a point on a break in the depth is taken away
const float DOT = 0.66;
const float SKIRT = 1.0;

vec3 gradient(vec3 cell) {
	cell = vec3(
		dot(cell, vec3(127.1, 311.7, 74.7)),
		dot(cell, vec3(269.5, 183.3, 246.1)),
		dot(cell, vec3(113.5, 271.9, 124.6)));
	return 2.0 * fract(sin(cell) * 43758.5453) - 1.0;
}

float simplex(vec3 p) {
	vec3 base = floor(p + (p.x + p.y + p.z) / 3.0);
	vec3 d0 = p - base + (base.x + base.y + base.z) / 6.0;
	vec3 above = step(d0.yzx, d0.xyz);
	vec3 below = 1.0 - above;
	vec3 o1 = min(above.xyz, below.zxy);
	vec3 o2 = max(above.xyz, below.zxy);
	vec3 d1 = d0 - o1 + 1.0 / 6.0;
	vec3 d2 = d0 - o2 + 1.0 / 3.0;
	vec3 d3 = d0 - 0.5;
	vec4 falloff = max(0.6 - vec4(dot(d0, d0), dot(d1, d1), dot(d2, d2), dot(d3, d3)), 0.0);
	falloff *= falloff;
	falloff *= falloff;
	vec4 along = vec4(
		dot(gradient(base), d0),
		dot(gradient(base + o1), d1),
		dot(gradient(base + o2), d2),
		dot(gradient(base + 1.0), d3));
	return dot(falloff * along, vec4(52.0));
}

void main() {
	// (the buffer of cells is as wide as a grid may be: a narrower grid leaves the rest out)
	if (a_cell.x >= u_grid.x) {
		gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
		gl_PointSize = 0.0;
		return;
	}
	// this point's place in the photo, and how near the camera the photo was there
	vec2 uv = u_winU.xy + (a_cell + 0.5) / u_grid * u_winU.zw;
	float near = texture2DLod(u_depth, uv, 0.0).r;
	// where the depth breaks (the edge of something in front of something else) the map can only
	// guess, and a point there would hang between the two: how steep it is here, 0..1
	vec2 step2 = 1.5 * u_winU.zw / u_grid;
	float steep = abs(texture2DLod(u_depth, uv + vec2(step2.x, 0.0), 0.0).r - texture2DLod(u_depth, uv - vec2(step2.x, 0.0), 0.0).r)
		+ abs(texture2DLod(u_depth, uv + vec2(0.0, step2.y), 0.0).r - texture2DLod(u_depth, uv - vec2(0.0, step2.y), 0.0).r);
	// and a number of its own, to stand a little off the grid by
	vec2 own = fract(sin(vec2(dot(a_cell, vec2(12.9898, 78.233)), dot(a_cell, vec2(39.3468, 11.135)))) * 43758.5453) - 0.5;

	// where it stands at each end, flat on the page
	vec2 posA = u_rectA.xy + (uv - u_winA.xy) / u_winA.zw * u_rectA.zw;
	vec2 posB = u_rectB.xy + (uv - u_winB.xy) / u_winB.zw * u_rectB.zw;
	vec2 cA = u_rectA.xy + 0.5 * u_rectA.zw;
	vec2 cB = u_rectB.xy + 0.5 * u_rectB.zw;

	// the field stands on the page; the point meets it where the journey has it by now
	float along = u_p * u_p * (3.0 - 2.0 * u_p);
	vec2 s = mix(posA, posB, along) / u_unit;
	vec3 at = vec3(s * FIELD + u_seed.xy, u_time * 0.4 + u_seed.z);
	vec3 flow = vec3(simplex(at), simplex(at + vec3(17.3, -9.1, 4.7)), simplex(at + vec3(-31.7, 12.4, 8.3)));

	// its own clock: set back by a slower field, and by how far from the camera it was
	float lag = 0.5 + 0.5 * simplex(vec3(s * CLOCKS + u_seed.yx * 1.7, u_time * 0.2 + u_seed.z));
	float local = clamp(u_p * (1.0 + STAGGER + DEEP) - STAGGER * lag - DEEP * (1.0 - near), 0.0, 1.0);
	float e = 1.0 - pow(1.0 - pow(local, LIFT), SETTLE);
	float swell = sin(3.14159265 * e);
	swell *= mix(1.0, swell, step(0.5, e));

	// the photo as a relief, standing off the page by its depth, about its own middle
	vec2 centre = mix(cA, cB, e);
	vec3 rel = vec3(mix(posA, posB, e) - centre, (near - 0.5) * RELIEF * u_unit * swell);
	rel += flow * PULL * u_unit * swell * vec3(1.0, 1.0, 0.6) * mix(0.5, 1.0, near);
	float cellPx = mix(u_winU.z / u_grid.x / u_winA.z * u_rectA.z, u_winU.z / u_grid.x / u_winB.z * u_rectB.z, e);
	rel.xy += own * JITTER * cellPx * swell;

	// it banks into the journey: turned about the axis square to its way, and a little about its way
	vec2 way = normalize(cB - cA + vec2(0.0001, 0.0));
	float tilt = TILT * swell;
	float spin = SPIN * swell;
	float forward = dot(rel.xy, way);
	float across = dot(rel.xy, vec2(-way.y, way.x));
	float z = rel.z;
	float f2 = forward * cos(tilt) + z * sin(tilt);
	z = -forward * sin(tilt) + z * cos(tilt);
	float a2 = across * cos(spin) - z * sin(spin);
	z = across * sin(spin) + z * cos(spin);
	rel = vec3(way * f2 + vec2(-way.y, way.x) * a2, z);

	// seen from in front of the page
	float focal = FOCAL * u_unit;
	float scale = focal / max(focal - rel.z, focal * 0.2);
	vec2 screen = centre + rel.xy * scale;

	vec2 cellUV = u_winU.zw / u_grid;
	float sizeA = cellUV.x / u_winA.z * u_rectA.z;
	float sizeB = cellUV.x / u_winB.z * u_rectB.z;
	float full = mix(sizeA, sizeB, e) * scale;
	// a small tile is left nearly whole (shrunk, a cloud of them would only go dark); a large one becomes a dot
	float size = full * mix(1.0, mix(0.88, DOT, smoothstep(1.5, 4.0, full * u_ratio)), swell) * (1.0 - SKIRT * smoothstep(0.12, 0.4, steep) * min(1.0, swell * 3.0));

	// The two ends crop the photo differently. A point only one of them shows is not faded (a
	// half-clear point would still hide what is behind it): it grows in on the way, or shrinks out.
	vec2 qA = (uv - u_winA.xy) / u_winA.zw;
	vec2 qB = (uv - u_winB.xy) / u_winB.zw;
	float inA = step(0.0, qA.x) * step(qA.x, 1.0) * step(0.0, qA.y) * step(qA.y, 1.0);
	float inB = step(0.0, qB.x) * step(qB.x, 1.0) * step(0.0, qB.y) * step(qB.y, 1.0);
	// (from the far side of it first, or last: by its distance outside the other end's crop, so
	// the strip that one end alone shows melts away from its outer edge rather than all at once)
	float outsideA = max(max(-qA.x, qA.x - 1.0), max(-qA.y, qA.y - 1.0));
	float outsideB = max(max(-qB.x, qB.x - 1.0), max(-qB.y, qB.y - 1.0));
	float leaves = 1.0 - smoothstep(0.1, 0.75, e * (1.0 + min(outsideB * 3.0, 1.0)));
	float arrives = smoothstep(0.1, 0.7, e - min(outsideA * 1.5, 0.3));
	size *= inA * inB + inA * (1.0 - inB) * leaves + (1.0 - inA) * inB * arrives;

	gl_Position = vec4(screen.x / u_box.x * 2.0 - 1.0, 1.0 - screen.y / u_box.y * 2.0, clamp(-rel.z / (u_unit * 2.0), -0.99, 0.99), 1.0);
	gl_PointSize = size > 0.0 ? (size + 1.0 / u_ratio) * u_ratio : 0.0;
	if (size <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
	v_uv = uv;
	v_e = e;
	v_swell = swell;
	v_near = near;
	v_open = size / (size + 1.0 / u_ratio);
}`

const CLOUD_FRAGMENT = `
precision highp float;
uniform vec2 u_grid;
uniform vec4 u_winU;
uniform vec4 u_winA;
uniform vec4 u_winB;
uniform vec4 u_rectA;
uniform vec4 u_rectB;
uniform vec4 u_radiiA;
uniform vec4 u_radiiB;
uniform float u_bevel;
uniform vec3 u_rim;
uniform float u_ratio;
uniform float u_lod;
uniform sampler2D u_src;
uniform sampler2D u_dst;
varying vec2 v_uv;
varying float v_e;
varying float v_swell;
varying float v_near;
varying float v_open;

// off the page: how dark the furthest points go, and how much brighter the dots are for the gaps between them
const float FOG = 0.85;
const float GAIN = 1.2;

float roundedRect(vec2 p, vec2 halfSize, vec4 radii) {
	float r = p.x < 0.0 ? (p.y < 0.0 ? radii.x : radii.w) : (p.y < 0.0 ? radii.y : radii.z);
	vec2 d = abs(p) - halfSize + r;
	return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - r;
}

vec2 bevel(float t) {
	const float EIGHTH = 0.7853982;
	const float FACETS = 3.0;
	float turned = asin(min(t, 0.7071068));
	float facet = t > 0.7071068 ? acos(min(t, 1.0)) : turned;
	float turn = (floor(min(facet / EIGHTH * FACETS, FACETS - 0.001)) + 0.5) / FACETS;
	return vec2(tan(turned), t > 0.0 ? turn : 0.0);
}

void main() {
	// A point is a tile of the photo while it lies flat (the tiles close up into the picture),
	// and a round dot of one colour once it is off the page.
	vec2 c = gl_PointCoord - 0.5;
	float round = min(1.0, v_swell * 2.5);
	float edge = mix(max(abs(c.x), abs(c.y)), length(c), round);
	if (edge > 0.5) discard;
	vec2 cellUV = u_winU.zw / u_grid;
	vec2 uv = v_uv + c / v_open * cellUV * (1.0 - round);

	// its place in each end's rect, for that end's shape
	vec2 qA = (uv - u_winA.xy) / u_winA.zw;
	vec2 qB = (uv - u_winB.xy) / u_winB.zw;
	float inA = clamp(0.5 - roundedRect((qA - 0.5) * u_rectA.zw, 0.5 * u_rectA.zw, u_radiiA) * u_ratio, 0.0, 1.0);
	float inB = clamp(0.5 - roundedRect((qB - 0.5) * u_rectB.zw, 0.5 * u_rectB.zw, u_radiiB) * u_ratio, 0.0, 1.0);
	// each end's own outline holds only while the photo lies at that end
	float alpha = mix(inA, 1.0, smoothstep(0.0, 0.08, v_e)) * mix(1.0, inB, smoothstep(0.92, 1.0, v_e));
	if (alpha < 0.004) discard;

	float shade = 1.0;
	float rim = 0.0;
	if (u_bevel > 0.0) {
		float r = u_radiiB.x;
		vec2 halfSize = 0.5 * u_rectB.zw;
		vec2 p = (qB - 0.5) * u_rectB.zw;
		vec2 middle = halfSize - r;
		vec2 t = clamp((abs(p) - middle) / r, 0.0, 1.0);
		vec2 bx = bevel(t.x);
		vec2 by = bevel(t.y);
		vec2 bent = sign(p) * (min(abs(p), middle) + r * vec2(bx.x, by.x));
		uv = mix(uv, u_winB.xy + (bent + halfSize) / u_rectB.zw * u_winB.zw, u_bevel);
		shade = 1.0 - 0.6 * pow(min(1.0, length(vec2(bx.y, by.y))), 1.5) * u_bevel;
		rim = 0.85 * u_bevel * max(step(0.7071068, t.x), step(0.7071068, t.y));
	}
	vec3 color = mix(texture2D(u_src, uv, u_lod * round).rgb, texture2D(u_dst, uv, u_lod * round).rgb, v_e);
	// what was further from the camera falls back into the page's dark while it is off the page
	color *= mix(1.0, mix(FOG, 1.0, v_near) * GAIN, v_swell);
	color = shade * mix(color, u_rim, rim);
	gl_FragColor = vec4(color * alpha, alpha);
}`

const UNIFORMS = [
	"u_box",
	"u_rectA",
	"u_rectB",
	"u_radiiA",
	"u_radiiB",
	"u_winA",
	"u_winB",
	"u_p",
	"u_unit",
	"u_force",
	"u_bevel",
	"u_rim",
	"u_sharp",
	"u_over",
	"u_overRadius",
	"u_under",
	"u_time",
	"u_lod",
	"u_seed",
	"u_src",
	"u_dst",
] as const

const CLOUD_UNIFORMS = [
	"u_box",
	"u_grid",
	"u_winU",
	"u_winA",
	"u_winB",
	"u_rectA",
	"u_rectB",
	"u_radiiA",
	"u_radiiB",
	"u_p",
	"u_unit",
	"u_ratio",
	"u_time",
	"u_seed",
	"u_bevel",
	"u_rim",
	"u_lod",
	"u_src",
	"u_dst",
	"u_depth",
] as const

type GL = WebGLRenderingContext | WebGL2RenderingContext
type Box = { x: number; y: number; w: number; h: number }
type Radii = [number, number, number, number]
/** A photo as it shows somewhere: its rect, the part of the photo inside it, its corners. */
type Showing = { rect: Box; window: [number, number, number, number]; radii: Radii }
/** A photo on the GPU: its file (key), that file's size in px, and whether it is uploaded yet. */
type Texture = {
	key: string
	w: number
	h: number
	texture: WebGLTexture
	ready: boolean
	failed: boolean
	/** how near the camera each part of the photo was (public/depth), when the card names such a map */
	depth: { texture: WebGLTexture; ready: boolean } | null
}
type Window = Showing["window"]
/** The program that draws a photo as a cloud of points, and the cells its points are. */
type Cloud = {
	program: WebGLProgram
	uniforms: Record<(typeof CLOUD_UNIFORMS)[number], WebGLUniformLocation | null>
	cells: WebGLBuffer
}

/** What the photo cube hands the morph (SessionCarousel). */
export type MorphCube = {
	/** the cube's shell, holding the flat front cell ([data-cube-flat="1"]) */
	root: HTMLElement
	/** the photo has landed, this frame: show the cube and let it grow out */
	land: () => void
	/** there will be no landing: show the cube as a plain navigation does */
	abort: () => void
}

type Stage = {
	canvas: HTMLCanvasElement
	gl: GL
	program: WebGLProgram
	corners: WebGLBuffer
	/** null where a vertex shader cannot read a texture, or the program would not build */
	cloud: Cloud | null
	uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>
}

type Morph = {
	seed: [number, number, number]
	source: Showing
	/** what stands in front of the thumbnail in its card: boxes (viewport CSS px) and their radii */
	inFront: { rect: Box; radius: number }[]
	sourceTexture: Texture
	/** the overlay is on screen (the thumbnail's texture was ready) since this time */
	shownAt: number | null
	cube: MorphCube | null
	committedAt: number | null
	destinationTexture: Texture | null
	/** the face's own <img> has decoded its photo: what lands will be there to land on */
	faceDecoded: boolean | null
	/** the canvas's box in flight, as it was last placed */
	flownBox: Box | null
	/**
	 * the photo crosses as a cloud of points (its depth is known): the grid of cells, the part of
	 * the photo they cover (all that either end shows), and a cell's size in the texture's texels
	 */
	cloud: { grid: [number, number]; window: Window; texels: number } | null
	/** the photo arrived at this time and is holding there for the face's own image to decode */
	heldAt: number | null
	/** the colour of the cube's caps, which is what shows at the very rim of its face head-on */
	rim: [number, number, number]
	/** the journey: how long it takes, how far its own clock has run (ms), and the last frame's time */
	flight: { ms: number; clock: number; last: number } | null
	frame: number
	over: boolean
}

let stage: Stage | null = null
/** WebGL was tried and is not to be had: no morphs */
let unavailable = false
let warming = false
let morph: Morph | null = null
/** the last thumbnail a pointer showed interest in, uploaded ahead of the click */
let hovered: Texture | null = null
let handoffTimer = 0
let coolTimer = 0

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches
const pixelRatio = (state: keyof typeof MAX_DPR) => Math.min(window.devicePixelRatio || 1, MAX_DPR[state])

function createStage(): Stage | null {
	const canvas = document.createElement("canvas")
	// styled here, not in a stylesheet: it is first needed on the page being left. Above the
	// page, its panels and the title's flying copy (transitions.css: the title crosses behind
	// the photo, and is found standing where the photo has left), and never a target.
	// It is in the page from here on, 1x1 and fully transparent when idle, and is shown and
	// put away by opacity alone: a layer that comes into being on a click has the browser work
	// out the page's layers again there and then (measured: the session committed about 5 ms
	// later for it). data-session-image-morph says where it is: idle, up, or landed.
	canvas.dataset.sessionImageMorph = "idle"
	canvas.style.cssText =
		"position:fixed;left:0;top:0;width:1px;height:1px;z-index:101;pointer-events:none;opacity:0;" +
		"will-change:opacity"
	canvas.setAttribute("aria-hidden", "true")
	canvas.width = canvas.height = 1
	const options: WebGLContextAttributes = {
		alpha: true,
		premultipliedAlpha: true,
		antialias: false,
		// (for the cloud alone: its points are depth-tested)
		depth: true,
		stencil: false,
	}
	const gl2 = canvas.getContext("webgl2", options)
	const gl: GL | null = gl2 ?? canvas.getContext("webgl", options)
	if (!gl) return null

	const compile = (type: number, source: string) => {
		const shader = gl.createShader(type)
		if (!shader) return null
		gl.shaderSource(shader, source)
		gl.compileShader(shader)
		return shader
	}
	const vertex = compile(gl.VERTEX_SHADER, VERTEX)
	const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT)
	const program = gl.createProgram()
	if (!vertex || !fragment || !program) return null
	gl.attachShader(program, vertex)
	gl.attachShader(program, fragment)
	gl.bindAttribLocation(program, 0, "a_corner")
	gl.linkProgram(program)
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
	gl.useProgram(program)

	const corners = gl.createBuffer()
	if (!corners) return null
	gl.bindBuffer(gl.ARRAY_BUFFER, corners)
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
	// (both programs take their one attribute at 0: see the bindAttribLocation calls)
	gl.enableVertexAttribArray(0)
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

	gl.disable(gl.DEPTH_TEST)
	gl.enable(gl.BLEND)
	gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
	gl.clearColor(0, 0, 0, 0)

	const uniforms = Object.fromEntries(
		UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])
	) as Stage["uniforms"]
	gl.uniform1i(uniforms.u_src, 0)
	gl.uniform1i(uniforms.u_dst, 1)

	// Draw once, now, into the 1x1 buffer. A driver may put off building the program until its
	// first draw (ANGLE's Direct3D back end does): that belongs here, at idle, not in a click.
	const blank = gl.createTexture()
	for (const unit of [gl.TEXTURE0, gl.TEXTURE1]) {
		gl.activeTexture(unit)
		gl.bindTexture(gl.TEXTURE_2D, blank)
	}
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
	gl.uniform2f(uniforms.u_box, 1, 1)
	gl.uniform4f(uniforms.u_rectA, 0, 0, 1, 1)
	gl.uniform4f(uniforms.u_rectB, 0, 0, 1, 1)
	gl.uniform1f(uniforms.u_unit, 1)
	gl.uniform4f(uniforms.u_winA, 0, 0, 1, 1)
	gl.uniform4f(uniforms.u_winB, 0, 0, 1, 1)
	gl.uniform1f(uniforms.u_sharp, 1)
	gl.uniform1f(uniforms.u_bevel, 1)
	gl.uniform1f(uniforms.u_under, 1)
	gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

	// The cloud's program, where a vertex shader can read a texture (the depth). Built and drawn
	// with once here too, for the same reason.
	let cloud: Cloud | null = null
	const cloudVertex = gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) > 0 ? compile(gl.VERTEX_SHADER, CLOUD_VERTEX) : null
	const cloudFragment = cloudVertex && compile(gl.FRAGMENT_SHADER, CLOUD_FRAGMENT)
	const cloudProgram = cloudFragment && gl.createProgram()
	const cells = cloudProgram && gl.createBuffer()
	if (cloudVertex && cloudFragment && cloudProgram && cells) {
		gl.attachShader(cloudProgram, cloudVertex)
		gl.attachShader(cloudProgram, cloudFragment)
		gl.bindAttribLocation(cloudProgram, 0, "a_cell")
		gl.linkProgram(cloudProgram)
		if (gl.getProgramParameter(cloudProgram, gl.LINK_STATUS)) {
			const at = new Float32Array(GRID_MAX * GRID_MAX * 2)
			for (let j = 0; j < GRID_MAX; j++)
				for (let i = 0; i < GRID_MAX; i++) {
					at[(j * GRID_MAX + i) * 2] = i
					at[(j * GRID_MAX + i) * 2 + 1] = j
				}
			gl.bindBuffer(gl.ARRAY_BUFFER, cells)
			gl.bufferData(gl.ARRAY_BUFFER, at, gl.STATIC_DRAW)
			gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
			gl.useProgram(cloudProgram)
			const cloudUniforms = Object.fromEntries(
				CLOUD_UNIFORMS.map((name) => [name, gl.getUniformLocation(cloudProgram, name)])
			) as Cloud["uniforms"]
			gl.uniform1i(cloudUniforms.u_src, 0)
			gl.uniform1i(cloudUniforms.u_dst, 1)
			gl.uniform1i(cloudUniforms.u_depth, 2)
			gl.activeTexture(gl.TEXTURE2)
			gl.bindTexture(gl.TEXTURE_2D, blank)
			gl.uniform2f(cloudUniforms.u_box, 1, 1)
			gl.uniform2f(cloudUniforms.u_grid, 1, 1)
			for (const name of ["u_winU", "u_winA", "u_winB", "u_rectA", "u_rectB"] as const)
				gl.uniform4f(cloudUniforms[name], 0, 0, 1, 1)
			gl.uniform1f(cloudUniforms.u_unit, 1)
			gl.uniform1f(cloudUniforms.u_ratio, 1)
			gl.uniform1f(cloudUniforms.u_bevel, 1)
			gl.drawArrays(gl.POINTS, 0, 1)
			cloud = { program: cloudProgram, uniforms: cloudUniforms, cells }
		}
	}
	gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
	gl.deleteTexture(blank)

	// a lost context takes any morph in flight with it; the next one starts again from nothing
	canvas.addEventListener("webglcontextlost", () => {
		if (stage?.canvas !== canvas) return
		stage = null
		hovered = null
		abortImageMorph()
		canvas.remove()
	})
	document.body.appendChild(canvas)
	return { canvas, gl, uniforms, program, corners, cloud }
}

function ensureStage(): Stage | null {
	if (stage || unavailable) return stage
	try {
		stage = createStage()
	} catch {
		stage = null
	}
	if (!stage) unavailable = true
	return stage
}

function dropTexture(entry: Texture | null) {
	if (!entry || entry === hovered || entry === morph?.sourceTexture) return
	entry.failed = true
	stage?.gl.deleteTexture(entry.texture)
	if (entry.depth) stage?.gl.deleteTexture(entry.depth.texture)
}

/**
 * The depth map a card names for its photo (data-morph-depth on the photo's frame), as a texture:
 * a small greyscale image, white nearest the camera. Fetched and decoded off the click, like the
 * photo; a journey that starts before it is ready, or without one, is the warped picture.
 */
function depthOf(current: Stage, img: HTMLImageElement, dropped: () => boolean): Texture["depth"] {
	const url = current.cloud && img.closest<HTMLElement>("[data-morph-photo]")?.dataset.morphDepth
	if (!url) return null
	const { gl } = current
	const texture = gl.createTexture()
	if (!texture) return null
	const depth = { texture, ready: false }
	const map = new Image()
	map.decoding = "async"
	map.src = url
	map.decode().then(
		() => {
			if (dropped() || stage !== current) return
			gl.bindTexture(gl.TEXTURE_2D, texture)
			gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0)
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, map)
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
			depth.ready = true
		},
		() => {}
	)
	return depth
}

/**
 * The photo an <img> shows, as a texture: a bitmap of it (made asynchronously), then uploaded,
 * which is the one synchronous step.
 *
 * At its full size, sampled bilinearly without mipmaps, because that is how the page itself
 * draws these photos (the card's thumbnail and the cube's cells are both composited layers):
 * measured against the page's own pixels, the full-size texture differs by 0.3 / 255 on
 * average, a texture pre-scaled to the drawn size or a mipmapped one by 3 to 5.
 */
function textureOf(img: HTMLImageElement): Texture | null {
	const current = ensureStage()
	const key = img.currentSrc || img.src
	if (!current || !key || !img.naturalWidth) return null
	if (hovered && hovered.key === key && !hovered.failed) return hovered
	const { gl } = current
	const texture = gl.createTexture()
	if (!texture) return null
	const entry: Texture = {
		key,
		w: img.naturalWidth,
		h: img.naturalHeight,
		texture,
		ready: false,
		failed: false,
		depth: depthOf(current, img, () => entry.failed),
	}
	const scale = Math.min(1, MAX_TEXTURE / Math.max(img.naturalWidth, img.naturalHeight))
	const loading =
		scale < 1
			? createImageBitmap(img, {
					resizeWidth: Math.round(img.naturalWidth * scale),
					resizeHeight: Math.round(img.naturalHeight * scale),
					resizeQuality: "high",
			  })
			: createImageBitmap(img)
	loading.then(
		(bitmap) => {
			if (entry.failed || stage !== current) return bitmap.close()
			gl.bindTexture(gl.TEXTURE_2D, texture)
			gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0)
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
			// Smaller copies of the photo too, where they can be had (WebGL 2 makes them at any
			// size): pulled about in flight, the photo is sampled far more coarsely in places than
			// its full size allows without shimmering. At rest they are not used (u_lod).
			const mips = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext
			if (mips) gl.generateMipmap(gl.TEXTURE_2D)
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
			bitmap.close()
			entry.ready = true
		},
		() => {
			entry.failed = true
		}
	)
	return entry
}

/**
 * Get ready for a morph ahead of any click: the context and program (once), and, given a
 * card's thumbnail, its texture. Call it from idle time or from a pointer's first interest.
 */
export function warmImageMorph(img?: HTMLImageElement | null) {
	if (typeof document === "undefined" || unavailable || reducedMotion()) return
	if (!stage) {
		if (img) {
			ensureStage()
			if (stage) warmImageMorph(img)
			return
		}
		if (warming) return
		warming = true
		const make = () => {
			warming = false
			ensureStage()
		}
		if ("requestIdleCallback" in window) window.requestIdleCallback(make, { timeout: 2000 })
		else setTimeout(make, 300)
		return
	}
	if (!img || !img.complete || !img.naturalWidth || morph) return
	const key = img.currentSrc || img.src
	if (hovered?.key !== key || hovered.failed) {
		const previous = hovered
		hovered = null
		dropTexture(previous)
		hovered = textureOf(img)
	}
	// The canvas gets this thumbnail's size now as well (unseen): resizing one reallocates its
	// buffer, 2 to 3 ms that would otherwise fall inside the click.
	const frame = img.closest<HTMLElement>("[data-morph-photo]")
	if (frame && stage && !handoffTimer) place(stage, around(showingInCard(frame, img).rect, "still"), "still")
	window.clearTimeout(coolTimer)
	coolTimer = window.setTimeout(cool, COOL_MS)
}

/** Nothing came of the last pointer's interest: give its texture and the canvas's pixels back. */
function cool() {
	if (morph || handoffTimer) return
	const previous = hovered
	hovered = null
	dropTexture(previous)
	clearStage()
}

/**
 * A box with each edge on the nearest device pixel, as the page's own painting puts it. (Nearly:
 * measured against the page, this is exact on a whole-pixel layout and can be one device pixel
 * out on a fractional one, a phone's, where the browser rounds layer by layer. The overlay is
 * faded in over TAKEOVER_MS so that neither that nor a difference in filtering can show.)
 */
function snapped(box: Box): Box {
	const ratio = window.devicePixelRatio || 1
	const x = Math.round(box.x * ratio) / ratio
	const y = Math.round(box.y * ratio) / ratio
	return {
		x,
		y,
		w: Math.round((box.x + box.w) * ratio) / ratio - x,
		h: Math.round((box.y + box.h) * ratio) / ratio - y,
	}
}

/** How a photo of `size` px, object-fit: cover in `shown`, shows through `clip`: the visible part of it. */
function coverWindow(size: { w: number; h: number }, shown: Box, clip: Box): Showing["window"] {
	const cover = Math.max(shown.w / size.w, shown.h / size.h)
	const w = size.w * cover
	const h = size.h * cover
	const x = shown.x + (shown.w - w) / 2
	const y = shown.y + (shown.h - h) / 2
	return [(clip.x - x) / w, (clip.y - y) / h, clip.w / w, clip.h / h]
}

/** The thumbnail as it sits in its card: the photo's box inside its clipping frame. */
function showingInCard(frame: HTMLElement, img: HTMLImageElement): Showing {
	const outer = frame.getBoundingClientRect()
	// the page paints boxes on whole device pixels: so must their stand-in
	const rect = snapped({
		x: outer.left + frame.clientLeft,
		y: outer.top + frame.clientTop,
		w: frame.clientWidth,
		h: frame.clientHeight,
	})
	const imgRect = img.getBoundingClientRect()
	const shown = snapped({ x: imgRect.left, y: imgRect.top, w: imgRect.width, h: imgRect.height })
	// the card clips the photo's outer corners round: which of the frame's corners are those?
	const card = frame.closest("a") ?? frame
	const cardRect = card.getBoundingClientRect()
	const style = getComputedStyle(card)
	const near = (a: number, b: number) => Math.abs(a - b) < 1.5
	const atLeft = near(rect.x, cardRect.left)
	const atRight = near(rect.x + rect.w, cardRect.right)
	const atTop = near(rect.y, cardRect.top)
	const atBottom = near(rect.y + rect.h, cardRect.bottom)
	return {
		rect,
		window: coverWindow({ w: img.naturalWidth, h: img.naturalHeight }, shown, rect),
		radii: [
			atTop && atLeft ? parseFloat(style.borderTopLeftRadius) || 0 : 0,
			atTop && atRight ? parseFloat(style.borderTopRightRadius) || 0 : 0,
			atBottom && atRight ? parseFloat(style.borderBottomRightRadius) || 0 : 0,
			atBottom && atLeft ? parseFloat(style.borderBottomLeftRadius) || 0 : 0,
		],
	}
}

/**
 * The cube's front face as it stands head-on, and its image. The face is tiled (BoxCarousel):
 * its flat middle cell gives the scale the page draws it at, and the cell's own offsets give
 * the whole face around it and the radius of its rounded edge.
 *
 * The face's <img> is new, and a new <img> learns its photo's size in a task of its own, which a
 * session's first, busy moments can hold up for hundreds of ms. When it is the file the morph
 * already has as a texture (`known`), that file's size is known without waiting for it.
 */
function showingOnCube(
	root: HTMLElement,
	known: Texture
): { showing: Showing; img: HTMLImageElement; same: boolean } | null {
	const cell = root.querySelector<HTMLElement>('[data-cube-flat="1"]')
	const slice = cell?.firstElementChild
	const img = slice?.querySelector("img")
	if (!cell || !(slice instanceof HTMLElement) || !img) return null
	const same = (img.currentSrc || img.src) === known.key
	const size = img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : same ? known : null
	if (!size) return null
	const cellRect = cell.getBoundingClientRect()
	const scale = cellRect.width / (parseFloat(cell.style.width) || cellRect.width)
	const inset = -parseFloat(slice.style.left) || 0
	const rect: Box = {
		x: cellRect.left - inset * scale,
		y: cellRect.top + (parseFloat(slice.style.top) || 0) * scale,
		w: (parseFloat(slice.style.width) || 0) * scale,
		h: (parseFloat(slice.style.height) || 0) * scale,
	}
	if (rect.w < 1 || rect.h < 1) return null
	const radius = inset * scale
	return {
		showing: { rect, window: coverWindow(size, rect, rect), radii: [radius, radius, radius, radius] },
		img,
		same,
	}
}

/** What the card draws in front of its photo ([data-morph-over]), where it overlaps it. */
function inFrontOf(frame: HTMLElement, photo: Box): Morph["inFront"] {
	const card = frame.closest("article") ?? frame.closest("a") ?? frame
	const over: Morph["inFront"] = []
	for (const element of card.querySelectorAll<HTMLElement>("[data-morph-over]")) {
		const r = element.getBoundingClientRect()
		const pad = Number(element.dataset.morphOver) || 0
		const rect = { x: r.left - pad, y: r.top - pad, w: r.width + 2 * pad, h: r.height + 2 * pad }
		if (
			rect.w < 0.5 ||
			rect.h < 0.5 ||
			rect.x > photo.x + photo.w ||
			rect.x + rect.w < photo.x ||
			rect.y > photo.y + photo.h ||
			rect.y + rect.h < photo.y
		)
			continue
		over.push({ rect, radius: parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0 })
		if (over.length === 3) break
	}
	return over
}

/**
 * The canvas's box for a photo standing at `rect`: the rect and its margin, on whole device
 * pixels, so that a canvas pixel is a screen pixel wherever the canvas is not being flown.
 */
const around = (rect: Box, state: keyof typeof MAX_DPR): Box => {
	const ratio = pixelRatio(state)
	const x = Math.floor((rect.x - MARGIN) * ratio) / ratio
	const y = Math.floor((rect.y - MARGIN) * ratio) / ratio
	return {
		x,
		y,
		w: Math.ceil((rect.x + rect.w + MARGIN - x) * ratio) / ratio,
		h: Math.ceil((rect.y + rect.h + MARGIN - y) * ratio) / ratio,
	}
}

/**
 * The canvas's box for a journey between two rects: both, their margins and what lies between,
 * rounded out to BOX_STEP and kept to the viewport (the canvas is fixed there).
 */
const across = (from: Box, to: Box, margin: number = MARGIN): Box => {
	const out = (value: number, up: boolean) => (up ? Math.ceil(value / BOX_STEP) : Math.floor(value / BOX_STEP)) * BOX_STEP
	const x = Math.max(0, out(Math.min(from.x, to.x) - margin, false))
	const y = Math.max(0, out(Math.min(from.y, to.y) - margin, false))
	const right = Math.min(window.innerWidth, out(Math.max(from.x + from.w, to.x + to.w) + margin, true))
	const bottom = Math.min(window.innerHeight, out(Math.max(from.y + from.h, to.y + to.h) + margin, true))
	return { x, y, w: Math.max(1, right - x), h: Math.max(1, bottom - y) }
}

/** The pixel ratio a journey's box is drawn at: the travelling cap, or less to keep to FLIGHT_PIXELS. */
const flightRatio = (box: Box) => Math.min(pixelRatio("travel"), Math.sqrt(FLIGHT_PIXELS / (box.w * box.h)))

/** Put the canvas's box on the page (CSS px), drawn at a pixel ratio: a state's, or one given. */
function place(current: Stage, box: Box, at: keyof typeof MAX_DPR | number) {
	const ratio = typeof at === "number" ? at : pixelRatio(at)
	const { canvas, gl } = current
	const width = Math.max(1, Math.round(box.w * ratio))
	const height = Math.max(1, Math.round(box.h * ratio))
	if (canvas.width !== width || canvas.height !== height) {
		canvas.width = width
		canvas.height = height
		gl.viewport(0, 0, width, height)
	}
	stand(canvas, box)
}

/** Stand the canvas at `box` on the page (CSS px), whatever its own pixels. */
function stand(canvas: HTMLCanvasElement, box: Box) {
	const style = canvas.style
	style.left = `${box.x}px`
	style.top = `${box.y}px`
	style.width = `${box.w}px`
	style.height = `${box.h}px`
}

/**
 * Paint the canvas, whose box stands `box` large on screen: the photo `p` of the way from
 * `from` to `to` (the same Showing twice, with p at 0 or 1, is the photo standing there).
 */
function draw(
	current: Stage,
	m: Morph,
	box: Box,
	from: Showing,
	to: Showing,
	values: { p: number; bevel: number; under?: number; time: number; lod?: number }
) {
	const { gl, uniforms, canvas } = current
	gl.useProgram(current.program)
	gl.bindBuffer(gl.ARRAY_BUFFER, current.corners)
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
	gl.disable(gl.DEPTH_TEST)
	gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
	gl.uniform2f(uniforms.u_box, box.w, box.h)
	gl.uniform4f(uniforms.u_rectA, from.rect.x - box.x, from.rect.y - box.y, from.rect.w, from.rect.h)
	gl.uniform4f(uniforms.u_rectB, to.rect.x - box.x, to.rect.y - box.y, to.rect.w, to.rect.h)
	gl.uniform4f(uniforms.u_radiiA, ...from.radii)
	gl.uniform4f(uniforms.u_radiiB, ...to.radii)
	gl.uniform4f(uniforms.u_winA, ...from.window)
	gl.uniform4f(uniforms.u_winB, ...to.window)
	gl.uniform1f(uniforms.u_p, values.p)
	gl.uniform1f(uniforms.u_unit, Math.max(from.rect.h, to.rect.h))
	// how much larger the photo arrives than it left, as a length: at FORCE_FROM and under the
	// field works gently, by FORCE_FULL it works fully
	const growth = Math.sqrt((to.rect.w * to.rect.h) / Math.max(1, from.rect.w * from.rect.h))
	gl.uniform1f(uniforms.u_force, Math.min(1, Math.max(0, (growth - FORCE.from) / (FORCE.full - FORCE.from))))
	gl.uniform1f(uniforms.u_bevel, values.bevel)
	gl.uniform3f(uniforms.u_rim, ...m.rim)
	// the edge is antialiased over one pixel of the canvas, however large that stands on screen
	gl.uniform1f(uniforms.u_sharp, Math.min(canvas.width / box.w, canvas.height / box.h))
	const under = values.under ?? 0
	gl.uniform1f(uniforms.u_under, under)
	if (under > 0) {
		const boxes = new Float32Array(12)
		const radii: [number, number, number] = [0, 0, 0]
		m.inFront.forEach((o, i) => {
			boxes.set([o.rect.x - box.x, o.rect.y - box.y, o.rect.w, o.rect.h], i * 4)
			radii[i] = o.radius
		})
		gl.uniform4fv(uniforms.u_over, boxes)
		gl.uniform3f(uniforms.u_overRadius, ...radii)
	}
	gl.uniform1f(uniforms.u_time, values.time)
	// (far below zero is the photo's full size, sampled as the page samples it)
	gl.uniform1f(uniforms.u_lod, values.lod ?? -16)
	gl.uniform3f(uniforms.u_seed, ...m.seed)
	gl.activeTexture(gl.TEXTURE0)
	gl.bindTexture(gl.TEXTURE_2D, m.sourceTexture.texture)
	gl.activeTexture(gl.TEXTURE1)
	gl.bindTexture(gl.TEXTURE_2D, (m.destinationTexture ?? m.sourceTexture).texture)
	gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
}

/**
 * The cloud a journey from `from` to `to` would be: its cells, square in the photo's own pixels,
 * over all of the photo that either end shows. Null when the photo's depth is not to hand.
 */
function planCloud(current: Stage, m: Morph, to: Showing): Morph["cloud"] {
	const photo = m.sourceTexture
	if (!current.cloud || !photo.depth?.ready) return null
	const a = m.source.window
	const b = to.window
	const x = Math.max(0, Math.min(a[0], b[0]))
	const y = Math.max(0, Math.min(a[1], b[1]))
	const w = Math.min(1, Math.max(a[0] + a[2], b[0] + b[2])) - x
	const h = Math.min(1, Math.max(a[1] + a[3], b[1] + b[3])) - y
	if (!(w > 0 && h > 0)) return null
	const cell = Math.max(w * photo.w, h * photo.h) / CLOUD_CELLS
	const columns = Math.min(GRID_MAX, Math.ceil((w * photo.w) / cell))
	const rows = Math.min(GRID_MAX, Math.ceil((h * photo.h) / cell))
	return {
		grid: [columns, rows],
		window: [x, y, (columns * cell) / photo.w, (rows * cell) / photo.h],
		// (a photo larger than MAX_TEXTURE was uploaded smaller)
		texels: cell * Math.min(1, MAX_TEXTURE / Math.max(photo.w, photo.h)),
	}
}

/** Paint the canvas with the photo as a cloud of points, `p` of the way from `from` to `to`. */
function drawCloud(
	current: Stage,
	cloud: Cloud,
	m: Morph,
	plan: NonNullable<Morph["cloud"]>,
	box: Box,
	from: Showing,
	to: Showing,
	values: { p: number; bevel: number; time: number }
) {
	const { gl, canvas } = current
	const { uniforms } = cloud
	const depth = m.sourceTexture.depth
	if (!depth) return
	gl.useProgram(cloud.program)
	gl.bindBuffer(gl.ARRAY_BUFFER, cloud.cells)
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
	gl.enable(gl.DEPTH_TEST)
	gl.depthFunc(gl.LEQUAL)
	gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
	gl.uniform2f(uniforms.u_box, box.w, box.h)
	gl.uniform2f(uniforms.u_grid, ...plan.grid)
	gl.uniform4f(uniforms.u_winU, ...plan.window)
	gl.uniform4f(uniforms.u_winA, ...from.window)
	gl.uniform4f(uniforms.u_winB, ...to.window)
	gl.uniform4f(uniforms.u_rectA, from.rect.x - box.x, from.rect.y - box.y, from.rect.w, from.rect.h)
	gl.uniform4f(uniforms.u_rectB, to.rect.x - box.x, to.rect.y - box.y, to.rect.w, to.rect.h)
	gl.uniform4f(uniforms.u_radiiA, ...from.radii)
	gl.uniform4f(uniforms.u_radiiB, ...to.radii)
	gl.uniform1f(uniforms.u_p, values.p)
	gl.uniform1f(uniforms.u_unit, Math.max(from.rect.h, to.rect.h))
	// device pixels (the canvas's) to a CSS pixel: what a point's size is given in
	gl.uniform1f(uniforms.u_ratio, canvas.width / box.w)
	gl.uniform1f(uniforms.u_time, values.time)
	gl.uniform3f(uniforms.u_seed, ...m.seed)
	gl.uniform1f(uniforms.u_bevel, values.bevel)
	gl.uniform3f(uniforms.u_rim, ...m.rim)
	// a dot is one colour: its cell's, from the copy of the photo that small
	gl.uniform1f(uniforms.u_lod, Math.max(0, Math.log2(plan.texels)))
	gl.activeTexture(gl.TEXTURE0)
	gl.bindTexture(gl.TEXTURE_2D, m.sourceTexture.texture)
	gl.activeTexture(gl.TEXTURE1)
	gl.bindTexture(gl.TEXTURE_2D, (m.destinationTexture ?? m.sourceTexture).texture)
	gl.activeTexture(gl.TEXTURE2)
	gl.bindTexture(gl.TEXTURE_2D, depth.texture)
	// (whole rows of the cells' buffer: the shader leaves out the columns past the grid's)
	gl.drawArrays(gl.POINTS, 0, GRID_MAX * plan.grid[1])
}

/** Take the canvas off the page and give its pixels back. */
function clearStage() {
	window.clearTimeout(handoffTimer)
	handoffTimer = 0
	if (!stage) return
	const { canvas, gl } = stage
	canvas.dataset.sessionImageMorph = "idle"
	canvas.style.transition = ""
	canvas.style.opacity = "0"
	stand(canvas, { x: 0, y: 0, w: 1, h: 1 })
	if (canvas.width !== 1 || canvas.height !== 1) {
		canvas.width = canvas.height = 1
		gl.viewport(0, 0, 1, 1)
	}
	gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
}

function finish(m: Morph) {
	m.over = true
	cancelAnimationFrame(m.frame)
	if (morph === m) morph = null
	window.clearTimeout(coolTimer)
	const { sourceTexture, destinationTexture } = m
	const previous = hovered
	hovered = null
	for (const texture of new Set([previous, sourceTexture, destinationTexture])) dropTexture(texture)
}

/** One frame: stand on the thumbnail until the cube and its image are there, then travel, then land. */
function tick(m: Morph, now: number) {
	const current = stage
	if (m.over || !current) return
	// Between the overlay coming up and the session committing, no frame is drawn at all: the
	// picture stands still, lit, while the page recedes around it. Each frame drawn in that gap
	// is main-thread time taken from the navigation (measured, stirring the picture there at
	// every frame or every third made the session commit 7 to 9 ms later). The session's commit
	// starts the frames again (imageMorphCommitted).
	cancelAnimationFrame(m.frame)
	if (m.shownAt === null || m.committedAt !== null) m.frame = requestAnimationFrame((t) => tick(m, t))
	if (!m.sourceTexture.ready) {
		if (m.sourceTexture.failed) abortImageMorph()
		return
	}
	const { canvas } = current
	if (m.shownAt === null) {
		// the thumbnail's place is taken: from here the canvas is what shows it
		m.shownAt = now
		place(current, around(m.source.rect, "still"), "still")
		canvas.dataset.sessionImageMorph = "up"
		canvas.style.opacity = "1"
		canvas.animate({ opacity: [0, 1] }, { duration: TAKEOVER_MS, easing: "cubic-bezier(0, 0, 0.3, 1)" })
	}
	const time = (now - m.shownAt) / 1000
	const face = m.committedAt === null || !m.cube ? null : showingOnCube(m.cube.root, m.sourceTexture)

	let tookOff = false
	if (!m.flight && m.committedAt !== null) {
		if (face && (face.same || face.img.complete)) {
			// the same file as the thumbnail (the usual case) is already a texture
			m.destinationTexture ??= face.same ? m.sourceTexture : textureOf(face.img)
			if (m.faceDecoded === null) {
				m.faceDecoded = false
				const cap = m.cube?.root.querySelector("[data-cube-cap]")
				const rgb =
					cap && getComputedStyle(cap).backgroundColor.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/)
				if (rgb) m.rim = [+rgb[1] / 255, +rgb[2] / 255, +rgb[3] / 255]
				face.img.decode().then(
					() => (m.faceDecoded = true),
					() => {
						if (morph === m) abortImageMorph()
					}
				)
			}
		}
		if (face && m.destinationTexture?.ready) {
			// Take off, in the session's first frame when the two ends are one file. That frame has
			// enough to do: the canvas is given the journey's box and pixels in the next one. The
			// journey's clock starts here all the same, so that next frame already shows it under way.
			const from = m.source.rect
			const to = face.showing.rect
			const distance = Math.hypot(to.x + to.w / 2 - (from.x + from.w / 2), to.y + to.h / 2 - (from.y + from.h / 2))
			m.flight = {
				ms: Math.min(
					TRAVEL_MS.max,
					Math.max(TRAVEL_MS.min, TRAVEL_MS.min + (distance - TRAVEL_MS.from) * TRAVEL_MS.perPx)
				),
				clock: 0,
				last: now,
			}
			m.cloud = planCloud(current, m, face.showing)
			tookOff = true
		} else if (now - m.committedAt > DEST_BUDGET_MS || m.destinationTexture?.failed || !m.cube) {
			return abortImageMorph()
		}
	}
	if (!m.flight || tookOff) {
		// (open over what the card draws in front of its photo: that recedes with the page)
		draw(current, m, around(m.source.rect, "still"), m.source, m.source, {
			p: 0,
			bevel: 0,
			under: m.inFront.length ? 1 : 0,
			time,
		})
		return
	}

	if (!face) return abortImageMorph()
	const flight = m.flight
	// the journey's own clock: a late frame moves the photo on a step, it does not throw it ahead
	flight.clock += Math.min(now - flight.last, MAX_STEP_MS)
	flight.last = now
	const p = Math.min(1, flight.clock / flight.ms)
	const to = face.showing
	if (p < 1) {
		// The face moves while the photo is on its way (a cube measures itself in its first frames,
		// the page settles, the reader scrolls): the journey is aimed at it afresh in every frame,
		// and the canvas follows only when its rounded box has changed.
		const plan = current.cloud && m.cloud
		const box = across(
			m.source.rect,
			to.rect,
			plan
				? MARGIN + CLOUD_MARGIN * Math.max(m.source.rect.w, m.source.rect.h, to.rect.w, to.rect.h)
				: MARGIN
		)
		const was = m.flownBox
		if (!was || was.x !== box.x || was.y !== box.y || was.w !== box.w || was.h !== box.h) {
			m.flownBox = box
			place(current, box, flightRatio(box))
		}
		// the face's rounded edge forms over the last of the journey, when every clock is nearly in
		const bevel = Math.min(1, Math.max(0, (p - 0.8) / 0.2)) ** 2
		if (plan && current.cloud) {
			drawCloud(current, current.cloud, m, plan, box, m.source, to, { p, bevel, time })
			return
		}
		draw(current, m, box, m.source, to, {
			p,
			bevel,
			time,
			// what the card draws in front of its photo closes over as the photo leaves
			under: m.inFront.length ? Math.max(0, 1 - flight.clock / UNDER_CLOSE_MS) : 0,
			// the smaller copies come in as the photo leaves and go as it arrives
			lod: -0.6 - 8 * (1 - Math.min(1, Math.sin(Math.PI * p) * 3)),
		})
		return
	}

	// Arrived. The canvas is put down where the face stands, at the face's own resolution, and
	// shows the face's image, flat.
	const down = around(to.rect, "still")
	place(current, down, "still")
	draw(current, m, down, to, to, { p: 1, bevel: 1, time })
	if (!m.faceDecoded) {
		// the cube's own copy of the photo is not decoded yet: the picture holds where it landed
		// (it is the same picture) rather than be handed to a face that could still be blank
		m.heldAt ??= now
		if (now - m.heldAt > LAND_BUDGET_MS) {
			// it never did: the cube comes in as on a plain navigation, and the picture, which is
			// standing exactly where the cube's will, fades off as it does rather than vanish
			const plain = m.cube
			finish(m)
			plain?.abort()
			canvas.dataset.sessionImageMorph = "landed"
			canvas.style.transition = "opacity 180ms linear"
			canvas.style.opacity = "0"
			handoffTimer = window.setTimeout(clearStage, 220)
		}
		return
	}
	// Landed: the cube appears under the canvas in the same frame and starts to grow out; the
	// canvas fades off it, runs no further frame, and is then emptied.
	const cube = m.cube
	finish(m)
	cube?.land()
	canvas.dataset.sessionImageMorph = "landed"
	canvas.style.transition = `opacity ${HANDOFF_MS}ms linear`
	canvas.style.opacity = "0"
	handoffTimer = window.setTimeout(clearStage, HANDOFF_MS + 40)
}

/**
 * A card with a photo was clicked into its session: put the overlay on the thumbnail, to
 * stand there until the session commits. Returns whether a morph is under way (it needs WebGL,
 * motion, and the thumbnail).
 */
export function beginImageMorph(frame: HTMLElement | null | undefined): boolean {
	abortImageMorph()
	if (typeof document === "undefined" || !frame || unavailable || reducedMotion()) return false
	const img = frame.querySelector("img")
	// no stage yet means nothing warmed it: making one here would be work on the click
	if (!stage || !img || !img.complete || !img.naturalWidth) return false
	const sourceTexture = textureOf(img)
	if (!sourceTexture) return false
	// (not clearStage(): the canvas already has this thumbnail's size, and keeps it)
	window.clearTimeout(handoffTimer)
	handoffTimer = 0
	stage.canvas.dataset.sessionImageMorph = "idle"
	stage.canvas.style.transition = ""
	stage.canvas.style.opacity = "0"
	const source = showingInCard(frame, img)
	const m: Morph = {
		seed: [Math.random() * 64, Math.random() * 64, Math.random() * 64],
		source,
		inFront: inFrontOf(frame, source.rect),
		sourceTexture,
		shownAt: null,
		cube: null,
		committedAt: null,
		destinationTexture: null,
		faceDecoded: null,
		flownBox: null,
		cloud: null,
		heldAt: null,
		rim: [0.07, 0.06, 0.07],
		flight: null,
		frame: 0,
		over: false,
	}
	morph = m
	// straight away when the texture is there (a hovered card's is): the overlay is in the next frame
	tick(m, performance.now())
	return true
}

/** True while a photo is on its way to a cube: read by the cube as it renders, to wait for it. */
export function imageMorphArriving(): boolean {
	return !!morph && !morph.over
}

/** The session has committed. The cube, if there is one, registers in the same commit. */
export function imageMorphCommitted() {
	const m = morph
	if (!m || m.over) return
	// no overlay yet: the thumbnail's texture lost the race with the page, so there is no morph
	if (m.shownAt === null) return abortImageMorph()
	// (once: a development build runs the effect that calls this twice)
	if (m.committedAt !== null) return
	m.committedAt = performance.now()
	// Frames from here: the next one is the session's first, and the photo takes off in it. (Not
	// here, inside the commit: measuring the cube now would lay the new page out before it has
	// finished changing, and it would be laid out again. Measured: first paint 20 ms later.)
	cancelAnimationFrame(m.frame)
	m.frame = requestAnimationFrame((t) => tick(m, t))
	queueMicrotask(() => {
		if (morph === m && !m.over && !m.cube) abortImageMorph()
	})
}

/** The photo cube of the session being arrived at. Returns its unregister. */
export function registerMorphCube(cube: MorphCube): () => void {
	const m = morph
	if (!m || m.over) {
		cube.abort()
		return () => {}
	}
	m.cube = cube
	return () => {
		if (m.cube === cube) m.cube = null
	}
}

/** End a morph without a landing: the canvas goes at once, the cube arrives plainly. */
export function abortImageMorph() {
	const m = morph
	if (!m) return
	const cube = m.cube
	finish(m)
	clearStage()
	cube?.abort()
}

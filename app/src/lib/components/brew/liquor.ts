/**
 * The liquor on the brew table: how far water has developed toward the tea's measured liquor
 * colour, and where the leaf sits in it. Pure module, no DOM.
 *
 * Only the end point is measured (the cup photo's colour, lib/liquor): the path there is an
 * extraction curve, fast at first and levelling off, so the colour in the vessel reads as a
 * clock. Left on the leaf past its time, it keeps going, darker.
 */
import type { RGB } from "@/lib/liquor"

/** water in a pale vessel on the dark ground: a cool, barely-there tint */
export const WATER: RGB = [196, 222, 230]
/** where an oversteeped liquor is headed */
const STEWED: RGB = [46, 22, 10]

/** How steeply extraction starts; 1 − e^(−k·x), normalised to reach 1 at the planned time. */
const K = 2.4
const NORM = 1 - Math.exp(-K)
/** development tops out here, a quarter past the liquor's colour */
export const DEVELOP_MAX = 1.25

/**
 * How developed the liquor is, `x` being time on the leaf over the time planned: 0 is water, 1 is
 * the tea's liquor colour (at the planned time), above 1 is oversteeped. Rises monotonically.
 */
export function develop(x: number): number {
	if (!(x > 0)) return 0
	return Math.min(DEVELOP_MAX, (1 - Math.exp(-K * x)) / NORM)
}

/* ------------------------------------------------------------------ oklab */

type Lab = [number, number, number]

const toLinear = (c: number) => {
	const s = c / 255
	return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const toSrgb = (v: number) => {
	const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055
	return Math.round(Math.min(255, Math.max(0, s * 255)))
}

function toLab([r, g, b]: RGB): Lab {
	const lr = toLinear(r)
	const lg = toLinear(g)
	const lb = toLinear(b)
	const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
	const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
	const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	]
}

function fromLab([L, a, b]: Lab): RGB {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
	return [
		toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
	]
}

/** Mixes two sRGB colours in OKLab, so a blend passes through believable tea rather than grey. */
export function mixOklab(a: RGB, b: RGB, t: number): RGB {
	const p = toLab(a)
	const q = toLab(b)
	const f = Math.min(1, Math.max(0, t))
	return fromLab([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f])
}

export type LiquorTone = {
	rgb: RGB
	/** how much of the ground it covers at depth: water is nearly clear, liquor has body */
	body: number
}

/** The colour in the vessel at development `d` (see develop), for a tea whose liquor is `liquor`. */
export function liquorTone(liquor: RGB, d: number): LiquorTone {
	if (d <= 1) {
		// colour arrives ahead of body: a young steep is tinted long before it is opaque
		const tint = Math.min(1, Math.max(0, d)) ** 0.75
		return { rgb: mixOklab(WATER, liquor, tint), body: 0.1 + 0.46 * Math.max(0, d) }
	}
	const over = Math.min(1, (d - 1) / (DEVELOP_MAX - 1))
	return { rgb: mixOklab(liquor, STEWED, over * 0.55), body: 0.56 + 0.16 * over }
}

/* -------------------------------------------------------------------- leaf */

/** ml a gram of dry leaf takes up, loosely piled */
const DRY_ML_PER_G = 3
/** ml a gram takes up once it has opened: a gaiwan's worth of leaf half fills it by mid-session */
const OPEN_ML_PER_G = 8.5

/**
 * Volume (ml) the leaf bed takes up after `steeps` waters: dry and loosely piled at first, opening
 * toward its full size over the first few. Illustrative, not measured.
 */
export function leafVolume(grams: number, steeps: number): number {
	const open = 1 - Math.exp(-Math.max(0, steeps) / 2)
	return Math.max(0, grams) * (DRY_ML_PER_G + (OPEN_ML_PER_G - DRY_ML_PER_G) * open)
}

/** A deterministic PRNG (mulberry32), seeded from a string: the same leaf every visit. */
export function seeded(seed: string): () => number {
	let h = 1779033703 ^ seed.length
	for (let i = 0; i < seed.length; i++) {
		h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
		h = (h << 13) | (h >>> 19)
	}
	let a = h >>> 0
	return () => {
		a = (a + 0x6d2b79f5) | 0
		let t = Math.imul(a ^ (a >>> 15), 1 | a)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

import { flavorMidpoint } from "@/lib/sessionScores"
import {
	FLAVOR_AXES,
	type ExplorerSession,
	type FlavorAxis,
	type SessionFlavorAxes,
} from "@/lib/types/session"

/** The axes as you'd say them: "more fruit and less smoke", never `nuts_roast`. */
export const AXIS_WORD: Record<FlavorAxis, string> = {
	vegetal: "green",
	floral: "flower",
	fruits: "fruit",
	spices: "spice",
	wood: "wood",
	earth: "earth",
	nuts_roast: "roast",
	cream: "cream",
	stone: "stone",
	umami: "umami",
}

export type Leans = { more: string[]; less: string[] }

/** The axes furthest above and furthest below `ref` (mean of both ends), at most `max` a side. */
export function leans(
	own: SessionFlavorAxes | null,
	ref: SessionFlavorAxes | null,
	{ min = 0.3, max = 2 } = {}
): Leans {
	if (!own || !ref) return { more: [], less: [] }
	const deltas = FLAVOR_AXES.map((axis) => ({
		word: AXIS_WORD[axis],
		delta: flavorMidpoint(own, axis) - flavorMidpoint(ref, axis),
	})).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
	const pick = (sign: 1 | -1) =>
		deltas
			.filter((d) => d.delta * sign >= min)
			.slice(0, max)
			.map((d) => d.word)
	return { more: pick(1), less: pick(-1) }
}

/** The sessions whose flavor shape sits closest to this one's, nearest first. */
export function nearestByFlavor(
	slug: string,
	flavor: SessionFlavorAxes | null | undefined,
	all: readonly ExplorerSession[],
	n = 3
): ExplorerSession[] {
	if (!flavor) return []
	const distance = (other: SessionFlavorAxes) =>
		FLAVOR_AXES.reduce((sum, axis) => {
			const d = flavorMidpoint(flavor, axis) - flavorMidpoint(other, axis)
			return sum + d * d
		}, 0)
	return all
		.filter((s) => s._slug !== slug && s.flavor_axes)
		.map((s) => ({ s, d: distance(s.flavor_axes!) }))
		.sort((a, b) => a.d - b.d || b.s.date.localeCompare(a.s.date))
		.slice(0, n)
		.map(({ s }) => s)
}

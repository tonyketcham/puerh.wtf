/**
 * The liquor wall's data: one ring per logged session, oldest first.
 *
 * Pure (no React), so the page builds it on the server and hands the client only what the
 * piece draws. A ring is "measured" when the session has a cup photo `pnpm liquor` could sample;
 * the rest are dry: `hex` is null and nothing may paint them with the amber fallback.
 */
import { getLiquorColor } from "@/lib/liquor"
import { hasFinishProfile, isRated } from "@/lib/sessionScores"
import { FLAVOR_AXES, type ExplorerSession, type FlavorAxis } from "@/lib/types/session"
import { buildLink } from "@/lib/utils/BuildLinkToGivenCollectionNode"

export type LiquorRing = {
	slug: string
	href: string
	title: string
	/** production year of the leaf */
	year: number | null
	/** session date, YYYY.MM.DD */
	date: string
	style: string | null
	category: string | null
	rating: number | null
	/** the measured liquor; null when the session has no cup photo */
	hex: string | null
	/** the cup photo the colour was sampled from */
	source: string | null
	alt: string | null
	/** the ten flavor axes (0–10) as the session opened, in radar order */
	start: number[]
	/** and as it finished; null when the session was logged with one profile */
	finish: number[] | null
	/** item number on the schedule (measured rings only, oldest = 1) */
	no: number | null
}

/** Radar order, with the names the plate letters them by. */
export const AXIS_LABEL: Record<FlavorAxis, string> = {
	vegetal: "vegetal",
	floral: "floral",
	fruits: "fruits",
	spices: "spices",
	wood: "wood",
	earth: "earth",
	nuts_roast: "nuts + roast",
	cream: "cream",
	stone: "stone",
	umami: "umami",
}
export const AXIS_LABELS = FLAVOR_AXES.map((a) => AXIS_LABEL[a])

const clampAxis = (v: unknown) => {
	const n = Number(v)
	return Number.isFinite(n) ? Math.min(10, Math.max(0, n)) : 0
}

/** `2021-05-25T…` → `2021.05.25`, read off the string so no timezone can move the day. */
const dotDate = (iso: string) => String(iso).slice(0, 10).replace(/-/g, ".")

export function buildLiquorRings(sessions: readonly ExplorerSession[]): LiquorRing[] {
	const ordered = [...sessions].sort(
		(a, b) => String(a.date).localeCompare(String(b.date)) || a._slug.localeCompare(b._slug)
	)
	let no = 0
	return ordered.map((s) => {
		const liquor = getLiquorColor(s._slug)
		const year = Math.trunc(Number(s.production_year))
		const style = s.style?.[0]
		return {
			slug: s._slug,
			href: buildLink(s),
			title: s.title,
			year: Number.isFinite(year) && year > 0 ? year : null,
			date: dotDate(s.date),
			style: style?.title ?? null,
			category: style?.category?.title ?? null,
			// an unscored session is stored as -1
			rating: isRated(s.rating) ? Math.round(s.rating * 10) / 10 : null,
			hex: liquor.measured ? liquor.hex : null,
			source: liquor.measured ? liquor.source ?? null : null,
			alt: liquor.measured ? s.images?.find((i) => i.image === liquor.source)?.alt ?? null : null,
			start: FLAVOR_AXES.map((a) => clampAxis(s.flavor_axes?.[a]?.start)),
			finish: hasFinishProfile(s.flavor_axes)
				? FLAVOR_AXES.map((a) => clampAxis(s.flavor_axes?.[a]?.finish))
				: null,
			no: liquor.measured ? ++no : null,
		}
	})
}

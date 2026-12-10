/**
 * What a share card prints, derived once from the Explorer's session list. Plain JSON on purpose:
 * the page renders from it and also hands it to scripts/share-cards.mjs, which hashes it to decide
 * whether a card needs drawing again. Nothing here may depend on "now".
 */
import manifest from "@/generated/maps-manifest.json"
import { formatVintageAge, vintageAgeAtSession } from "@/lib/age"
import { radarAccent } from "@/lib/components/dataviz/radar/geometry"
import { getLiquorColor, liquorVarsFromColor } from "@/lib/liquor"
import { splitOriginTrail } from "@/lib/relations"
import { isRated } from "@/lib/sessionScores"
import { formatSeconds, formatTemp } from "@/lib/steeps"
import type { ExplorerSession, SessionFlavorAxes } from "@/lib/types/session"
import { FLAVOR_AXES } from "@/lib/types/session"

/** Every card is one Open Graph image: 1200 × 630, the size the large previews are cut to. */
export const SHARE_CARD_SIZE = { width: 1200, height: 630 } as const

export type CardCell = { label: string; value: string; note?: string; swatch?: string }

export type CardPhoto = { src: string; alt: string; index: number; count: number }

export type SessionCardModel = {
	kind: "session"
	slug: string
	title: string
	year: number | null
	/** "Sheng · Single Origin Sheng": category, then the style when it says more */
	meta: string[]
	metaColor: string | null
	/** the leaf origin's name as a wrapper would print it, only when the hanzi font holds every glyph */
	hanzi: string | null
	excerpt: string
	/** fine print under the excerpt: where it grew, who sold it, how old the leaf was */
	provenance: string[]
	/** 2021.11.16 */
	date: string | null
	photo: CardPhoto | null
	flavor: SessionFlavorAxes | null
	/** stroke colour of the radar (the liquor lifted to read on the ground; amber when unmeasured) */
	accent: string
	/** the measured liquor: a fill, and the same colour lifted for the title. Null when unmeasured. */
	liquor: { hex: string; ink: string } | null
	cells: CardCell[]
}

export type SiteCardModel = {
	kind: "site"
	slug: "default"
	cells: CardCell[]
	since: number | null
	lastSteeped: string | null
	/** cups, palest liquor first */
	cups: { slug: string; src: string; alt: string; hex: string }[]
	/** every measured liquor, palest first */
	ramp: string[]
	sessions: number
}

export type ShareCardModel = SessionCardModel | SiteCardModel

const FONT_GLYPHS = new Set(Array.from((manifest as { font?: { glyphs?: string } }).font?.glyphs ?? ""))

/** Hanzi only when public/fonts/origins-sc.woff2 can set all of it: a system fallback differs per machine. */
function printable(hanzi: string | null | undefined): string | null {
	const text = hanzi?.trim()
	if (!text) return null
	return Array.from(text).every((ch) => FONT_GLYPHS.has(ch)) ? text : null
}

/**
 * Rock 3D draws straight quotes and a hyphen only, so a title's typographic ones are set as those
 * (Pu’er → Pu'er) rather than left to whatever system face would step in for the missing glyph.
 */
const inRock3d = (text: string) =>
	text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-")

const trim = (n: number, digits = 1) => String(Math.round(n * 10 ** digits) / 10 ** digits)

const stampDate = (date: string | null | undefined) =>
	date ? date.slice(0, 10).replace(/-/g, ".") : null

/** A photo the card can draw without the network: a site-root path under public/. */
const isLocal = (src: string | null | undefined): src is string => !!src && src.startsWith("/")

function hasProfile(flavor: SessionFlavorAxes | null | undefined): flavor is SessionFlavorAxes {
	return (
		!!flavor &&
		FLAVOR_AXES.some((axis) => (flavor[axis]?.start ?? 0) > 0 || (flavor[axis]?.finish ?? 0) > 0)
	)
}

export function sessionCardModel(session: ExplorerSession): SessionCardModel {
	const liquor = getLiquorColor(session._slug)
	const style = session.style?.[0] ?? null
	const category = style?.category ?? null

	const { common } = splitOriginTrail(session.origin)
	const at = common[common.length - 1] ?? null
	const province = common.find((o) => o.kind === "province") ?? common[0] ?? null
	const where = at ? [at.title, province && province.id !== at.id ? province.title : null] : []

	const vendor = session.vendor?.[0]?.title ?? null
	const leafAge = formatVintageAge(vintageAgeAtSession(session.production_year, session.date))

	const brewing = session.brewing
	const temp = formatTemp(brewing?.temperature)
	const grams = brewing?.material_amount
	const ml = brewing?.liquid_amount
	const first = brewing?.first_infusion_duration
	const increment = brewing?.infusion_increment
	// an unscored session (stored as -1) prints no rating cell
	const rating = isRated(session.rating) ? session.rating : null

	const cells: (CardCell | null)[] = [
		grams ? { label: "leaf", value: `${trim(grams)}g`, note: ml ? `in ${trim(ml)} ml` : undefined } : null,
		temp ? { label: "water", value: `${temp.c}°C`, note: `${temp.f}°F` } : null,
		// four cells at most: the steep gives its place to the liquor when there is one to show
		first && !liquor.measured
			? {
					label: "steep",
					value: formatSeconds(first),
					note: increment ? `+${formatSeconds(increment)} each` : "first pour",
			  }
			: null,
		rating != null ? { label: "rating", value: trim(rating), note: "of 100" } : null,
		// a swatch only for a liquor that was measured; the amber fallback is never shown as one
		liquor.measured ? { label: "liquor", value: "", swatch: liquor.hex, note: liquor.hex } : null,
	]

	const photos = (session.images ?? []).filter((image) => image?.image)
	const first_ = photos[0]
	const photo: CardPhoto | null =
		first_ && isLocal(first_.image)
			? { src: first_.image, alt: first_.alt ?? "", index: 1, count: photos.length }
			: null

	return {
		kind: "session",
		slug: session._slug,
		title: inRock3d(session.title),
		year: session.production_year ? Math.trunc(Number(session.production_year)) : null,
		meta: [category?.title, style && style.title !== category?.title ? style.title : null].filter(
			(part): part is string => !!part
		),
		metaColor: category?.color || style?.color || null,
		hanzi: printable(at?.hanzi),
		excerpt: (session.excerpt ?? "").trim(),
		provenance: [
			where.filter(Boolean).join(", "),
			vendor && `via ${vendor}`,
			leafAge && leafAge !== "new" && `leaf aged ${leafAge}`,
		].filter((part): part is string => !!part),
		date: stampDate(session.date),
		photo,
		flavor: hasProfile(session.flavor_axes) ? session.flavor_axes : null,
		accent: radarAccent(liquor),
		liquor: liquor.measured ? { hex: liquor.hex, ink: liquorVarsFromColor(liquor)["--liquor-text"] } : null,
		cells: cells.filter((cell): cell is CardCell => !!cell),
	}
}

export function siteCardModel(
	sessions: readonly ExplorerSession[],
	counts: { origins: number; vendors: number }
): SiteCardModel {
	const dates = sessions.map((s) => s.date).filter(Boolean).sort()
	const years = sessions
		.map((s) => Math.trunc(Number(s.production_year)))
		.filter((y) => Number.isFinite(y) && y > 0)
	const since = dates.length ? new Date(dates[0]).getUTCFullYear() : null

	// every session whose liquor was measured, with the photo it was measured from
	const measured = sessions
		.map((s) => ({ s, liquor: getLiquorColor(s._slug) }))
		.filter(({ liquor }) => liquor.measured && liquor.oklch && isLocal(liquor.source))
		.sort((a, b) => b.liquor.oklch![0] - a.liquor.oklch![0] || (a.s._slug < b.s._slug ? -1 : 1))

	// sixteen cups spread evenly along the ramp, so the sheet runs pale to dark whatever the count
	const SHEET = 16
	const picks =
		measured.length <= SHEET
			? measured
			: Array.from({ length: SHEET }, (_, i) => measured[Math.round((i * (measured.length - 1)) / (SHEET - 1))])

	// what the log holds, as the home hero's spec strip counts it
	const cells: (CardCell | null)[] = [
		{ label: "sessions", value: String(sessions.length), note: since ? `since ${since}` : undefined },
		years.length
			? {
					label: "vintages",
					value: `${Math.min(...years)}–${String(Math.max(...years)).slice(2)}`,
					note: `${Math.max(...years) - Math.min(...years)} years of leaf`,
			  }
			: null,
		{ label: "origins", value: String(counts.origins), note: "mapped" },
		{ label: "vendors", value: String(counts.vendors), note: "bought from" },
	]

	return {
		kind: "site",
		slug: "default",
		since,
		lastSteeped: stampDate(dates[dates.length - 1]),
		sessions: sessions.length,
		cells: cells.filter((cell): cell is CardCell => !!cell),
		cups: picks.map(({ s, liquor }) => ({
			slug: s._slug,
			src: liquor.source!,
			alt: s.images?.find((image) => image.image === liquor.source)?.alt ?? "",
			hex: liquor.hex,
		})),
		ramp: measured.map(({ liquor }) => liquor.hex),
	}
}

"use client"

import { memo, useMemo } from "react"
import VesselGlyph from "@/lib/components/entity/vessel/VesselGlyph"
import { sessionTime, timeDomain } from "@/lib/components/entity/vessel/brew"
import { getLiquorColor } from "@/lib/liquor"
import { liquorName } from "@/lib/liquorName"
import { lexiconOf } from "@/lib/lexicon"
import { liftedColor } from "@/lib/sessionAnalysis"
import type { RelationIndex } from "@/lib/relations"
import type { ExplorerSession } from "@/lib/types/session"
import { countBy } from "./views"
import type { ExplorerView } from "./state"

/**
 * What a closed sheet shows on its spine: the section's own data at 14px tall, drawn from the
 * sessions passing the filters. No two are the same kind of mark, so a spine is recognised by
 * its picture before its name is read, and dragging the vintage ruler redraws all eight.
 */

const CREAM = "#fff2ca"
const H = 14
type Pool = readonly ExplorerSession[]
type Props = { pool: Pool; index: RelationIndex }

const svg = { width: "100%", height: H, "aria-hidden": true, className: "block overflow-visible" } as const
const byCount = (counts: Map<string, ExplorerSession[]>) =>
	[...counts].map(([slug, list]) => ({ slug, n: list.length })).sort((a, b) => b.n - a.n)

/** Every sitting on the log's own calendar: when tea was drunk, and when it wasn't. */
function Sessions({ pool, index }: Props) {
	const domain = useMemo(() => timeDomain(index.sessions), [index.sessions])
	if (!domain) return null
	return (
		<svg {...svg}>
			<line x1="0" x2="100%" y1={H - 0.5} y2={H - 0.5} stroke={CREAM} strokeOpacity={0.18} />
			{pool.map((s) => {
				const t = sessionTime(s)
				if (t == null) return null
				const x = `${((t - domain[0]) / (domain[1] - domain[0])) * 100}%`
				return <line key={s._slug} x1={x} x2={x} y1={3} y2={H - 1} stroke={CREAM} strokeOpacity={0.6} />
			})}
		</svg>
	)
}

/** the busiest place stands left of the middle and the rest fall away to either side of it */
const flank = (i: number, n: number) => {
	const step = Math.ceil(i / 2) / Math.max(1, Math.ceil((n - 1) / 2))
	return i % 2 ? 38 + step * 54 : 38 - step * 30
}

/** A range of the busiest places, each a peak as tall as the tea that came from it. */
function Origins({ pool }: Props) {
	const peaks = useMemo(() => byCount(countBy(pool, "origin", { rollup: false })).slice(0, 13), [pool])
	const max = Math.max(1, ...peaks.map((p) => p.n))
	return (
		<svg {...svg} viewBox={`0 0 100 ${H}`} preserveAspectRatio="none">
			{peaks.map(({ slug, n }, i) => {
				const x = flank(i, peaks.length)
				const h = 3 + Math.sqrt(n / max) * (H - 4)
				const half = Math.min(x, 100 - x, 3 + h * 0.95)
				return (
					<path
						key={slug}
						d={`M${x - half} ${H - 0.5}L${x} ${H - 0.5 - h}L${x + half} ${H - 0.5}`}
						fill="var(--spine-face)"
						stroke={CREAM}
						strokeOpacity={0.66}
						strokeLinejoin="round"
						vectorEffect="non-scaling-stroke"
					/>
				)
			})}
		</svg>
	)
}

/** The vendors lined up by how much they poured, like shopfronts down a street. */
function Vendors({ pool }: Props) {
	const shops = useMemo(() => byCount(countBy(pool, "vendor")), [pool])
	const max = Math.max(1, ...shops.map((v) => v.n))
	return (
		<span className="flex items-end gap-[2px] w-full border-b border-[#fff2ca]/20" style={{ height: H }}>
			{shops.map(({ slug, n }) => (
				<span key={slug} className="flex-1 bg-[#fff2ca]/55" style={{ height: 2 + Math.sqrt(n / max) * (H - 3) }} />
			))}
		</span>
	)
}

/** One cup per family of tea in its color, the bigger the more often it was drunk. */
function Styles({ pool, index }: Props) {
	const cups = useMemo(() => byCount(countBy(pool, "category")), [pool])
	const max = Math.max(1, ...cups.map((c) => c.n))
	const r = (n: number) => 2 + Math.sqrt(n / max) * 5
	const gap = 3
	const total = cups.reduce((w, c) => w + r(c.n) * 2, 0)
	return (
		<svg {...svg}>
			{cups.map(({ slug, n }, i) => {
				// packed by width, the spare room shared out between them
				const before = cups.slice(0, i).reduce((w, c) => w + r(c.n) * 2, 0) + r(n)
				return (
					<circle
						key={slug}
						cx={`${((before + gap * i) / (total + gap * (cups.length - 1))) * 100}%`}
						cy={H - r(n)}
						r={r(n)}
						// the darkest teas are lifted just clear of the ground
						fill={liftedColor(index.nodes.category.get(slug)?.color ?? "#8a8a8a", 0.07)}
					/>
				)
			})}
		</svg>
	)
}

/** A leaf per cultivar, standing as tall as it was tasted. */
function Cultivars({ pool }: Props) {
	const leaves = useMemo(() => byCount(countBy(pool, "cultivar")), [pool])
	const max = Math.max(1, ...leaves.map((l) => l.n))
	return (
		<span className="flex items-end justify-between w-full" style={{ height: H }}>
			{leaves.map(({ slug, n }) => {
				const h = 8 + Math.sqrt(n / max) * (H - 8)
				return (
					<svg key={slug} width={h * 0.46} height={h} viewBox="0 0 10 24" preserveAspectRatio="none">
						<path d="M5 0C12 9 11 17 5 21C-1 17 -2 9 5 0ZM4.4 20H5.6V24H4.4Z" fill={CREAM} fillOpacity={0.6} />
					</svg>
				)
			})}
		</span>
	)
}

/** The tea table's pots and bowls in silhouette, busiest first. */
function Teaware({ pool, index }: Props) {
	const { shelf } = useMemo(() => {
		const sessions = countBy(pool, "vessel")
		return {
			shelf: byCount(sessions)
				.slice(0, 5)
				.map(({ slug }) => ({
					slug,
					title: index.nodes.vessel.get(slug)?.title,
					kind: sessions.get(slug)![0].vessel?.find((v) => v?._slug === slug)?.kind,
				})),
		}
	}, [pool, index])
	return (
		<span className="flex items-end justify-between w-full" style={{ height: H }}>
			{shelf.map((v) => (
				<VesselGlyph
					key={v.slug}
					kind={v.kind}
					title={v.title}
					color={CREAM}
					weight={2.6}
					draw={false}
					className="h-[14px] w-[21px] opacity-70"
				/>
			))}
		</span>
	)
}

/** The lexicon is words, so its picture is the words said most. */
function Lexicon({ pool, index }: Props) {
	const words = useMemo(() => {
		const inPool = new Set(pool.map((s) => s._slug))
		return lexiconOf(index.sessions)
			.paged.map((e) => ({ term: e.term, n: e.listed.filter((slug) => inPool.has(slug)).length }))
			.filter((w) => w.n)
			.sort((a, b) => b.n - a.n || a.term.localeCompare(b.term))
			.slice(0, 6)
			.map((w) => w.term)
	}, [pool, index])
	return (
		<span className="sheet-words block w-full h-4 overflow-hidden whitespace-nowrap text-[11px] leading-4 text-[#fff2ca]/65">
			{words.join("  ")}
		</span>
	)
}

/** Every measured cup, palest to darkest, poured edge to edge. */
function Liquor({ pool }: Props) {
	const cups = useMemo(() => measuredCups(pool), [pool])
	return (
		<span className="flex w-full overflow-hidden rounded-[2px]" style={{ height: 11 }}>
			{cups.map((c) => (
				<span key={c.session._slug} className="flex-1 h-full" style={{ background: c.hex }} />
			))}
		</span>
	)
}

/** The sessions whose cup was photographed: gathered by the color's name, palest name first. */
export function measuredCups(pool: Pool) {
	const cups = pool
		.map((session) => ({ session, ...getLiquorColor(session._slug) }))
		.filter((c) => c.measured)
		.map((c) => ({ session: c.session, hex: c.hex, name: liquorName(c.hex), l: c.oklch?.[0] ?? 0 }))
	const groups = new Map<string, number[]>()
	for (const c of cups) groups.set(c.name, [...(groups.get(c.name) ?? []), c.l])
	const mean = (name: string) => groups.get(name)!.reduce((a, l) => a + l, 0) / groups.get(name)!.length
	return cups.sort((a, b) => mean(b.name) - mean(a.name) || a.name.localeCompare(b.name) || b.l - a.l)
}

const SPECIMENS: Record<ExplorerView, (p: Props) => React.ReactNode> = {
	sessions: Sessions,
	origins: Origins,
	vendors: Vendors,
	styles: Styles,
	cultivars: Cultivars,
	teaware: Teaware,
	lexicon: Lexicon,
	liquor: Liquor,
}

function Specimen({ view, ...props }: Props & { view: ExplorerView }) {
	const Mark = SPECIMENS[view]
	return <Mark {...props} />
}

export default memo(Specimen)

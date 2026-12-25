"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import Hatch from "@/lib/components/entity/Hatch"
import { formatRating } from "@/lib/sessionSort"
import { isRated } from "@/lib/sessionScores"
import { leans } from "@/lib/flavorLeans"
import type { RelationIndex } from "@/lib/relations"
import { getLiquorColor } from "@/lib/liquor"
import { liquorName } from "@/lib/liquorName"
import type { ExplorerSession } from "@/lib/types/session"
import { buildLink } from "@/lib/utils/BuildLinkToGivenCollectionNode"
import { cn } from "@/lib/utils/cn"
import { sentence } from "@/lib/utils/sentence"
import { byVintage, pouredColor, type SessionAnalysis } from "@/lib/sessionAnalysis"

/**
 * How many, how old, how good, what color, and how it leans against its parent: said as a
 * sentence, because that is how you'd tell someone. Under it, every cup in order of vintage
 * over the years it came from. The two are one instrument: point at a cup and its year lights,
 * point at a year and its cups do, and the line beneath names what you're on.
 */
export default function AtAGlance({
	model,
	index,
	title,
}: {
	model: SessionAnalysis
	index: RelationIndex
	title: string
}) {
	if (!model.stats.count) {
		return (
			<div className="relative flex items-center h-20 overflow-hidden rounded-md ring-1 ring-inset ring-white/[0.06]">
				<Hatch className="absolute inset-0 w-full h-full" spacing={7} />
				<p className="relative px-5 text-[15px] text-white/65">
					Nobody here has tasted <span className="text-white/90">{title}</span> yet.
				</p>
			</div>
		)
	}
	return (
		<div className="space-y-9">
			<Summary model={model} />
			<Cups model={model} index={index} />
		</div>
	)
}

// ---------------------------------------------------------------------------
// The sentence
// ---------------------------------------------------------------------------

function Summary({ model }: { model: SessionAnalysis }) {
	const { stats, reference, sessions } = model
	const poured = useMemo(() => pouredColor(sessions), [sessions])
	const { more, less } = useMemo(
		() => leans(stats.centroid, reference.stats.centroid),
		[stats.centroid, reference.stats.centroid]
	)
	const one = stats.count === 1
	const rated = stats.avgRating != null ? Math.round(stats.avgRating * 10) / 10 : null
	const against =
		rated != null && reference.stats.avgRating != null && reference.stats.count > stats.count
			? comparison(rated - reference.stats.avgRating, reference.label)
			: null

	return (
		<p className="max-w-[46ch] text-[19px] leading-[1.5] text-white/60 text-pretty @xl/editor:text-[22px] [&_b]:font-normal [&_b]:text-white">
			<b>
				{one ? "One session" : `${stats.count} sessions`}
			</b>
			{stats.years && (
				<>
					{one || stats.years[0] === stats.years[1] ? ", of leaf from " : ", of leaf from "}
					<b>
						{stats.years[0] === stats.years[1]
							? stats.years[0]
							: `${stats.years[0]} to ${stats.years[1]}`}
					</b>
				</>
			)}
			{rated != null && (
				<>
					{one ? ", scoring " : ", averaging "}
					<b>{formatRating(rated)}</b>
					{against && ` (${against})`}
				</>
			)}
			.
			{poured && (
				<>
					{" "}
					{one ? "It pours " : "Together they pour "}
					<b className="whitespace-nowrap">
						{liquorName(poured)}
						<span
							aria-hidden
							className="inline-block ml-[0.35em] size-[0.72em] rounded-full align-[-0.04em] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.18),inset_0_-0.12em_0.2em_rgb(0_0_0/0.3)]"
							style={{ backgroundColor: poured }}
						/>
					</b>
					.
				</>
			)}
			{(more.length > 0 || less.length > 0) && (
				<>
					{" "}
					Next to {reference.label} there’s{" "}
					{more.length > 0 && (
						<>
							more <b>{sentence(more)}</b>
						</>
					)}
					{more.length > 0 && less.length > 0 && " and "}
					{less.length > 0 && (
						<>
							less <b>{sentence(less)}</b>
						</>
					)}
					.
				</>
			)}
		</p>
	)
}

function comparison(diff: number, label: string): string {
	const by = Math.abs(diff)
	if (by < 0.25) return `level with ${label}`
	const amount =
		by < 0.75 ? "half a point" : by < 1.25 ? "a point" : `${Math.round(by)} points`
	return `${amount} ${diff > 0 ? "above" : "below"} ${label}`
}

// ---------------------------------------------------------------------------
// Every cup, over the years they came from
// ---------------------------------------------------------------------------

type Focus = { slug: string; year: number | null } | { slug: null; year: number } | null

const yearOf = (s: ExplorerSession) => {
	const n = Math.trunc(Number(s.production_year))
	return Number.isFinite(n) && n > 0 ? n : null
}

function Cups({ model, index }: { model: SessionAnalysis; index: RelationIndex }) {
	const reduce = useReducedMotion() ?? false
	const [focus, setFocus] = useState<Focus>(null)
	const ordered = useMemo(() => byVintage(model.sessions), [model.sessions])
	const { years, counts, all, max } = useMemo(() => {
		const tally = (sessions: readonly ExplorerSession[]) => {
			const out = new Map<number, number>()
			for (const s of sessions) {
				const y = yearOf(s)
				if (y) out.set(y, (out.get(y) ?? 0) + 1)
			}
			return out
		}
		const all = tally(index.sessions)
		const known = [...all.keys()]
		const lo = Math.min(...known)
		const hi = Math.max(...known)
		return {
			years: known.length ? Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) : [],
			counts: tally(model.sessions),
			all,
			max: Math.max(1, ...all.values()),
		}
	}, [index.sessions, model.sessions])

	const lit = focus?.slug ? ordered.find((s) => s._slug === focus.slug) ?? null : null
	const inFocus = (s: ExplorerSession) =>
		!focus || (focus.slug ? focus.slug === s._slug : focus.year === yearOf(s))

	return (
		<div onPointerLeave={() => setFocus(null)}>
			<ol className="flex h-7 gap-[3px]" aria-label="Every cup, oldest vintage first">
				{ordered.map((s, i) => {
					const liquor = getLiquorColor(s._slug)
					return (
						<motion.li
							key={s._slug}
							className="flex-1 min-w-[6px] max-w-14 origin-bottom"
							initial={reduce ? { opacity: 0 } : { opacity: 0, scaleY: 0 }}
							animate={{ opacity: 1, scaleY: 1 }}
							transition={
								reduce
									? { duration: 0.2 }
									: { type: "spring", stiffness: 420, damping: 34, delay: 0.1 + i * 0.014 }
							}
						>
							<Link
								href={buildLink(s)}
								aria-label={`${yearOf(s) ?? ""} ${s.title}`.trim()}
								onPointerEnter={() => setFocus({ slug: s._slug, year: yearOf(s) })}
								onFocus={() => setFocus({ slug: s._slug, year: yearOf(s) })}
								onBlur={() => setFocus(null)}
								className={cn(
									"block h-full rounded-[3px] outline-none transition-[opacity,transform] duration-200 ease-out",
									"focus-visible:ring-1 focus-visible:ring-white",
									liquor.measured
										? "shadow-[inset_0_1px_0_rgb(255_255_255/0.22),inset_0_-6px_8px_-4px_rgb(0_0_0/0.35)]"
										: // no cup photo, so no color to claim: an empty cup
										  "ring-1 ring-inset ring-white/[0.14] bg-[repeating-linear-gradient(135deg,rgb(255_242_202/0.13)_0_1px,transparent_1px_4px)]",
									!inFocus(s) && "opacity-30",
									focus && inFocus(s) && "-translate-y-[3px]"
								)}
								style={liquor.measured ? { backgroundColor: liquor.hex } : undefined}
							/>
						</motion.li>
					)
				})}
			</ol>

			{years.length > 1 && (
				<div aria-hidden className="flex items-start gap-[2px] h-9 mt-3">
					{years.map((y) => {
						const n = counts.get(y) ?? 0
						const ghost = all.get(y) ?? 0
						const on = !focus || focus.year === y
						return (
							<div
								key={y}
								className="relative flex-1 h-full"
								onPointerEnter={() => n > 0 && setFocus({ slug: null, year: y })}
							>
								<span
									className="absolute inset-x-0 top-0 rounded-[1px] bg-white/[0.07]"
									style={{ height: ghost ? `${(ghost / max) * 100}%` : 1 }}
								/>
								{n > 0 && (
									<span
										className="absolute inset-x-0 top-0 rounded-[1px] transition-opacity duration-200"
										style={{
											height: `${(n / max) * 100}%`,
											backgroundColor: model.accentText,
											opacity: on ? 1 : 0.25,
										}}
									/>
								)}
							</div>
						)
					})}
				</div>
			)}

			{/* the readout: the span at rest, the cup or year under the pointer otherwise */}
			<div aria-live="off" className="relative h-5 mt-2 text-xs text-white/60">
				<AnimatePresence initial={false}>
					<motion.p
						key={lit ? lit._slug : focus?.year ?? "rest"}
						className="absolute inset-0 flex items-baseline justify-between gap-4 whitespace-nowrap"
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						transition={{ duration: 0.12 }}
					>
						{lit ? (
							<>
								<span className="truncate text-white/90">
									<span className="mr-2 tabular-nums text-white/60">{yearOf(lit) ?? "undated"}</span>
									{lit.title}
								</span>
								<span className="shrink-0">
									{getLiquorColor(lit._slug).measured
										? liquorName(getLiquorColor(lit._slug).hex)
										: "no photo of the cup"}
									{isRated(lit.rating) && (
										<span className="ml-3 tabular-nums text-white/90">{Math.round(lit.rating)}</span>
									)}
								</span>
							</>
						) : focus?.year ? (
							<span className="text-white/90">
								<span className="mr-2 tabular-nums text-white/60">{focus.year}</span>
								{counts.get(focus.year)} of the {all.get(focus.year)} in the log
							</span>
						) : (
							<>
								<span className="tabular-nums">{years[0]}</span>
								<span className="tabular-nums">{years[years.length - 1]}</span>
							</>
						)}
					</motion.p>
				</AnimatePresence>
			</div>
		</div>
	)
}

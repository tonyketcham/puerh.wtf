"use client"

import { useEffect, useMemo } from "react"
import { useAtomValue, useSetAtom } from "jotai"
import { compareSlugAtom, explorerSessionsAtom, sessionAtom } from "@/lib/store/sessionAtom"
import { getLiquorColor } from "@/lib/liquor"
import { leans, nearestByFlavor } from "@/lib/flavorLeans"
import { flavorMidpoint } from "@/lib/sessionScores"
import { radarAccent, CENTER, RADIUS, polygonPoints } from "@/lib/components/dataviz/radar/geometry"
import { FLAVOR_AXES, type ExplorerSession, type SessionFlavorAxes } from "@/lib/types/session"
import { buildLink } from "@/lib/utils/BuildLinkToGivenCollectionNode"
import { sentence } from "@/lib/utils/sentence"
import { cn } from "@/lib/utils/cn"
import SessionLink from "./SessionLink"

/**
 * Where to go once the notes run out: the teas whose flavor shape sits closest to this one, each
 * with how it differs, then the sessions poured just before and just after. Pointing at a
 * neighbour lays its shape over this tea's on the big radar, the same overlay as dragging it
 * there; leaving takes it off again.
 */
export default function SessionNext() {
	const session = useAtomValue(sessionAtom)
	const all = useAtomValue(explorerSessionsAtom)
	const setCompare = useSetAtom(compareSlugAtom)
	const slug = session?._slug

	const near = useMemo(
		() => (session ? nearestByFlavor(session._slug, session.flavor_axes, all) : []),
		[session, all]
	)
	const { before, after } = useMemo(() => {
		const log = [...all].sort((a, b) => a.date.localeCompare(b.date))
		const i = log.findIndex((s) => s._slug === slug)
		return { before: i > 0 ? log[i - 1] : null, after: i >= 0 ? log[i + 1] ?? null : null }
	}, [all, slug])

	// a preview left on by an unmount mid-hover would greet the next tea
	useEffect(() => () => setCompare(null), [slug, setCompare])

	if (!session) return null
	const lay = (other: string) => setCompare(other)
	const lift = (other: string) => setCompare((now) => (now === other ? null : now))

	return (
		<nav aria-label="More sessions" className="space-y-10" data-recording-key="session-next">
			{near.length > 0 && (
				<section aria-labelledby="near-h" className="space-y-4">
					<h2 id="near-h" className="text-[22px] leading-none text-white">
						Closest in the cup
					</h2>
					<ul className="border-t border-white/[0.08]">
						{near.map((s) => (
							<li key={s._slug} className="border-b border-white/[0.08]">
								<SessionLink
									slug={s._slug}
									href={buildLink(s)}
									onPointerEnter={(e) => e.pointerType === "mouse" && lay(s._slug)}
									onPointerLeave={() => lift(s._slug)}
									onFocus={(e) => e.currentTarget.matches(":focus-visible") && lay(s._slug)}
									onBlur={() => lift(s._slug)}
									className="group grid grid-cols-[4rem_minmax(0,1fr)_auto] items-center gap-x-5 py-3 rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-white/50"
								>
									<Overlay own={session.flavor_axes ?? null} other={s} />
									<span className="min-w-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-1.5 group-focus-visible:translate-x-1.5">
										<span
											data-morph-title
											className="block text-[19px] leading-tight truncate text-white/90 transition-colors group-hover:text-white"
										>
											{s.title}
										</span>
										<span className="block mt-1 text-[13px] leading-snug text-white/65">
											{difference(s.flavor_axes ?? null, session.flavor_axes ?? null)}
										</span>
									</span>
									<span className="text-sm tabular-nums text-white/65">{s.production_year}</span>
								</SessionLink>
							</li>
						))}
					</ul>
				</section>
			)}

			{(before || after) && (
				<div className="grid grid-cols-2 gap-6">
					{before ? <Step session={before} label="The session before" /> : <span />}
					{after && <Step session={after} label="The session after" end />}
				</div>
			)}
		</nav>
	)
}

function Step({ session, label, end }: { session: ExplorerSession; label: string; end?: boolean }) {
	return (
		<SessionLink
			slug={session._slug}
			href={buildLink(session)}
			className={cn(
				"group min-w-0 rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-white/50",
				end && "text-right"
			)}
		>
			<span className="block text-[13px] text-white/60">{label}</span>
			<span
				data-morph-title
				className="block mt-1 text-[17px] leading-snug text-white/85 text-pretty transition-colors group-hover:text-white"
			>
				{session.title}
			</span>
		</SessionLink>
	)
}

/** "More wood and spice, less fruit": the neighbour against the tea you just read. */
function difference(other: SessionFlavorAxes | null, own: SessionFlavorAxes | null) {
	const { more, less } = leans(other, own, { min: 1 })
	if (!more.length && !less.length) return "Nearly the same shape"
	const parts = [more.length && `more ${sentence(more)}`, less.length && `less ${sentence(less)}`]
		.filter(Boolean)
		.join(", ")
	return parts.charAt(0).toUpperCase() + parts.slice(1)
}

const PAD = 4
const BOX = `${CENTER - RADIUS - PAD} ${CENTER - RADIUS - PAD} ${(RADIUS + PAD) * 2} ${(RADIUS + PAD) * 2}`
const RIM = polygonPoints(FLAVOR_AXES.map(() => 10))
const shape = (axes: SessionFlavorAxes) =>
	polygonPoints(FLAVOR_AXES.map((axis) => flavorMidpoint(axes, axis)))

/** This tea's shape as a dashed outline, the neighbour's filled over it. */
function Overlay({ own, other }: { own: SessionFlavorAxes | null; other: ExplorerSession }) {
	const color = radarAccent(getLiquorColor(other._slug))
	return (
		<svg aria-hidden viewBox={BOX} className="size-16" fill="none">
			<polygon points={RIM} stroke="rgb(255 255 255 / 0.12)" vectorEffect="non-scaling-stroke" />
			{other.flavor_axes && (
				<polygon
					points={shape(other.flavor_axes)}
					stroke={color}
					fill={color}
					strokeWidth={1.25}
					strokeLinejoin="round"
					vectorEffect="non-scaling-stroke"
					className="[fill-opacity:0.2] transition-[fill-opacity] duration-300 group-hover:[fill-opacity:0.45]"
				/>
			)}
			{own && (
				<polygon
					points={shape(own)}
					stroke="rgb(255 255 255 / 0.75)"
					strokeWidth={1}
					strokeDasharray="2 2"
					strokeLinejoin="round"
					vectorEffect="non-scaling-stroke"
				/>
			)}
		</svg>
	)
}

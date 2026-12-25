"use client"

import ResponsiveImage from "@/lib/components/ResponsiveImage"
import { Suspense, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from "motion/react"
import Hatch from "@/lib/components/entity/Hatch"
import OriginMap, { hasDetail } from "@/lib/components/map/OriginMap"
import OriginsMap from "@/lib/components/map/OriginsMap"
import type { MapPoint } from "@/lib/components/map/points"
import { entityKeys } from "@/lib/relations"
import { cn } from "@/lib/utils/cn"
import { ContourFadeContext, type ContourFade } from "@/lib/components/map/contourFade"
import type { EntityPageData } from "@/lib/content/entities"
import DotMap, { type DotMapPoint } from "./DotMap"
import VesselHero from "@/lib/components/entity/vessel/VesselHero"
import VendorMark from "@/lib/components/entity/VendorMark"
import LeafGlyph, { leafSize } from "./LeafGlyph"
import type { EntityModel } from "./model"
import { ORIGIN_MAP_CLASS, originMapTransitionName } from "./viewTransition"

const EASE = [0.22, 1, 0.36, 1] as const

/**
 * The hero under the title (plan §3.2), per kind:
 * - origin: the zoomed contour map (its inset, with Tanaka relief and one ring per session; a
 *   county or province frames the places within it), beside coordinates, precision and the
 *   garden elevations on a scale
 * - vendor: logo, city, links and a dot-map of the origins they sourced
 * - style / category: the description's lead as prose, beside where it grows
 * - cultivar: hanzi and the leaf-size glyph beside the lead
 * - vessel: the vessel in use beside its spec, mean brew and rotation (VesselHero)
 */
export default function Hero({
	data,
	model,
	lead,
	points,
	mapPoints = [],
}: {
	data: EntityPageData
	model: EntityModel
	lead?: ReactNode
	points: DotMapPoint[]
	/** origins: every placed origin, projected (for nodes without an inset) */
	mapPoints?: MapPoint[]
}) {
	switch (data.kind) {
		case "origin":
			return <OriginHero data={data} model={model} mapPoints={mapPoints} />
		case "vendor":
			return <VendorHero data={data} model={model} points={points} />
		case "style":
		case "category":
			return <StyleHero data={data} model={model} lead={lead} points={points} />
		case "cultivar":
			return <CultivarHero data={data} lead={lead} points={points} model={model} />
		case "vessel":
			return <VesselHero data={data} model={model} lead={lead} />
	}
}

// ---------------------------------------------------------------------------
// Origin
// ---------------------------------------------------------------------------

const ELEV_MAX = 2600

/** Scroll-linked relief (plan §3.2 Motion): how far the map leans back, and what the plain
 * contours fade to, once the hero has scrolled away. */
const TILT_DEG = 6
const MINOR_FLOOR = 0.15

/**
 * As the hero scrolls up out of view the map leans back very slightly (rotateX 0 → 6°) and
 * its plain contours fade toward the index lines, as a printed map read at an angle. Springs
 * on the scroll position, so a flick settles instead of snapping. Reduced motion: flat and
 * fully drawn.
 */
function useHeroRelief() {
	const ref = useRef<HTMLDivElement>(null)
	const reduce = useReducedMotion() ?? false
	const { scrollYProgress } = useScroll({ target: ref, offset: ["start 0.3", "end start"] })
	const progress = useSpring(scrollYProgress, { stiffness: 220, damping: 40, mass: 0.6 })
	const rotateX = useTransform(progress, [0, 1], [0, TILT_DEG])
	const minor = useTransform(progress, [0, 0.8], [1, MINOR_FLOOR])
	const style = reduce
		? undefined
		: ({
				rotateX,
				transformPerspective: 900,
				transformOrigin: "50% 100%",
		  } as unknown as CSSProperties)
	// the fade reaches the map through context (map/contourFade.ts), not a CSS variable here
	const fade = useMemo<ContourFade | null>(
		() => (reduce ? null : { minor, floor: MINOR_FLOOR }),
		[reduce, minor]
	)
	return [ref, style, fade] as const
}

function OriginHero({
	data,
	model,
	mapPoints,
}: {
	data: EntityPageData
	model: EntityModel
	mapPoints: MapPoint[]
}) {
	const geo = data.geo
	const placed = !!geo && data.originKind !== "unknown"
	const rings = model.stats.liquor.slice(0, 14)
	const source = data.facts.find((f) => f.label === "source")
	const inset = placed && hasDetail([{ slug: data.slug }])
	const [reliefRef, reliefStyle, contourFade] = useHeroRelief()
	// a node too coarse for an inset (a county, a province, a country): frame its points
	const fit = useMemo(
		() => (inset || !placed ? [] : framePoints(mapPoints, data.slug)),
		[inset, placed, mapPoints, data.slug]
	)
	const heroName = {
		viewTransitionName: originMapTransitionName(data.slug),
		viewTransitionClass: ORIGIN_MAP_CLASS,
	} as CSSProperties
	const comment = placed
		? `${[data.hanzi, data.title].filter(Boolean).join(" ")}${
				inset ? "" : fit.length > 1 || fit[0] !== data.slug ? ` · ${fit.length} places within` : ""
		  }`
		: "Terra incognita. Nobody has said where this is."
	const caption = (
		<span className="block px-1 py-0.5 -ml-0.5 rounded-[3px] bg-[#121012]/80 text-[11px] leading-snug text-white/60 map-label pointer-events-none truncate">
			{comment}
		</span>
	)

	return (
		<div
			data-slot="origin-hero-map"
			className="relative grid overflow-hidden rounded-lg ring-1 ring-inset ring-white/[0.07] @xl/editor:grid-cols-[minmax(0,1fr)_220px]"
		>
			{/* the zoomed contour map (plan §3.2, §4.5); a Properties or peek inset grows into it */}
			<motion.div
				ref={reliefRef}
				className="relative h-64"
				style={reliefStyle}
				data-contour-fade={contourFade ? "" : undefined}
			>
				<ContourFadeContext.Provider value={contourFade}>
				{inset ? (
					<OriginMap
						origins={[{ slug: data.slug, title: data.title, hanzi: data.hanzi }]}
						rings={rings}
						gardens={geo!.elevation_m ?? null}
						accent={model.accentText}
						variant="hero"
						drawKey={data.slug}
						heroSlug={data.slug}
						caption={caption}
						className="absolute inset-0"
						recordingKey="origin-hero-map"
					/>
				) : fit.length ? (
					<div className="absolute inset-0" style={heroName}>
						<Suspense fallback={null}>
							<OriginsMap
								points={mapPoints}
								mode="hero"
								fit={fit}
								caption={caption}
								className="absolute inset-0"
								recordingKey="origin-hero-map"
							/>
						</Suspense>
					</div>
				) : (
					<>
						<Hatch className="absolute inset-0 w-full h-full" spacing={7} />
						<span className="absolute text-2xl -translate-x-1/2 -translate-y-1/2 left-1/2 top-1/2 text-[#fff2ca]/40">
							?
						</span>
						<p className="absolute left-3 top-2.5">{caption}</p>
					</>
				)}
				</ContourFadeContext.Provider>
			</motion.div>

			<dl className="grid grid-cols-1 @sm/editor:grid-cols-2 @xl/editor:flex @xl/editor:flex-col justify-center gap-x-6 gap-y-3 px-5 py-4 border-t @xl/editor:border-t-0 @xl/editor:border-l border-white/[0.06] text-xs">
				<HeroFact label="gardens at">
					<ElevationScale range={geo?.elevation_m ?? null} color={model.accentText} />
				</HeroFact>
				{source?.href && (
					<HeroFact label="source">
						<a
							href={source.href}
							target="_blank"
							rel="noopener"
							title={source.href}
							className="block truncate rounded-sm underline decoration-white/25 underline-offset-[3px] outline-none hover:decoration-white/70 focus-visible:ring-1 focus-visible:ring-white/40"
						>
							{source.value}
						</a>
					</HeroFact>
				)}
				{data.groups.length > 0 && (
					<HeroFact label="one of">
						{data.groups.map((g) => g.replace(/-/g, " ")).join(", ")}
					</HeroFact>
				)}
			</dl>
		</div>
	)
}

/** 0 → 2,600 m as a vertical-ish ruler laid flat, the garden band lit. */
function ElevationScale({ range, color }: { range: [number, number] | null; color: string }) {
	const reduce = useReducedMotion() ?? false
	if (!range) return <span className="text-white/50">unrecorded</span>
	const [lo, hi] = range
	const left = (Math.min(lo, ELEV_MAX) / ELEV_MAX) * 100
	const width = Math.max(1.5, ((Math.min(hi, ELEV_MAX) - Math.min(lo, ELEV_MAX)) / ELEV_MAX) * 100)
	return (
		<span className="block space-y-1">
			<span className="tabular-nums">
				{lo.toLocaleString("en-US")}
				{hi !== lo && `–${hi.toLocaleString("en-US")}`} m
			</span>
			<span aria-hidden className="relative block h-1.5 rounded-full bg-white/[0.05]">
				{[1000, 2000].map((m) => (
					<span
						key={m}
						className="absolute inset-y-0 w-px bg-white/15"
						style={{ left: `${(m / ELEV_MAX) * 100}%` }}
					/>
				))}
				<motion.span
					className="absolute inset-y-0 rounded-full origin-left"
					style={{ left: `${left}%`, width: `${width}%`, backgroundColor: color }}
					initial={reduce ? { opacity: 0 } : { scaleX: 0 }}
					animate={reduce ? { opacity: 1 } : { scaleX: 1 }}
					transition={{ duration: 0.6, ease: EASE, delay: 0.4 }}
				/>
			</span>
		</span>
	)
}

/** What an origin hero frames: the places within it, or (with none) the node itself. */
function framePoints(points: MapPoint[], slug: string): string[] {
	const within = points.filter((p) => p.ancestors.includes(slug)).map((p) => p.slug)
	return within.length ? within : points.filter((p) => p.slug === slug).map((p) => p.slug)
}

// ---------------------------------------------------------------------------
// Vendor
// ---------------------------------------------------------------------------

function VendorHero({
	data,
	model,
	points,
}: {
	data: EntityPageData
	model: EntityModel
	points: DotMapPoint[]
}) {
	return (
		<div className="grid grid-cols-1 overflow-hidden rounded-lg ring-1 ring-inset ring-white/[0.07] @lg/editor:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
			<div className="flex items-center gap-4 p-5">
				<VendorMark src={data.image} title={data.title} sizes="64px" className="size-16 text-2xl" />
				<div className="min-w-0 text-sm">
					{data.links.length > 0 && (
						<ul className="space-y-1">
							{data.links.map((l) => (
								<li key={l.href}>
									<a
										href={l.href}
										target="_blank"
										rel="noopener"
										className="group/out inline-flex items-baseline gap-1.5 rounded-sm outline-none text-white/75 transition-colors hover:text-white focus-visible:ring-1 focus-visible:ring-white/40"
									>
										{l.label === "website" ? hostOf(l.href) : l.label}
										<span
											aria-hidden
											className="text-white/40 transition-transform duration-200 ease-out group-hover/out:translate-x-0.5 group-hover/out:-translate-y-0.5"
										>
											↗
										</span>
									</a>
								</li>
							))}
						</ul>
					)}
				</div>
			</div>
			<div className="relative border-t @lg/editor:border-t-0 @lg/editor:border-l border-white/[0.06] min-h-36">
				{points.length ? (
					<>
						<DotMap
							points={points}
							width={360}
							height={150}
							labels={4}
							accent={model.accentText}
							recordingKey="vendor-sourcing-map"
						/>
						<p className="absolute left-4 top-3 text-[11px] text-white/60">Where their tea grew</p>
					</>
				) : (
					<>
						<Hatch className="absolute inset-0 w-full h-full" spacing={7} />
						<p className="absolute left-4 top-3 text-[11px] text-white/60">
							They don’t say where it grew
						</p>
					</>
				)}
			</div>
		</div>
	)
}

// ---------------------------------------------------------------------------
// Style / category
// ---------------------------------------------------------------------------

function StyleHero({
	data,
	model,
	lead,
	points,
}: {
	data: EntityPageData
	model: EntityModel
	lead?: ReactNode
	/** the group's origins, each in its sessions' blended liquor */
	points: DotMapPoint[]
}) {
	// sessions with no surveyed origin among the dots (blends, undisclosed gardens)
	const unplaced = useMemo(() => {
		const slugs = new Set(points.map((p) => p.slug))
		return model.sessions.filter(
			(s) => !entityKeys(s, "origin", { rollup: false }).some((k) => slugs.has(k))
		).length
	}, [points, model.sessions])
	return (
		<div className="grid grid-cols-1 overflow-hidden rounded-lg ring-1 ring-inset ring-white/[0.07] @lg/editor:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
			<div className="px-6 py-6">
				{lead ? (
					<div className="text-[17px] leading-[1.55] max-w-[38ch] text-white/85 text-pretty">{lead}</div>
				) : (
					<p className="text-[15px] text-white/60">Nothing written about this one yet.</p>
				)}
			</div>
			{/* where the group grows (plan §2.4): only its own rings */}
			<div className="relative border-t @lg/editor:border-t-0 @lg/editor:border-l border-white/[0.06] min-h-52">
				{points.length ? (
					<>
						<div className="absolute inset-x-0 flex items-center top-7 bottom-6">
							<DotMap
								points={points}
								width={300}
								height={170}
								labels={3}
								accent={model.accentText}
								recordingKey={`${data.kind}-origins-map`}
							/>
						</div>
						<p className="absolute left-4 top-3 text-[11px] text-white/60 pointer-events-none">
							{points.length === 1 ? "Grown in one place" : `Grown in ${points.length} places`}
						</p>
						{unplaced > 0 && (
							<p className="absolute left-4 bottom-2.5 text-[11px] text-white/50 pointer-events-none">
								{`${unplaced} more ${unplaced === 1 ? "is a blend or doesn’t" : "are blends or don’t"} say`}
							</p>
						)}
					</>
				) : (
					<>
						<Hatch className="absolute inset-0 w-full h-full" spacing={7} />
						<p className="absolute left-4 top-3 text-[11px] text-white/60">
							{model.sessions.length ? "Blends, with no gardens named" : "Not tasted yet"}
						</p>
					</>
				)}
			</div>
		</div>
	)
}

// ---------------------------------------------------------------------------
// Cultivar
// ---------------------------------------------------------------------------

function CultivarHero({
	data,
	model,
	lead,
	points,
}: {
	data: EntityPageData
	model: EntityModel
	lead?: ReactNode
	points: DotMapPoint[]
}) {
	const size = leafSize(data.title)
	return (
		<div className="grid grid-cols-1 overflow-hidden rounded-lg ring-1 ring-inset ring-white/[0.07] @lg/editor:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
			<div className="flex gap-5 px-6 py-5">
				<div className="flex flex-col items-center gap-2 shrink-0">
					{data.hanzi ? (
						<span
							lang="zh"
							className="text-3xl leading-none text-white/70 [writing-mode:vertical-rl]"
						>
							{data.hanzi}
						</span>
					) : null}
					<LeafGlyph size={size} color={model.accentText} className="w-10" />
					<span className="text-[11px] text-white/50">{size ? `${size} leaf` : "leaf size unknown"}</span>
				</div>
				<div
					className={cn(
						"min-w-0 text-[15px] leading-relaxed text-white/80",
						!lead && "text-sm text-white/60"
					)}
				>
					{lead ?? "No description yet."}
				</div>
			</div>
			<div className="relative border-t @lg/editor:border-t-0 @lg/editor:border-l border-white/[0.06] min-h-32">
				{points.length ? (
					<>
						<DotMap points={points} width={300} height={140} labels={3} accent={model.accentText} />
						<p className="absolute left-4 top-3 text-[11px] text-white/60">Where it grows</p>
					</>
				) : (
					<>
						<Hatch className="absolute inset-0 w-full h-full" spacing={7} />
						<p className="absolute left-4 top-3 text-[11px] text-white/60">
							No mapped gardens yet
						</p>
					</>
				)}
			</div>
		</div>
	)
}

// ---------------------------------------------------------------------------

function HeroFact({
	label,
	className,
	children,
}: {
	label: string
	className?: string
	children: ReactNode
}) {
	return (
		<div className={cn("grid grid-cols-[4.5rem_minmax(0,1fr)] items-baseline gap-2", className)}>
			<dt className="text-xs text-white/55">{label}</dt>
			<dd className="min-w-0 text-white/80">{children}</dd>
		</div>
	)
}

const hostOf = (href: string) => {
	try {
		return new URL(href).hostname.replace(/^www\./, "")
	} catch {
		return href
	}
}

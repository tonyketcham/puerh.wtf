import type { CSSProperties, ReactNode } from "react"
import localFont from "next/font/local"
import { hasFinishProfile } from "@/lib/sessionScores"
import { cn } from "@/lib/utils/cn"
import CardRadar from "./CardRadar"
import FitTitle from "./FitTitle"
import { SHARE_CARD_SIZE, type CardCell, type SessionCardModel, type SiteCardModel } from "./model"
import "./share-card.css"

/** 普洱茶記, the home hero's title column: the same 1.4 KB subset (scripts/hero-font.mjs) */
const heroSc = localFont({
	src: "../../../../static/fonts/Hero_SC/hero-sc.woff2",
	weight: "600",
	display: "block",
})

/*
  The sheet, in px. A card is a fixed 1200 × 630 artboard that is photographed, never laid out
  responsively, so its measures are stated outright:

    40 px margins, registration marks in them
    a fine-print strip and ruler across the top (to y 66)
    the label: an optional hanzi column, then title / excerpt / provenance  (y 88 to 462)
    the spec strip under it                                                 (y 478 to 590)
    the figure, full height on the right: a photo, or the flavor radar      (y 88 to 590)
*/
const MARGIN = 40
const TOP = 88
const STRIP_TOP = 478
const BOTTOM = SHARE_CARD_SIZE.height - MARGIN
const RIGHT = SHARE_CARD_SIZE.width - MARGIN

/**
 * The smallest a session's title is ever set, in px of Rock 3D on the 1200 px sheet (about 29 px
 * where a chat app shows the card at 500). The tea's name is the point of the card: below this
 * the rest of the label yields instead (see FitTitle).
 */
const TITLE_FLOOR = 70

/*
  A session's sheet can pull its figure in to give the label width (--fl, see share-card.css), so
  what hangs off that edge is stated against it: the label and strip end a 28 px gutter short of it.
*/
const FIGURE_LEFT = "var(--fl)"
const FIGURE_WIDTH = `calc(${RIGHT}px - var(--fl))`
const LABEL_WIDTH = `calc(var(--fl) - ${28 + MARGIN}px)`

const ink = (alpha: number) => `rgb(var(--card-ink) / ${alpha})`

/* ---------------------------------------------------------------------------------------------- */

export function SessionShareCard({ model: m }: { model: SessionCardModel }) {
	// where the figure starts: as designed, and pulled in when the title needs the width (see Sheet)
	const figure = m.photo ? { full: 736, compact: 796 } : { full: 676, compact: 748 }
	const hasFinish = hasFinishProfile(m.flavor)
	const caption = m.photo
		? [`fig. ${m.photo.index}/${m.photo.count}`, clip(m.photo.alt, 34)].filter(Boolean).join(" · ")
		: m.flavor
		? hasFinish
			? "fig. flavor radar · start filled · finish dashed"
			: "fig. flavor radar"
		: null

	return (
		<Sheet
			slug={m.slug}
			model={m}
			figure={figure}
			left={m.date ? "a tea log · session" : "a tea log"}
			right={m.date && `steeped ${m.date}`}
		>
			{/* the label */}
			<div className="absolute flex" style={{ left: MARGIN, top: TOP, width: LABEL_WIDTH, height: 462 - TOP }}>
				{m.hanzi && <HanziColumn text={m.hanzi} className="share-card-hanzi" lang="zh-Hans" />}

				<div data-fit-column className="flex flex-col flex-1 h-full min-w-0 overflow-hidden">
					{m.meta.length > 0 && (
						<p className="flex items-center gap-3 shrink-0 text-[18px] leading-[26px] tracking-[0.1em] uppercase whitespace-nowrap text-white/60">
							{m.metaColor && (
								<span aria-hidden className="w-[5px] h-[18px] rounded-[1px]" style={{ backgroundColor: m.metaColor }} />
							)}
							<span className="truncate">
								{m.meta.map((part, i) => (
									<span key={part}>
										{i > 0 && <span className="text-white/25"> · </span>}
										<span className={i > 0 ? "text-white/45" : undefined}>{part}</span>
									</span>
								))}
							</span>
						</p>
					)}

					{/* the vintage leads in the liquor's colour; lines after the first step in, as the home
					    hero's title does */}
					<FitTitle
						min={46}
						max={148}
						floor={TITLE_FLOOR}
						className="shrink-0 mt-[14px] font-rock-3d leading-[0.92] text-white text-shadow-2xl pl-[0.45em] -indent-[0.45em] pr-[0.06em] pt-[0.06em]"
					>
						{m.year && <span style={{ color: m.liquor?.ink ?? m.accent }}>{m.year} </span>}
						{m.title}
					</FitTitle>

					{m.excerpt && (
						<p className="shrink-0 mt-[16px] text-[26px] leading-[1.38] text-white/75 text-pretty share-card-excerpt">
							{m.excerpt}
						</p>
					)}

					<span className="flex-1 min-h-[22px]" />

					{/* one line of fine print; a part that doesn't fit wraps out of sight whole, never cut mid-word */}
					{m.provenance.length > 0 && (
						<p className="flex flex-wrap shrink-0 h-[26px] overflow-hidden gap-x-[0.6em] text-[18px] leading-[26px] text-white/45">
							{m.provenance.map((part, i) => (
								<span key={part} className="whitespace-nowrap">
									{i > 0 && <span className="text-white/20">· </span>}
									{part}
								</span>
							))}
						</p>
					)}
				</div>
			</div>

			{/* the spec strip, with the cup's shape leading it when the figure is a photo */}
			<Strip cells={m.cells} width={LABEL_WIDTH}>
				{m.photo && m.flavor && (
					<div className="grid shrink-0 place-items-center w-[112px] pr-[10px]">
						<CardRadar data={m.flavor} color={m.accent} radius={42} />
					</div>
				)}
			</Strip>

			{/* the figure */}
			{m.photo ? (
				<div className="absolute" style={{ left: FIGURE_LEFT, top: TOP, width: FIGURE_WIDTH, height: BOTTOM - TOP }}>
					{/* eslint-disable-next-line @next/next/no-img-element */}
					<img src={m.photo.src} alt="" className="block object-cover w-full h-full" />
					<span aria-hidden className="absolute inset-0" style={{ boxShadow: `inset 0 0 0 1px ${ink(0.14)}` }} />
					{/* the liquor, pulled along the photo's foot as the site's cards do */}
					{m.liquor && <span aria-hidden className="absolute inset-x-0 bottom-0 h-[10px]" style={{ backgroundColor: m.liquor.hex }} />}
					<CropMarks />
				</div>
			) : (
				<div
					className="absolute grid place-items-center"
					style={{ left: FIGURE_LEFT, top: TOP, width: FIGURE_WIDTH, height: BOTTOM - TOP, boxShadow: `inset 0 0 0 1px ${ink(0.1)}` }}
				>
					<CropMarks />
					{m.flavor ? (
						// drawn at both sizes; share-card.css shows the one the sheet has room for
						<div className="pb-[40px]">
							<div className="share-card-figure-full">
								<CardRadar data={m.flavor} color={m.accent} radius={158} labels />
							</div>
							<div className="share-card-figure-compact">
								<CardRadar data={m.flavor} color={m.accent} radius={122} labels />
							</div>
						</div>
					) : (
						<span className="text-[18px] text-white/30">{"// no flavor profile logged"}</span>
					)}
					{m.flavor && hasFinish && (
						<p className="absolute inset-x-0 bottom-[22px] flex justify-center items-center gap-9 text-[16px] tracking-[0.12em] uppercase text-white/50">
							<Key color={m.accent}>start</Key>
							<Key color={m.accent} dashed>
								finish
							</Key>
						</p>
					)}
				</div>
			)}

			{caption && <MarginNote>{caption}</MarginNote>}
		</Sheet>
	)
}

export function SiteShareCard({ model: m }: { model: SiteCardModel }) {
	const figureLeft = 736
	const cell = (RIGHT - figureLeft - 3 * 8) / 4

	return (
		<Sheet
			slug={m.slug}
			model={m}
			left={m.since ? `a tea log · kept since ${m.since}` : "a tea log"}
			right={m.lastSteeped && `last steeped ${m.lastSteeped}`}
		>
			<div className="absolute flex" style={{ left: MARGIN, top: TOP, width: figureLeft - 28 - MARGIN, height: 462 - TOP }}>
				{/* the wrapper's title column: 普洱茶記, "pu'er tea record" */}
				<HanziColumn text="普洱茶記" className={heroSc.className} lang="zh-Hant" />
				<div data-fit-column className="flex flex-col flex-1 h-full min-w-0 overflow-hidden">
					<FitTitle min={60} max={150} className="shrink-0 font-rock-3d leading-[0.92] text-white text-shadow-2xl pt-[0.06em]">
						<span className="block whitespace-nowrap">A tea</span>
						{/* the second line steps off the first, as on the home page */}
						<span className="block whitespace-nowrap pl-[0.9em]">log</span>
					</FitTitle>
					<p className="shrink-0 mt-[20px] text-[23px] leading-[1.45] text-white/70 text-pretty">
						…for documenting tea sessions to learn complexities like terroir in retrospect, while focusing
						more on an individual tea.
					</p>
					<span className="flex-1" />
				</div>
			</div>

			<Strip cells={m.cells} width={figureLeft - 28 - MARGIN} />

			{/* the cups the liquor colours were measured from, palest first */}
			<div className="absolute" style={{ left: figureLeft, top: TOP, width: RIGHT - figureLeft }}>
				<div className="relative grid grid-cols-4 gap-[8px]">
					{m.cups.map((cup) => (
						<div key={cup.slug} className="relative" style={{ height: cell }}>
							{/* eslint-disable-next-line @next/next/no-img-element */}
							<img src={cup.src} alt="" className="block object-cover w-full h-full" />
							<span aria-hidden className="absolute inset-x-0 bottom-0 h-[6px]" style={{ backgroundColor: cup.hex }} />
						</div>
					))}
					<CropMarks />
				</div>
				<div className="flex mt-[14px] h-[22px]">
					{m.ramp.map((hex, i) => (
						<span key={i} className="flex-1" style={{ backgroundColor: hex }} />
					))}
				</div>
				<p className="mt-[10px] text-[16px] leading-[22px] text-white/45 whitespace-nowrap">
					{`// ${m.ramp.length} liquors measured, pale to dark`}
				</p>
			</div>
			<MarginNote>{`fig. ${m.cups.length} of ${m.ramp.length} cups · ${m.sessions} sessions logged`}</MarginNote>
		</Sheet>
	)
}

/* ---------------------------------------------------------------------------------------------- */

/** The drawing-office sheet every card is set on: ground, column guides, fine-print strip, ruler, registration marks. */
function Sheet({
	slug,
	model,
	figure,
	left,
	right,
	children,
}: {
	slug: string
	model: unknown
	/** x of the figure's left edge, as designed and pulled in; given, the sheet can yield to its title */
	figure?: { full: number; compact: number }
	left: string
	right?: string | null
	children: ReactNode
}) {
	return (
		<article
			data-share-card={slug}
			// what the card was drawn from, for scripts/share-cards.mjs to hash
			data-card-inputs={JSON.stringify(model)}
			// what the sheet has given up so the title clears its floor: FitTitle steps it,
			// share-card.css says what each step costs
			data-yield={figure ? "0" : undefined}
			className="relative overflow-hidden share-card font-fira-code shrink-0"
			style={
				{
					...SHARE_CARD_SIZE,
					...(figure && { "--figure-left": `${figure.full}px`, "--figure-left-compact": `${figure.compact}px` }),
				} as CSSProperties
			}
		>
			{/* column guides: the sheet's twelve columns, faint */}
			<div aria-hidden className="absolute grid grid-cols-12" style={{ left: MARGIN, right: MARGIN, top: 66, bottom: MARGIN }}>
				{Array.from({ length: 12 }, (_, i) => (
					<span key={i} className="border-x" style={{ borderColor: ink(0.03) }} />
				))}
			</div>

			<Reg x={20} y={20} />
			<Reg x={SHARE_CARD_SIZE.width - 20} y={20} />
			<Reg x={20} y={SHARE_CARD_SIZE.height - 20} />
			<Reg x={SHARE_CARD_SIZE.width - 20} y={SHARE_CARD_SIZE.height - 20} />

			{/* the fine-print strip, then a ruler */}
			<div
				className="absolute flex items-baseline justify-between text-[17px] leading-[22px] uppercase tracking-[0.16em] text-white/45"
				style={{ left: MARGIN, right: MARGIN, top: 26 }}
			>
				<span className="flex items-baseline gap-[12px]">
					<span aria-hidden className="inline-block size-[11px] bg-crimson" />
					<span className="text-white/85">puerh.wtf</span>
					<span className="pl-[14px]">{left}</span>
				</span>
				{right && <span className="tabular-nums">{right}</span>}
			</div>
			<Ruler />

			{children}
		</article>
	)
}

/** A name set upright, top to bottom, in print red: how a wrapper sets its title column. */
function HanziColumn({ text, className, lang }: { text: string; className: string; lang: string }) {
	const chars = Array.from(text)
	// loud, as a wrapper prints its mountain; longer names step down so the column still fits.
	// A custom property, not a font-size, so a label that must yield can narrow it (share-card.css).
	const size = chars.length <= 2 ? 92 : chars.length === 3 ? 84 : chars.length === 4 ? 72 : chars.length === 5 ? 60 : 48
	return (
		<p
			lang={lang}
			className={cn(
				"flex flex-col shrink-0 mr-[26px] pr-[22px] border-r leading-[1.12] text-crimson share-card-hanzi-column",
				className
			)}
			style={{ "--hanzi-size": `${size}px`, borderColor: "rgb(216 69 47 / 0.45)" } as CSSProperties}
		>
			{chars.map((ch, i) => (
				<span key={i} className="block">
					{ch}
				</span>
			))}
		</p>
	)
}

/** What the session logged, as label / figure / note cells between two hairlines. */
function Strip({ cells, width, children }: { cells: CardCell[]; width: number | string; children?: ReactNode }) {
	return (
		<div
			className="absolute flex border-y"
			style={{ left: MARGIN, top: STRIP_TOP, width, height: BOTTOM - STRIP_TOP, borderColor: ink(0.12) }}
		>
			{children}
			{cells.map((cell, i) => (
				<div
					key={cell.label}
					className={cn("flex flex-col flex-auto min-w-0 pt-[13px] px-[16px]", (i > 0 || children) && "border-l")}
					style={{ borderColor: ink(0.09) }}
				>
					<span className="text-[16px] leading-[18px] uppercase tracking-[0.16em] text-white/45">{cell.label}</span>
					{cell.swatch ? (
						<span className="block mt-[10px] h-[32px] w-full min-w-[96px]" style={{ backgroundColor: cell.swatch }} />
					) : (
						<span className="mt-[6px] text-[36px] leading-[38px] tracking-tight tabular-nums whitespace-nowrap text-white/90">
							{cell.value}
						</span>
					)}
					{cell.note && <span className="mt-[6px] text-[16px] leading-[18px] whitespace-nowrap text-white/45">{cell.note}</span>}
				</div>
			))}
		</div>
	)
}

/** Fine print run up the right margin, as a drawing's sheet notes are. */
function MarginNote({ children }: { children: ReactNode }) {
	return (
		<p
			className="absolute text-[14px] leading-none uppercase tracking-[0.16em] whitespace-nowrap text-white/35 [writing-mode:vertical-rl]"
			style={{ left: RIGHT + 9, top: TOP }}
		>
			{children}
		</p>
	)
}

function Key({ color, dashed, children }: { color: string; dashed?: boolean; children: ReactNode }) {
	return (
		<span className="flex items-center gap-[10px]">
			<svg aria-hidden width={34} height={14}>
				{dashed ? (
					<line x1={0} x2={34} y1={7} y2={7} stroke={color} strokeOpacity={0.75} strokeWidth={2} strokeDasharray="5 4" />
				) : (
					<rect x={0.5} y={1.5} width={33} height={11} fill={color} fillOpacity={0.3} stroke={color} strokeWidth={2} />
				)}
			</svg>
			{children}
		</span>
	)
}

/** Corner ticks just outside a figure, where a printer would trim it. */
function CropMarks() {
	const mark = "absolute size-[12px]"
	const color = ink(0.5)
	return (
		<>
			<span aria-hidden className={cn(mark, "-left-[7px] -top-[7px] border-l border-t")} style={{ borderColor: color }} />
			<span aria-hidden className={cn(mark, "-right-[7px] -top-[7px] border-r border-t")} style={{ borderColor: color }} />
			<span aria-hidden className={cn(mark, "-left-[7px] -bottom-[7px] border-l border-b")} style={{ borderColor: color }} />
			<span aria-hidden className={cn(mark, "-right-[7px] -bottom-[7px] border-r border-b")} style={{ borderColor: color }} />
		</>
	)
}

/** A registration mark in print red, centred on a point in the sheet's margin. */
function Reg({ x, y }: { x: number; y: number }) {
	return (
		<svg aria-hidden width={17} height={17} viewBox="0 0 17 17" className="absolute text-crimson" style={{ left: x - 8.5, top: y - 8.5 }}>
			<path d="M8.5 0V17M0 8.5H17" stroke="currentColor" strokeWidth={1} />
			<circle cx={8.5} cy={8.5} r={4} fill="none" stroke="currentColor" strokeWidth={1} />
		</svg>
	)
}

/** The hero's millimetre ruler at the card's scale: minor ticks every 8 px, majors every 80. */
function Ruler() {
	const width = RIGHT - MARGIN
	const ticks = Array.from(
		{ length: Math.floor(width / 8) + 1 },
		(_, i) => `M${i * 8 + 0.5} 0V${i % 10 === 0 ? 10 : i % 5 === 0 ? 6.5 : 3.5}`
	).join("")
	return (
		<svg aria-hidden className="absolute block" width={width + 1} height={10} style={{ left: MARGIN, top: 56 }}>
			<line x1={0} x2={width} y1={0.5} y2={0.5} stroke={ink(0.16)} />
			<path d={ticks} stroke={ink(0.22)} strokeWidth={1} />
		</svg>
	)
}

/** At most `max` characters, cut at a word when there is one to cut at. */
const clip = (text: string, max: number) => {
	const clean = text.trim().replace(/\s+/g, " ")
	if (clean.length <= max) return clean
	const cut = clean.slice(0, max - 1)
	const space = cut.lastIndexOf(" ")
	return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`
}

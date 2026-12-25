"use client"

import Link from "next/link"
import { useEffect, useMemo, useRef, type RefObject } from "react"
import { AnimatePresence, motion, useReducedMotion, useSpring, useTransform } from "motion/react"
import {
	brewSchedule,
	brewTotals,
	isUntouched,
	noteStageAt,
	plannedSeconds,
	steepQuotes,
	STAGE_CUE,
	type BrewClock,
	type BrewState,
	type SteepRecord,
} from "@/lib/brewAlong"
import type { LiquorColor, RGB } from "@/lib/liquor"
import { rgbCss } from "@/lib/liquor"
import { NOTE_STAGE_META } from "@/lib/noteStages"
import { formatAmount, formatSeconds, formatTemp, ordinal, ratio } from "@/lib/steeps"
import { FLAVOR_AXES, NOTE_STAGES, type SessionFull } from "@/lib/types/session"
import { cn } from "@/lib/utils/cn"
import { useFocusTrap } from "@/lib/utils/useFocusTrap"
import {
	polygonPoints,
	radarAccent,
	seriesFor,
	valuesAtPhase,
	type RadarAxisData,
} from "../dataviz/radar/geometry"
import SlidingText from "../session/SlidingText"
import BrewStage from "./BrewStage"
import { develop, liquorTone } from "./liquor"
import type { TableVessel } from "./vessel"
import "./brew.css"

const EASE = [0.22, 1, 0.36, 1] as const
/** steeps the ladder always shows, however short the session's write-up */
const LADDER_MIN = 8

export interface BrewAlongProps {
	session: SessionFull
	liquor: LiquorColor
	vessel: TableVessel
	state: BrewState
	/** seconds the steep on the leaf (or the next one) is timed for */
	planned: number
	clock: BrewClock | null
	sound: boolean
	stateRef: RefObject<BrewState>
	plannedRef: RefObject<number>
	onPrimary: () => void
	onRinse: () => void
	onNudge: (seconds: number) => void
	onFinish: () => void
	onReset: () => void
	onSound: () => void
	onClose: () => void
}

/**
 * The brew table: a session's logged brew, played back as a timer. Laid out like the home hero's
 * drawing-office sheet. The clock and its one big key on the left, the vessel in the middle, what
 * the log noticed at this point of the session on the right, and the ladder of steeps along the
 * bottom, each one landing as a cup of the colour it was poured off at.
 */
export default function BrewAlong({
	session,
	liquor,
	vessel,
	state,
	planned,
	clock,
	sound,
	stateRef,
	plannedRef,
	onPrimary,
	onRinse,
	onNudge,
	onFinish,
	onReset,
	onSound,
	onClose,
}: BrewAlongProps) {
	const reduce = useReducedMotion() ?? false
	const rootRef = useRef<HTMLDivElement>(null)
	const primaryRef = useRef<HTMLButtonElement>(null)
	useFocusTrap(rootRef)

	// the table takes the keyboard; hand focus back where it came from on the way out
	useEffect(() => {
		const before = document.activeElement as HTMLElement | null
		primaryRef.current?.focus({ preventScroll: true })
		const scroll = document.documentElement.style.overflow
		document.documentElement.style.overflow = "hidden"
		return () => {
			document.documentElement.style.overflow = scroll
			before?.focus?.({ preventScroll: true })
		}
	}, [])

	const brewing = session.brewing
	const schedule = brewSchedule(brewing)
	const steeping = state.phase === "steeping"
	const done = state.phase === "done"
	const untouched = isUntouched(state)
	const quotes = useMemo(() => steepQuotes(session._content?.html), [session._content?.html])
	const stage = noteStageAt(state, session.notes)
	// the cup in hand between steeps is the last one poured
	const cup = steeping
		? state.rinsing
			? 0
			: state.steep
		: state.log[state.log.length - 1]?.n ?? null
	const quote = cup != null ? quotes.get(cup) : undefined

	const steeps = Math.max(LADDER_MIN, state.steep + 1, ...quotes.keys())
	const progress = Math.min(1, Math.max(0, (state.steep - 1) / Math.max(1, steeps - 1)))

	const temp = formatTemp(brewing?.temperature)
	const grams = brewing?.material_amount ?? null
	const leafRatio = ratio(grams, brewing?.liquid_amount)
	const facts = [
		grams ? ["leaf", `${formatAmount(grams)} g`] : null,
		["water", `${Math.round(vessel.ml)} ml`],
		temp ? ["at", `${temp.c}°C / ${temp.f}°F`] : null,
		leafRatio ? ["ratio", leafRatio] : null,
		[
			"ladder",
			`${formatSeconds(schedule.first)} ${schedule.increment < 0 ? "−" : "+"} ${formatSeconds(
				Math.abs(schedule.increment)
			)}${schedule.logged ? "" : " (none logged)"}`,
		],
	].filter(Boolean) as [string, string][]

	const heading = done
		? "Spent"
		: untouched
		? "Dry leaf"
		: steeping && state.rinsing
		? "Rinse"
		: `Steep ${state.steep}`
	const status = done
		? "the leaf has given what it had"
		: steeping
		? clock?.over
			? "pour it off"
			: state.rinsing
			? "a flash, to wake the leaf"
			: "steeping"
		: untouched
		? "ready when the water is"
		: `next: the ${ordinal(state.steep)} steep`
	const idleSeconds = plannedSeconds(brewing, state.steep, state.offset)
	const stageLabel = `Wireframe drawing of the ${vessel.exact ? vessel.title : vessel.standIn}. ${
		steeping
			? `${state.rinsing ? "Rinsing" : `Steep ${state.steep}`}, ${clock?.text ?? ""}.`
			: "Empty, the leaf in it."
	}`

	const enter = (delay: number, y = 10) =>
		reduce
			? {
					initial: { opacity: 0 },
					animate: { opacity: 1 },
					transition: { duration: 0.2, delay: 0 },
			  }
			: {
					initial: { opacity: 0, y },
					animate: { opacity: 1, y: 0 },
					transition: { duration: 0.6, ease: EASE, delay },
			  }

	return (
		<motion.div
			ref={rootRef}
			role="dialog"
			aria-modal="true"
			aria-label={`Brew along: ${session.title}`}
			data-recording-key="brew-along"
			data-brew-phase={state.phase}
			className="surface-ink fixed inset-0 z-50 flex flex-col overflow-y-auto pointer-events-auto font-fira-code text-white lg:overflow-hidden"
			style={{
				backgroundColor: "#121012",
				backgroundImage:
					"linear-gradient(rgb(18 16 18 / 0.95), rgb(18 16 18 / 0.95)), url(/textures/grain.webp)",
				backgroundSize: "auto, 256px 256px",
			}}
			initial={{ opacity: 0 }}
			animate={{ opacity: 1 }}
			exit={{ opacity: 0 }}
			transition={{ duration: reduce ? 0.12 : 0.22 }}
		>
			<div className="relative flex flex-col w-full min-h-full gap-5 px-4 pt-4 pb-40 mx-auto max-w-[110rem] lg:h-full lg:gap-6 lg:px-10 lg:pt-7 lg:pb-7">
				{/* the fine-print strip, then a rule */}
				<motion.header
					{...enter(0, 0)}
					// on a phone the table scrolls: sound, end and close stay in reach
					className="shrink-0 max-lg:sticky max-lg:top-0 max-lg:z-20 max-lg:-mx-4 max-lg:-mt-4 max-lg:px-4 max-lg:bg-[#121012]"
				>
					<div className="flex items-baseline justify-between gap-4 pb-2 text-[11px] text-white/60 max-lg:items-center max-lg:pb-0">
						<span className="flex items-baseline min-w-0 gap-2">
							<span aria-hidden className="inline-block size-1.5 bg-crimson translate-y-[-1px]" />
							<span lang="zh-Hans" className="text-crimson tracking-[0.3em] text-[12px]">
								茶席
							</span>
							<span className="whitespace-nowrap text-white/60">brew along</span>
							<span className="hidden truncate normal-case tracking-normal text-white/50 sm:inline">
								{`${session.title}${
									session.production_year ? ` · ${session.production_year}` : ""
								}`}
							</span>
						</span>
						<span className="flex items-center gap-1 shrink-0 normal-case tracking-normal">
							<StripButton
								onClick={onSound}
								keyHint="M"
								pressed={sound}
								label={sound ? "sound on" : "sound off"}
							/>
							{!untouched && !done && (
								<StripButton onClick={onFinish} keyHint="E" label="end" more=" session" />
							)}
							<StripButton
								onClick={onClose}
								keyHint="Esc"
								label={steeping ? "notes" : "close"}
								more={steeping ? " (keeps time)" : undefined}
							/>
						</span>
					</div>
					<motion.div
						aria-hidden
						className="h-px origin-left bg-white/15"
						{...(reduce
							? {}
							: {
									initial: { scaleX: 0 },
									animate: { scaleX: 1 },
									transition: { duration: 0.9, ease: EASE },
							  })}
					/>
				</motion.header>

				<div className="grid gap-6 lg:flex-1 lg:min-h-0 lg:grid-cols-[minmax(17rem,23rem)_minmax(0,1fr)_minmax(15rem,21rem)] lg:grid-rows-[minmax(0,1fr)_auto] lg:gap-x-10 lg:gap-y-6">
					{/* the clock and its key */}
					<motion.section
						{...enter(0.08)}
						aria-label="Timer"
						className="flex flex-col order-2 min-w-0 lg:order-1 lg:justify-center"
					>
						<p className="text-[11px] text-white/50">
							{`${
								done
									? "session over"
									: untouched
									? "before the first water"
									: steeping
									? "water on the leaf"
									: `cup ${String(state.steep - 1).padStart(2, "0")} in hand`
							}`}
						</p>
						<h2 className="mt-1 font-rock-3d text-[2.6rem] leading-none text-[var(--liquor-text,#edc446)] xl:text-[3.25rem]">
							{heading}
						</h2>

						{done ? (
							<Receipt state={state} ml={vessel.ml} />
						) : (
							<>
								<div
									role="timer"
									aria-live="off"
									aria-label={
										steeping
											? `${clock?.over ? "over by" : "remaining"} ${clock?.text ?? ""}`
											: `${formatSeconds(idleSeconds)} planned`
									}
									data-recording-key="brew-clock"
									className={cn(
										"mt-3 text-[5.5rem] font-light leading-none tracking-[-0.04em] tabular-nums transition-colors duration-300 xl:text-[7.5rem]",
										steeping ? (clock?.over ? "text-crimson" : "text-white") : "text-white/50"
									)}
								>
									{steeping && clock ? (
										<SlidingText
											value={clock.over ? clock.seconds : -clock.seconds}
											text={clock.text}
										/>
									) : (
										<span>{`${Math.floor(idleSeconds / 60)}:${String(idleSeconds % 60).padStart(
											2,
											"0"
										)}`}</span>
									)}
								</div>
								<p
									// "pour it off" is said aloud when the steep comes due
									role="status"
									className={cn(
										"mt-2 text-xs transition-colors duration-300",
										steeping && clock?.over ? "text-crimson" : "text-white/65"
									)}
								>
									{status}
									{state.offset !== 0 && (
										<span className="text-white/50">{` · ladder ${
											state.offset > 0 ? "+" : "−"
										}${Math.abs(state.offset)} s`}</span>
									)}
								</p>
							</>
						)}

						<div className="fixed inset-x-0 bottom-0 z-10 flex flex-col gap-3 px-4 pt-6 pb-4 bg-gradient-to-t from-[#121012] from-75% to-transparent lg:static lg:mt-7 lg:p-0 lg:bg-none">
							<button
								ref={primaryRef}
								type="button"
								onClick={done ? onReset : onPrimary}
								data-recording-key="brew-primary"
								className={cn(
									"group relative flex items-center justify-between gap-4 w-full h-14 px-4 rounded-md outline-none shadow-key",
									"text-[var(--liquor-ink,#121012)] bg-[var(--liquor,#d9a441)] transition-[filter,transform] duration-150",
									"hover:brightness-110 active:translate-y-px active:brightness-95 focus-visible:ring-2 focus-visible:ring-white/70",
									steeping && clock?.over && "brew-due"
								)}
							>
								<span className="text-base font-medium">
									{done
										? "Brew it again"
										: steeping
										? "Pour it off"
										: untouched
										? "Pour"
										: `Pour the ${ordinal(state.steep)}`}
								</span>
								<kbd className="hidden px-2 py-1 text-[11px] rounded bg-black/15 font-fira-code lg:inline">
									space
								</kbd>
							</button>
							{!done && (
								<div className="flex flex-wrap items-center text-[11px] gap-x-1 gap-y-2 text-white/60">
									{untouched && <KeyButton onClick={onRinse} keyHint="R" label="rinse first" />}
									<KeyButton
										onClick={() => onNudge(-5)}
										keyHint="←"
										label="−5 s"
										title="Shorten this steep and the ones after it (Shift: 1 s)"
									/>
									<KeyButton
										onClick={() => onNudge(5)}
										keyHint="→"
										label="+5 s"
										title="Lengthen this steep and the ones after it (Shift: 1 s)"
									/>
								</div>
							)}
						</div>

						<dl className="hidden mt-8 text-[11px] grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 lg:grid">
							{facts.map(([k, v]) => (
								<div key={k} className="contents">
									<dt className="text-white/50">{k}</dt>
									<dd className="tabular-nums text-white/65">{v}</dd>
								</div>
							))}
						</dl>
					</motion.section>

					{/* the vessel */}
					<motion.figure
						{...enter(0.02, 0)}
						className="flex flex-col order-1 min-w-0 min-h-0 lg:order-2"
					>
						<div className="flex items-baseline justify-between gap-3 text-[11px] text-white/50">
							<span>
								{done
									? "The leaf is spent"
									: steeping
									? state.rinsing
										? "Rinsing"
										: `Steep ${state.steep}, on the leaf`
									: "Empty"}
							</span>
							<span className="hidden sm:inline">One turn of the dial is one steep</span>
						</div>
						<BrewStage
							key={vessel.spec.id}
							model={vessel.model}
							accent={vessel.spec.accent}
							liquor={liquor.rgb}
							fillMl={vessel.fillMl}
							ml={vessel.ml}
							grams={grams ?? 5}
							seed={session._slug}
							brew={stateRef}
							planned={plannedRef}
							label={stageLabel}
							className="flex-1 mt-2 h-[38svh] min-h-[240px] lg:h-auto"
						/>
						<figcaption className="flex flex-wrap items-baseline justify-between mt-2 text-xs gap-x-4 gap-y-1">
							<span className="flex items-baseline min-w-0 gap-2">
								{vessel.slug ? (
									<Link
										href={`/teaware/${vessel.slug}/`}
										onClick={onClose}
										className="text-white/85 underline decoration-white/20 underline-offset-4 hover:text-white hover:decoration-white/50"
									>
										{vessel.title}
									</Link>
								) : (
									<span className="text-white/85">{vessel.title}</span>
								)}
								{vessel.standIn && (
									<span className="text-[11px] text-white/50">{`not drawn yet: ${vessel.standIn} stands in`}</span>
								)}
							</span>
							<span className="text-[11px] text-white/50">drag to turn</span>
						</figcaption>
					</motion.figure>

					{/* what the log noticed here */}
					<motion.aside
						{...enter(0.14)}
						aria-label="From the log"
						className="flex flex-col order-4 min-w-0 min-h-0 lg:order-3 lg:overflow-y-auto lg:pr-1"
					>
						<p className="text-[11px] text-white/50">
							{"from the log"}
						</p>
						{stage ? (
							<ol className="mt-3 space-y-0.5">
								{NOTE_STAGES.filter((k) => session.notes?.[k]?.trim()).map((k) => {
									const on = k === stage
									return (
										<li
											key={k}
											aria-current={on ? "step" : undefined}
											className={cn(
												"relative pl-3 py-1.5 border-l transition-colors duration-500",
												on ? "border-[var(--liquor-text,#edc446)]" : "border-white/[0.08]"
											)}
										>
											<p
												className={cn(
													"text-[11px] transition-colors duration-500",
													on ? "text-[var(--liquor-text,#edc446)]" : "text-white/50"
												)}
											>
												{NOTE_STAGE_META[k].title.toLowerCase()}
												{on && <span className="text-white/50">{` · ${STAGE_CUE[k]}`}</span>}
											</p>
											<p
												className={cn(
													"text-[12.5px] leading-relaxed transition-colors duration-500",
													on ? "text-white/90" : "text-white/50"
												)}
											>
												{session.notes[k]}
											</p>
										</li>
									)
								})}
							</ol>
						) : (
							<p className="mt-3 text-xs text-white/50">
								No tasting notes were logged for this one.
							</p>
						)}

						<AnimatePresence mode="wait" initial={false}>
							{quote && (
								<motion.blockquote
									key={`${cup}:${quote}`}
									initial={{ opacity: 0, y: reduce ? 0 : 6 }}
									animate={{ opacity: 1, y: 0 }}
									exit={{ opacity: 0 }}
									transition={{ duration: 0.35, ease: EASE }}
									className="pt-3 mt-4 text-[12.5px] leading-relaxed border-t border-white/10 text-white/70"
								>
									<span className="block mb-1 text-[11px] text-white/50">{`${
										cup === 0 ? "the rinse" : `the ${ordinal(cup!)} steep`
									}, as written`}</span>
									{`“${quote}”`}
								</motion.blockquote>
							)}
						</AnimatePresence>

						{session.flavor_axes && (
							<div className="items-center hidden gap-3 pt-3 mt-auto lg:flex">
								<BrewRadar
									data={session.flavor_axes as unknown as RadarAxisData}
									phase={progress}
									color={radarAccent(liquor)}
								/>
								<p className="text-[11px] leading-relaxed text-white/50">
									the flavor, drifting from the
									<br />
									start of the session to its finish
								</p>
							</div>
						)}
					</motion.aside>

					{/* the ladder */}
					<motion.footer {...enter(0.2)} className="order-3 min-w-0 lg:order-4 lg:col-span-3">
						<div aria-hidden className="h-px bg-white/10" />
						<Ladder
							state={state}
							steeps={steeps}
							planned={planned}
							liquor={liquor.rgb}
							stateRef={stateRef}
							plannedRef={plannedRef}
							seconds={(n) => plannedSeconds(brewing, n, state.offset)}
							ml={vessel.ml}
						/>
					</motion.footer>
				</div>
			</div>
		</motion.div>
	)
}

/* ------------------------------------------------------------------ parts */

function StripButton({
	onClick,
	keyHint,
	label,
	more,
	pressed,
}: {
	onClick: () => void
	keyHint: string
	label: string
	/** the rest of the label, where there's room for it */
	more?: string
	pressed?: boolean
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			aria-pressed={pressed}
			className="flex items-center h-6 max-lg:h-11 gap-1.5 px-2 text-[11px] rounded outline-none text-white/60 transition-colors hover:text-white/85 hover:bg-white/[0.06] focus-visible:bg-white/[0.08] focus-visible:text-white"
		>
			<span className="whitespace-nowrap">
				{label}
				{more && <span className="hidden md:inline">{more}</span>}
			</span>
			<kbd className="hidden text-white/50 font-fira-code sm:inline">{keyHint}</kbd>
		</button>
	)
}

function KeyButton({
	onClick,
	keyHint,
	label,
	title,
}: {
	onClick: () => void
	keyHint: string
	label: string
	title?: string
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			title={title}
			className="flex items-center h-8 gap-2 pl-1.5 pr-2.5 rounded outline-none transition-colors hover:text-white/85 hover:bg-white/[0.06] focus-visible:bg-white/[0.08] focus-visible:text-white lg:h-7"
		>
			<kbd className="grid h-5 px-1 text-[11px] rounded min-w-5 place-items-center shadow-key bg-white/[0.06] text-white/60 font-fira-code">
				{keyHint}
			</kbd>
			{label}
		</button>
	)
}

/** The session, totted up once it's over. */
function Receipt({ state, ml }: { state: BrewState; ml: number }) {
	const totals = brewTotals(state, ml, state.endedAt ?? 0)
	const rows: [string, string][] = [
		["steeps", String(totals.steeps)],
		[
			"water over the leaf",
			totals.water >= 1000
				? `${(totals.water / 1000).toFixed(2)} l`
				: `${Math.round(totals.water)} ml`,
		],
		["leaf under water", clockText(totals.contact)],
		["at the table", clockText(totals.session)],
	]
	return (
		<dl
			className="grid mt-5 text-sm grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-2"
			data-recording-key="brew-receipt"
		>
			{rows.map(([k, v]) => (
				<div key={k} className="contents">
					<dt className="text-white/60">{k}</dt>
					<dd className="text-right tabular-nums text-white/90">{v}</dd>
				</div>
			))}
		</dl>
	)
}

/**
 * Every steep on one rule: what's planned ahead in fine print, the one on the leaf filling its
 * hairline, and each one poured as a cup set down in the colour it came off at.
 */
function Ladder({
	state,
	steeps,
	planned,
	liquor,
	stateRef,
	plannedRef,
	seconds,
	ml,
}: {
	state: BrewState
	steeps: number
	planned: number
	liquor: RGB
	stateRef: RefObject<BrewState>
	plannedRef: RefObject<number>
	seconds: (n: number) => number
	ml: number
}) {
	const barRef = useRef<HTMLSpanElement>(null)
	const activeRef = useRef<HTMLLIElement>(null)
	const steeping = state.phase === "steeping"
	const rinsed = state.log.some((r) => r.n === 0) || (steeping && state.rinsing)
	const active = state.phase === "done" ? null : steeping && state.rinsing ? 0 : state.steep
	const byN = new Map(state.log.map((r) => [r.n, r]))
	const cells = [...(rinsed ? [0] : []), ...Array.from({ length: steeps }, (_, i) => i + 1)]

	// the active cell's hairline is the steep's progress, written straight to the DOM each frame
	useEffect(() => {
		const bar = barRef.current
		if (!bar) return
		if (!steeping) {
			bar.style.transform = "scaleX(0)"
			return
		}
		let raf = 0
		const tick = () => {
			const s = stateRef.current
			const t =
				s.pouredAt == null ? 0 : (Date.now() - s.pouredAt) / 1000 / Math.max(1, plannedRef.current)
			bar.style.transform = `scaleX(${Math.min(1, t)})`
			raf = requestAnimationFrame(tick)
		}
		raf = requestAnimationFrame(tick)
		return () => cancelAnimationFrame(raf)
	}, [steeping, active, stateRef, plannedRef])

	// keep the steep on the leaf in view on a narrow screen
	useEffect(() => {
		activeRef.current?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" })
	}, [active])

	const totals = brewTotals(state, ml, 0)
	return (
		<div className="flex items-end gap-6 pt-3">
			<ol
				aria-label="Steeps"
				className="flex flex-1 min-w-0 overflow-x-auto [scrollbar-width:none]"
			>
				{cells.map((n) => {
					const record = byN.get(n)
					const on = n === active
					return (
						<li
							key={n}
							ref={on ? activeRef : undefined}
							aria-current={on ? "step" : undefined}
							data-steep={n}
							data-poured={record ? "" : undefined}
							className="relative flex flex-col flex-1 gap-1.5 pt-2 pb-1 pr-3 min-w-[4.25rem]"
						>
							<span aria-hidden className="absolute inset-x-0 top-0 h-px bg-white/[0.07]" />
							{on && (
								<span
									ref={barRef}
									aria-hidden
									className="absolute inset-x-0 top-0 h-px origin-left bg-[var(--liquor-text,#edc446)]"
									style={{ transform: "scaleX(0)" }}
								/>
							)}
							<span
								className={cn(
									"text-[11px] tabular-nums transition-colors",
									on ? "text-white/85" : record ? "text-white/60" : "text-white/50"
								)}
							>
								{n === 0 ? "rinse" : String(n).padStart(2, "0")}
							</span>
							<span className="flex items-center h-5 gap-2">
								{record ? (
									<Cup record={record} liquor={liquor} />
								) : (
									<span
										aria-hidden
										className={cn("w-4 h-px", on ? "bg-white/40" : "bg-white/15")}
									/>
								)}
								<span
									className={cn(
										"text-[11px] tabular-nums",
										record ? "text-white/70" : on ? "text-white/70" : "text-white/50"
									)}
								>
									{record
										? formatSeconds(record.actual)
										: formatSeconds(on && steeping ? planned : seconds(n))}
								</span>
							</span>
						</li>
					)
				})}
			</ol>
			<p className="hidden pb-1 text-[11px] text-right whitespace-nowrap tabular-nums text-white/50 md:block">
				{totals.steeps
					? `${totals.steeps} ${totals.steeps === 1 ? "cup" : "cups"} · ${Math.round(
							totals.water
					  )} ml over the leaf`
					: "nothing poured yet"}
			</p>
		</div>
	)
}

/** A cup set down: its liquor the colour that steep came off at, and the ring it leaves. */
function Cup({ record, liquor }: { record: SteepRecord; liquor: RGB }) {
	const reduce = useReducedMotion() ?? false
	const tone = liquorTone(liquor, develop(record.actual / Math.max(1, record.planned)))
	const over = record.n > 0 && record.actual > record.planned * 1.25 + 2
	return (
		<span
			className="relative grid size-5 place-items-center"
			title={`${record.n === 0 ? "Rinse" : `Steep ${record.n}`}: ${formatSeconds(
				record.actual
			)} on the leaf, ${formatSeconds(record.planned)} planned`}
		>
			{/* the ring it leaves on the table */}
			<motion.span
				aria-hidden
				className="absolute inset-0 border rounded-full"
				style={{ borderColor: rgbCss(tone.rgb, 0.4) }}
				initial={reduce ? false : { scale: 1.9, opacity: 0 }}
				animate={{ scale: 1, opacity: 1 }}
				transition={{ type: "spring", stiffness: 520, damping: 22, mass: 0.7 }}
			/>
			<motion.span
				aria-hidden
				className={cn("rounded-full size-3", over && "ring-1 ring-crimson/70")}
				style={{ backgroundColor: rgbCss(tone.rgb, Math.min(1, 0.35 + tone.body)) }}
				initial={reduce ? false : { scale: 0.2, y: -8 }}
				animate={{ scale: 1, y: 0 }}
				transition={{ type: "spring", stiffness: 620, damping: 20, mass: 0.6 }}
			/>
		</span>
	)
}

const RADAR_BOX = "86 86 208 208"
const RADAR_RINGS = [5, 10].map((v) => polygonPoints(FLAVOR_AXES.map(() => v)))

/** The flavor radar, eased along from its start shape to its finish as the session goes. */
function BrewRadar({ data, phase, color }: { data: RadarAxisData; phase: number; color: string }) {
	const series = useMemo(() => seriesFor([...FLAVOR_AXES], data), [data])
	const sprung = useSpring(phase, { stiffness: 60, damping: 20 })
	useEffect(() => sprung.set(phase), [phase, sprung])
	const points = useTransform(sprung, (p) =>
		polygonPoints(valuesAtPhase(series, Math.min(1, Math.max(0, p))))
	)
	return (
		<svg aria-hidden viewBox={RADAR_BOX} className="size-24 shrink-0" style={{ color }}>
			{RADAR_RINGS.map((pts, i) => (
				<polygon
					key={i}
					points={pts}
					fill="none"
					stroke="rgb(255 255 255 / 0.08)"
					strokeWidth={1}
					vectorEffect="non-scaling-stroke"
				/>
			))}
			<polygon
				points={polygonPoints(series.f)}
				fill="none"
				stroke="currentColor"
				strokeOpacity={0.35}
				strokeDasharray="2 2"
				strokeWidth={1}
				vectorEffect="non-scaling-stroke"
			/>
			<motion.polygon
				points={points}
				fill="currentColor"
				fillOpacity={0.26}
				stroke="currentColor"
				strokeWidth={1.25}
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
		</svg>
	)
}


/** 75 → "1:15", 3723 → "1:02:03" */
function clockText(seconds: number): string {
	const s = Math.round(seconds)
	const h = Math.floor(s / 3600)
	const m = Math.floor((s % 3600) / 60)
	const rest = String(s % 60).padStart(2, "0")
	return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`
}

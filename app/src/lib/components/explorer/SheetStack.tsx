"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
	useEffect,
	useRef,
	useState,
	type CSSProperties,
	type KeyboardEvent,
	type ReactNode,
} from "react"
import { Activity } from "react"
import { LayoutGroup } from "motion/react"
import { ArrowRight } from "lucide-react"
import SimpleBar from "simplebar-react"
import { cn } from "@/lib/utils/cn"
import { PaneRevealContext } from "./paneReveal"
import { SECTIONS } from "./sections"
import { EXPLORER_VIEWS, type ExplorerView } from "./state"
import "./sheets.css"

export const EXPLORER_PANEL_ID = "explorer-view-panel"
const spineId = (view: ExplorerView) => `explorer-spine-${view}`

/**
 * The site's contents as a stack of index sheets. Every section keeps its spine in view, with
 * its name, its count and its picture; the open one shows its list between its own spine and
 * the next. Opening a lower sheet slides it, and the ones above it, up over the list; opening a
 * higher one lets them drop off it again. Hovering a spine starts that move by 4px.
 *
 * A spine opens its list where you are; pressed again, it goes to the section's page. The arrow
 * at its edge goes there straight away.
 */
export default function SheetStack({
	view,
	shown,
	onChange,
	section,
	pathname,
	animate,
	counts,
	specimen,
	actions,
	children,
	onNavigate,
}: {
	/** the picked sheet: its spine answers at once */
	view: ExplorerView
	/** the sheet whose list is up: `view`, possibly a few frames later. The sheets move on this
	 * one, so they never uncover a list that isn't there yet */
	shown: ExplorerView
	onChange: (view: ExplorerView) => void
	/** the section the page belongs to */
	section: ExplorerView | null
	/** without its trailing slash */
	pathname: string
	/** false while the remembered sheet is being put back after a load */
	animate: boolean
	counts: Record<ExplorerView, number>
	specimen: (view: ExplorerView) => ReactNode
	actions?: (view: ExplorerView) => ReactNode
	children: (view: ExplorerView) => ReactNode
	/** a page link was followed (the drawer puts itself away) */
	onNavigate?: () => void
}) {
	const open = EXPLORER_VIEWS.indexOf(shown)
	const [from, setFrom] = useState(open)
	const [current, setCurrent] = useState(open)
	if (current !== open) {
		setFrom(current)
		setCurrent(open)
	}

	// lists stay up while the sheets over them are still moving
	const stack = useRef<HTMLElement>(null)
	const [settled, setSettled] = useState(shown)
	const [leaving, setLeaving] = useState<readonly ExplorerView[]>([])
	const [reveals, setReveals] = useState<Partial<Record<ExplorerView, number>>>({})
	if (settled !== shown) {
		setSettled(shown)
		setReveals((r) => ({ ...r, [shown]: (r[shown] ?? 0) + 1 }))
		setLeaving((l) => (animate ? [...l.filter((v) => v !== shown), settled] : []))
	}
	useEffect(() => {
		if (!leaving.length) return
		// until the slides themselves are over, however late a busy page let them start
		let live = true
		const frame = requestAnimationFrame(() => {
			const slides = stack.current
				?.getAnimations({ subtree: true })
				.filter((a) => a instanceof CSSTransition && a.transitionProperty === "translate")
				.filter((a) => (a.effect as KeyframeEffect).target?.classList.contains("sheet"))
			Promise.allSettled((slides ?? []).map((a) => a.finished)).then(() => live && setLeaving([]))
		})
		return () => {
			live = false
			cancelAnimationFrame(frame)
		}
	}, [leaving])

	const [hover, setHover] = useState<number | null>(null)
	const buttons = useRef<Partial<Record<ExplorerView, HTMLButtonElement | null>>>({})
	const scrollers = useRef<Partial<Record<ExplorerView, HTMLElement | null>>>({})

	// in a window too short for every spine and a list, the picked sheet comes up to the top
	const scroll = useRef<HTMLDivElement>(null)
	const bringUp = (v: ExplorerView) => {
		const box = scroll.current
		const spine = buttons.current[v]
		if (!box || !spine || box.scrollHeight <= box.clientHeight) return
		const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
		box.scrollTo({
			top: EXPLORER_VIEWS.indexOf(v) * spine.offsetHeight,
			behavior: still ? "instant" : "smooth",
		})
	}

	const router = useRouter()
	const pick = (v: ExplorerView, onPage: boolean) => {
		if (v !== view) {
			bringUp(v)
			return onChange(v)
		}
		// already there: back to the top of the list
		if (onPage) return scrollers.current[v]?.scrollTo({ top: 0, behavior: "smooth" })
		router.push(SECTIONS[v].href)
		onNavigate?.()
	}
	const onKeyDown = (e: KeyboardEvent, i: number) => {
		if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
		const n = EXPLORER_VIEWS.length
		const to =
			e.key === "ArrowDown" ? (i + 1) % n
			: e.key === "ArrowUp" ? (i - 1 + n) % n
			: e.key === "Home" ? 0
			: e.key === "End" ? n - 1
			: -1
		if (to < 0) return
		e.preventDefault()
		buttons.current[EXPLORER_VIEWS[to]]?.focus()
	}

	return (
		<div ref={scroll} className="sheets-scroll" style={{ "--n": EXPLORER_VIEWS.length } as CSSProperties}>
			<nav
				ref={stack}
				aria-label="Sections"
				className="sheets"
				data-animate={animate || undefined}
				onPointerLeave={() => setHover(null)}
			>
				{EXPLORER_VIEWS.map((v, i) => {
					const { label, href, page, noun } = SECTIONS[v]
					const isOpen = v === view
					const down = i > open
					// the sheets a hovered spine would carry with it lean the way they'd go
					const lean =
						hover === null || hover === open ? 0
						: hover > open && i > open && i <= hover ? -4
						: hover < open && i > hover && i <= open ? 4
						: 0
					// they leave one after another, the leading edge first
					const order = open > from ? i - from - 1 : from - i
					const rendered = v === shown || leaving.includes(v)
					const here = section === v
					const onPage = pathname === (href === "/" ? "/" : href.slice(0, -1))
					return (
						<section
							key={v}
							className="sheet"
							data-sheet={v}
							data-open={isOpen || undefined}
							style={
								{
									"--i": i,
									"--down": down ? 1 : 0,
									"--lean": `${lean}px`,
									"--order": Math.max(0, Math.min(order, 7)),
								} as CSSProperties
							}
						>
							<div
								className="group/spine sheet-spine"
								onPointerEnter={(e) => e.pointerType === "mouse" && setHover(i)}
							>
								{here && <span aria-hidden className="sheet-here" />}
								<h3 className="contents">
									<button
										ref={(el) => {
											buttons.current[v] = el
										}}
										type="button"
										id={spineId(v)}
										aria-label={label}
										aria-description={`${counts[v]} ${noun[counts[v] === 1 ? 0 : 1]}${
											isOpen && !onPage ? "; press again to go to the page" : ""
										}`}
										aria-expanded={isOpen}
										aria-controls={isOpen ? EXPLORER_PANEL_ID : undefined}
										aria-current={here ? "true" : undefined}
										// the second half of a double-click opens nothing further
										onClick={(e) => e.detail < 2 && pick(v, onPage)}
										onKeyDown={(e) => onKeyDown(e, i)}
										className="absolute inset-0 flex items-center w-full pl-3.5 cursor-pointer text-left outline-none focus-visible:shadow-[inset_0_0_0_1px_rgb(255_255_255/0.4)]"
									>
										<span
											className={cn(
												"text-[13px] leading-none transition-colors",
												here ? "text-brand" : isOpen ? "text-white" : "text-white/75 group-hover/spine:text-white"
											)}
										>
											{label}
										</span>
										<span className="ml-2 text-[11px] leading-none tabular-nums text-white/50">{counts[v]}</span>
										<span className="flex-1" />
										<span
											aria-hidden
											className={cn(
												"sheet-specimen",
												isOpen ? "opacity-0" : "opacity-80 group-hover/spine:opacity-100"
											)}
										>
											{specimen(v)}
										</span>
									</button>
								</h3>
								{isOpen && actions && <span className={cn("sheet-actions", onPage && "!right-2.5")}>{actions(v)}</span>}
								{!onPage && (
									<Link
										href={href}
										prefetch={false}
										// closed, the spine is the one stop on the way through; its page is a press further
										tabIndex={isOpen ? undefined : -1}
										aria-label={`${label} ${page}`}
										title={`Go to the ${label.toLowerCase()} ${page}`}
										data-recording-key={`explorer-${v}-index`}
										onClick={onNavigate}
										className="sheet-go outline-none focus-visible:ring-1 focus-visible:ring-white/60"
									>
										<ArrowRight size={12} strokeWidth={2} aria-hidden />
									</Link>
								)}
							</div>

							<div className="sheet-body" inert={v !== shown || undefined}>
								<Activity mode={rendered ? "visible" : "hidden"}>
									<SimpleBar
										style={{ height: "100%", overflowX: "hidden" }}
										scrollableNodeProps={{
											ref: (el: HTMLElement | null) => {
												scrollers.current[v] = el
											},
										}}
									>
										{/* row marks replay their entrance on each reveal (see paneReveal) */}
										<PaneRevealContext value={reveals[v] ?? 0}>
											{/* each list scopes its current-row highlight, so it never flies between sheets */}
											<LayoutGroup id={`explorer-${v}`}>
												<div
													id={v === shown ? EXPLORER_PANEL_ID : undefined}
													role={v === shown ? "region" : undefined}
													aria-labelledby={v === shown ? spineId(v) : undefined}
													data-explorer-pane={v}
													className="px-2 pt-1.5 pb-3"
												>
													{children(v)}
												</div>
											</LayoutGroup>
										</PaneRevealContext>
									</SimpleBar>
								</Activity>
							</div>
						</section>
					)
				})}
			</nav>
		</div>
	)
}

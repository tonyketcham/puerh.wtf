"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
	memo,
	useEffect,
	useMemo,
	useRef,
	useState,
	type CSSProperties,
	type MouseEvent,
	type PointerEvent,
} from "react"
import { motion, useReducedMotion } from "motion/react"
import EntityTitle from "@/lib/components/entity/page/EntityTitle"
import ResponsiveImage from "@/lib/components/ResponsiveImage"
import { cn } from "@/lib/utils/cn"
import {
	annotate,
	buildLayout,
	edgePath,
	finishPath,
	pick,
	plankHeight,
	revealPath,
	revealSpan,
	ringPath,
	type Cut,
	type Overlay,
	type OverlayLabel,
	type WallLayout,
} from "./geometry"
import { AXIS_LABELS, type LiquorRing } from "./model"

const GROUND = "18 16 18"
const CREAM = "246 239 224"
/** the finish band is the same ink under a screen of the ground: printed at about three quarters */
const SCREEN = `rgb(${GROUND} / 0.27)`
const DRY_INK = `rgb(${CREAM} / 0.26)`
const LIT_EDGE = `rgb(${CREAM} / 0.95)`
/** how far the rest of the plate falls back while one ring is read */
const DIM = 0.66
const GROW_MS: Record<Cut, number> = { cross: 1700, quarter: 1500, plank: 1000 }
/** both canvases together stay under ~26 MB of backing store */
const PIXEL_BUDGET = 3_200_000

const easeOut = (t: number) => 1 - (1 - t) ** 3

type Shown = { cut: Cut; w: number; h: number; o: Overlay }

/**
 * The liquor wall: the tea log cut like a log of wood (see geometry.ts). Every session is a
 * ring; the ones with a cup photo are inked in the colour measured from it, the rest stay dry
 * hairlines. The canvas carries only ink. Linework and lettering are an SVG laid over it, and
 * the schedule beside it is the same index as real links.
 *
 * The loop runs on demand: while the section grows in, and for the few frames a selection takes
 * to settle. Idle, offscreen or in a hidden tab it requests nothing.
 */
export default function LiquorWall({ rings }: { rings: LiquorRing[] }) {
	const reduce = useReducedMotion() ?? false
	const router = useRouter()
	const rootRef = useRef<HTMLDivElement>(null)
	const boxRef = useRef<HTMLDivElement>(null)
	const canvasRef = useRef<HTMLCanvasElement>(null)

	/** under the pointer or focused on the schedule */
	const [hot, setHot] = useState(-1)
	/** held by a tap */
	const [pinned, setPinned] = useState(-1)
	const [shown, setShown] = useState<Shown | null>(null)
	const [ready, setReady] = useState(false)
	const read = hot >= 0 ? hot : pinned

	const measured = useMemo(() => rings.filter((r) => r.hex), [rings])
	const dry = useMemo(() => rings.filter((r) => !r.hex), [rings])
	const stops = useMemo(() => measured.map((r) => r.hex!), [measured])

	// everything the loop reads lives in one mutable ref
	const live = useRef({
		layout: null as WallLayout | null,
		sel: -1,
		/** the last ring read: it stays lit while the plate comes back up */
		lit: -1,
		dim: 0,
		entered: false,
		/** seconds of growing-in played so far */
		grown: 0,
		reduce,
		kick: () => {},
	})
	useEffect(() => {
		const l = live.current
		l.reduce = reduce
		l.sel = read
		if (read >= 0) l.lit = read
		l.kick()
	}, [read, reduce])

	useEffect(() => {
		const root = rootRef.current
		const box = boxRef.current
		const canvas = canvasRef.current
		const ctx = canvas?.getContext("2d")
		if (!root || !box || !canvas || !ctx) return
		const l = live.current
		const cache = document.createElement("canvas")
		const ink = cache.getContext("2d")!
		let ringPaths: (Path2D | null)[] = []
		let finishPaths: (Path2D | null)[] = []
		let edgePaths: Path2D[] = []
		let reveal: Path2D[] | null = null
		/** shell[c]: only the ring that reveal[c + 1] adds to reveal[c] (both outlines, filled even-odd) */
		let shell: Path2D[] = []
		let dpr = 1
		let raf = 0
		let last = 0
		let onScreen = false
		/** how far down the box the screen reaches, as the observer last saw it */
		let depth = Infinity
		/** rings the growing-in lays down before the rest is out of sight anyway */
		let span = 0

		const build = (w: number, h: number) => {
			if (w < 40 || h < 40) return
			const cut = (getComputedStyle(root).getPropertyValue("--cut").trim() || "plank") as Cut
			const L = buildLayout(rings, cut, w, h)
			l.layout = L
			ringPaths = rings.map((r, k) => (r.hex ? ringPath(L, k) : null))
			// a session logged with one profile has no finish band to screen back
			finishPaths = rings.map((r, k) => (r.hex && r.finish ? finishPath(L, k) : null))
			edgePaths = rings.map((_, k) => edgePath(L, k))
			// the growing-in needs one clip per ring; a finished plate needs none
			reveal = l.entered || l.reduce ? null : Array.from({ length: L.n + 1 }, (_, c) => revealPath(L, c))
			shell = (reveal ?? []).slice(1).map((outer, c) => {
				const both = new Path2D(outer)
				both.addPath(reveal![c])
				return both
			})

			dpr = Math.min(2, window.devicePixelRatio || 1)
			if (w * h * dpr * dpr > PIXEL_BUDGET) dpr = Math.max(1, Math.sqrt(PIXEL_BUDGET / (w * h)))
			canvas.width = cache.width = Math.round(w * dpr)
			canvas.height = cache.height = Math.round(h * dpr)

			// the finished ink, once: every frame after this is a blit of it
			ink.setTransform(dpr, 0, 0, dpr, 0, 0)
			ink.clearRect(0, 0, w, h)
			ink.lineWidth = 0.8
			ink.strokeStyle = DRY_INK
			for (let k = 0; k < L.n; k++) {
				const hex = rings[k].hex
				if (hex) {
					ink.fillStyle = hex
					ink.fill(ringPaths[k]!)
					const finish = finishPaths[k]
					if (finish) {
						ink.fillStyle = SCREEN
						ink.fill(finish)
					}
				} else ink.stroke(edgePaths[k])
			}
			setShown({ cut, w, h, o: annotate(L, rings, AXIS_LABELS) })
			// sizing a canvas wipes it, and this runs after the frame's rAF: a finished plate redraws here, before paint
			if (l.entered) draw(L.n)
			schedule()
		}

		const draw = (count: number) => {
			const L = l.layout
			if (!L) return
			ctx.setTransform(1, 0, 0, 1, 0, 0)
			ctx.clearRect(0, 0, canvas.width, canvas.height)
			if (!l.entered && reveal) {
				// the rings laid down so far, then the one going down now, taking. Each pixel is drawn by
				// one pass only, so hairlines and edges never print twice and the last frame is the plate
				const whole = Math.min(L.n, Math.floor(count))
				const taking = count - whole
				ctx.save()
				ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
				ctx.clip(reveal[whole])
				ctx.setTransform(1, 0, 0, 1, 0, 0)
				ctx.drawImage(cache, 0, 0)
				ctx.restore()
				if (whole < L.n && taking > 0) {
					ctx.save()
					ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
					ctx.clip(shell[whole], "evenodd")
					ctx.setTransform(1, 0, 0, 1, 0, 0)
					ctx.globalAlpha = taking
					ctx.drawImage(cache, 0, 0)
					ctx.restore()
				}
				return
			}
			ctx.globalAlpha = 1 - DIM * l.dim
			ctx.drawImage(cache, 0, 0)
			ctx.globalAlpha = 1
			const k = l.lit
			if (k < 0 || l.dim <= 0) return
			// the ring being read, back at full strength with a cream edge
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
			const hex = rings[k].hex
			if (hex) {
				ctx.fillStyle = hex
				ctx.fill(ringPaths[k]!)
				const finish = finishPaths[k]
				if (finish) {
					ctx.fillStyle = SCREEN
					ctx.fill(finish)
				}
			}
			ctx.globalAlpha = l.dim
			ctx.lineWidth = hex ? 1 : 1.4
			ctx.strokeStyle = LIT_EDGE
			ctx.stroke(edgePaths[k])
			ctx.globalAlpha = 1
		}

		const tick = (now: number) => {
			raf = 0
			const L = l.layout
			if (!L) return
			// a frame never counts for more than 50 ms: real time down to 20 fps, and a long task at load
			// (the page is still hydrating around the piece) holds the growing-in instead of skipping it
			const dt = Math.min(0.05, Math.max(0, now - last) / 1000)
			last = now
			let moving = false
			let count = L.n

			if (!l.entered) {
				if (l.reduce || !reveal) l.entered = true
				else {
					l.grown += dt
					const t = Math.min(1, (l.grown * 1000) / GROW_MS[L.cut])
					if (!span) span = revealSpan(L, depth)
					count = easeOut(t) * span
					if (t >= 1) l.entered = true
					else moving = true
				}
				if (l.entered) {
					reveal = null
					shell = []
					setReady(true)
				}
			}

			const goal = l.sel >= 0 ? 1 : 0
			if (l.dim !== goal) {
				l.dim += (goal - l.dim) * Math.min(1, dt * (l.reduce ? 600 : 16))
				if (Math.abs(goal - l.dim) < 0.01) l.dim = goal
				else moving = true
			}

			draw(count)
			if (moving) schedule()
		}
		const schedule = () => {
			if (!raf && onScreen && !document.hidden) {
				last = performance.now()
				raf = requestAnimationFrame(tick)
			}
		}
		l.kick = schedule

		const ro = new ResizeObserver(([entry]) => build(entry.contentRect.width, entry.contentRect.height))
		ro.observe(box)
		const io = new IntersectionObserver(([entry]) => {
			onScreen = entry.isIntersecting
			if (onScreen) depth = entry.intersectionRect.bottom - entry.boundingClientRect.top
			if (onScreen) schedule()
		})
		io.observe(box)
		const onVisibility = () => schedule()
		document.addEventListener("visibilitychange", onVisibility)

		return () => {
			cancelAnimationFrame(raf)
			ro.disconnect()
			io.disconnect()
			document.removeEventListener("visibilitychange", onVisibility)
			l.kick = () => {}
			// hand the backing stores back at once (Safari holds canvas memory until collected)
			cache.width = cache.height = 0
		}
	}, [rings])

	/* ------------------------------------------------------------ input */

	const pointer = useRef("mouse")
	/**
	 * How this device reads a ring, for the copy: CSS answers before hydration (hover: none), then
	 * this holds the answer, and the first real pointer corrects it. One vocabulary, everywhere.
	 */
	const [input, setInput] = useState<"touch" | "mouse" | undefined>(undefined)
	useEffect(() => setInput(window.matchMedia("(hover: none)").matches ? "touch" : "mouse"), [])
	const ringAt = (e: MouseEvent<HTMLCanvasElement>, touch: boolean) => {
		const L = live.current.layout
		return L ? pick(L, rings, e.nativeEvent.offsetX, e.nativeEvent.offsetY, touch) : -1
	}
	const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
		pointer.current = e.pointerType
		setInput(e.pointerType === "touch" ? "touch" : "mouse")
	}
	const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
		// a finger scrolls the page; only a hovering pointer reads rings as it moves
		if (e.pointerType === "touch") return
		const k = ringAt(e, false)
		if (k !== hot) setHot(k)
	}
	const onClick = (e: MouseEvent<HTMLCanvasElement>) => {
		const touch = pointer.current === "touch"
		const k = ringAt(e, touch)
		if (k < 0) return setPinned(-1)
		// a finger reads first and opens on the second tap; a mouse has already read by hovering
		if (touch && k !== pinned) return setPinned(k)
		if (e.metaKey || e.ctrlKey) window.open(rings[k].href, "_blank", "noopener")
		else router.push(rings[k].href)
	}

	const ring = read >= 0 ? rings[read] : null

	return (
		<div
			ref={rootRef}
			data-liquor-wall
			data-cut={shown?.cut}
			data-ready={ready || undefined}
			data-input={input}
			style={{ "--plank-h": `${plankHeight(rings)}px` } as CSSProperties}
			className={cn(
				// which way the log is cut follows the sheet: the loop reads --cut, CSS owns the breakpoints.
				// A landscape sheet with 52rem of measure (every docked-Explorer laptop, a tablet on its side)
				// gets the full section beside a text column; a portrait one keeps the wedge, as wide as it is
				"[--cut:plank] @xl/editor:[--cut:quarter] landscape:@[52rem]/editor:[--cut:cross]",
				"group/wall grid grid-cols-1 gap-y-6",
				// the text column gives way before the plate does: 17rem on a 1280 laptop, 21rem from 1440 up
				"landscape:@[52rem]/editor:grid-cols-[minmax(0,clamp(17rem,30cqi,21rem))_minmax(0,1fr)] landscape:@[52rem]/editor:gap-x-[clamp(1.5rem,3cqi,2.5rem)] landscape:@[52rem]/editor:items-start",
				// what stands above the plate when it sticks: the command bar, and below xl the masthead too
				"[--plate-chrome:9.5rem] xl:[--plate-chrome:7rem]"
			)}
		>
			<header className="space-y-3 landscape:@[52rem]/editor:col-start-1 landscape:@[52rem]/editor:row-start-1">
				<EntityTitle
					kind="descriptor"
					slug="_liquor"
					title="Liquor"
					stops={stops}
					recordingKey="liquor-index-title"
					className="landscape:@[52rem]/editor:text-[clamp(56px,7cqi,88px)]"
				/>
				<p className="text-sm text-white/45">
					<span className="@xl/editor:hidden">
						Each ring is one tea session from the log, laid flat here with the oldest at the bottom.
					</span>
					<span className="hidden @xl/editor:inline">
						Each ring is one tea session from the log, with the oldest on the inside.
					</span>
				</p>
				{/* on a phone the title block lies below a tall plank: say how to read it up here */}
				<p className="text-[11.5px] text-white/30 @xl/editor:hidden">
					<HowToRead />
				</p>
			</header>

			<figure
				className={cn(
					"min-w-0 @xl/editor:col-start-1 @xl/editor:row-start-2",
					"landscape:@[52rem]/editor:col-start-2 landscape:@[52rem]/editor:row-start-1 landscape:@[52rem]/editor:row-span-6",
					"landscape:@[52rem]/editor:sticky landscape:@[52rem]/editor:top-[calc(var(--commandbar-h)+1.5rem)]"
				)}
				aria-label="Liquor wall"
			>
				<div
					ref={boxRef}
					className={cn(
						"relative w-full h-(--plank-h)",
						// the wedge is a square as wide as the sheet
						"@xl/editor:h-auto @xl/editor:aspect-square",
						// the full section is held to the screen's height, so the whole plate is on the first screen
						"landscape:@[52rem]/editor:mx-auto landscape:@[52rem]/editor:w-[min(100%,max(22rem,calc(100svh-var(--commandbar-h)-var(--plate-chrome))))]"
					)}
				>
					<canvas
						ref={canvasRef}
						data-liquor-canvas
						role="img"
						aria-label={`Every tea session in the log drawn as a ring, oldest on the inside. ${measured.length} of the ${rings.length} are colored with the tea itself, measured from a photo of the cup. The lists after this drawing link to every session.`}
						// no gesture is claimed: the page scrolls and zooms under the finger, taps still land
						className={cn(
							"absolute inset-0 w-full h-full touch-manipulation select-none",
							hot >= 0 && "cursor-pointer"
						)}
						onPointerDown={onPointerDown}
						onPointerMove={onPointerMove}
						onPointerLeave={() => setHot(-1)}
						onClick={onClick}
					/>
					{shown && <Linework shown={shown} rings={rings} read={read} reduce={reduce} />}
				</div>
			</figure>

			<Inspector
				ring={ring}
				index={read}
				total={rings.length}
				pinned={pinned >= 0 && hot < 0}
				reduce={reduce}
				onClose={() => setPinned(-1)}
			/>

			<Legend rings={rings} measured={measured} />

			<nav
				aria-label="Teas with a measured color"
				className="@xl/editor:row-start-4 landscape:@[52rem]/editor:col-start-1 landscape:@[52rem]/editor:row-start-4"
			>
				<h2 className="pb-2 text-[10.5px] uppercase tracking-[0.16em] text-white/35">
					teas with a measured color <span className="normal-case tracking-normal text-white/25">oldest session first</span>
				</h2>
				<ol
					data-liquor-schedule
					className="border-t border-white/[0.09] @xl/editor:columns-2 @xl/editor:gap-x-8 landscape:@[52rem]/editor:columns-1"
				>
					{rings.map((r, k) => (r.hex ? <RingRow key={r.slug} ring={r} k={k} on={read === k} read={setHot} /> : null))}
				</ol>
			</nav>

			<details className="group text-[11.5px] @xl/editor:row-start-5 landscape:@[52rem]/editor:col-start-1 landscape:@[52rem]/editor:row-start-5">
				<summary className="flex items-center min-h-11 cursor-pointer list-none text-[10.5px] uppercase tracking-[0.16em] text-white/35 hover:text-white/60 [&::-webkit-details-marker]:hidden">
					<span aria-hidden className="mr-2 transition-transform group-open:rotate-90">▸</span>
					sessions with no cup photo
					<span className="ml-2 tabular-nums tracking-normal text-white/25">{dry.length}</span>
				</summary>
				<ol data-liquor-dry className="border-t border-white/[0.09] @xl/editor:columns-2 @xl/editor:gap-x-8 landscape:@[52rem]/editor:columns-1">
					{rings.map((r, k) => (r.hex ? null : <RingRow key={r.slug} ring={r} k={k} on={read === k} read={setHot} />))}
				</ol>
			</details>
		</div>
	)
}

/* ---------------------------------------------------------------- schedule */

/**
 * One line of the schedule: the ring as a real link. Hovering or focusing it reads the ring on
 * the plate. Memoized, so reading a ring re-renders two rows and not seventy.
 */
const RingRow = memo(function RingRow({
	ring: r,
	k,
	on,
	read,
}: {
	ring: LiquorRing
	k: number
	on: boolean
	read: (k: number) => void
}) {
	return (
		<li className="break-inside-avoid border-b border-white/[0.06]">
			<Link
				href={r.href}
				data-ring={r.hex ? r.slug : undefined}
				aria-label={[r.title, r.year, r.hex ? `liquor ${r.hex}` : "liquor not measured"].filter(Boolean).join(", ")}
				onMouseEnter={() => read(k)}
				onMouseLeave={() => read(-1)}
				onFocus={() => read(k)}
				onBlur={() => read(-1)}
				className={cn(
					"grid items-center gap-x-1.5 min-h-11 px-1 text-[11.5px] tabular-nums outline-none transition-colors",
					// set tight, so the name keeps most of a 17rem column
					r.hex ? "grid-cols-[1.25rem_0.75rem_3.3rem_2rem_minmax(0,1fr)]" : "grid-cols-[2rem_minmax(0,1fr)]",
					// a mouse gets a dense table; a finger always gets a full row
					"landscape:@[52rem]/editor:min-h-[23px] landscape:@[52rem]/editor:[@media(pointer:coarse)]:min-h-11",
					"hover:bg-white/[0.035] focus-visible:bg-white/[0.06] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white/35",
					on ? "bg-white/[0.05] text-white" : r.hex ? "text-white/60" : "text-white/50"
				)}
			>
				{r.hex && (
					<>
						<span className="text-[10px] text-white/35">{String(r.no).padStart(2, "0")}</span>
						<span aria-hidden className="w-3 h-3" style={{ background: r.hex }} />
						<span className="text-white/45">{r.hex}</span>
					</>
				)}
				<span className="text-white/45">{r.year ?? "—"}</span>
				<span className="truncate" title={r.title}>{r.title}</span>
			</Link>
		</li>
	)
})

/* ---------------------------------------------------------------- linework */

const label = (l: OverlayLabel) => ({
	x: l.x,
	y: l.y,
	textAnchor: l.anchor,
	transform: l.rot ? `rotate(${l.rot} ${l.x} ${l.y})` : undefined,
})

/**
 * What the draughtsman set out before any ink went down: the datum the section is read against, a tick and a
 * name per flavor bearing, the date axis in print red, crop marks. Set in the box's own px, so
 * hairlines stay hairlines and the type stays type.
 */
function Linework({
	shown,
	rings,
	read,
	reduce,
}: {
	shown: Shown
	rings: LiquorRing[]
	read: number
	reduce: boolean
}) {
	const { o, w, h, cut } = shown
	const mark = read >= 0 ? o.marks[read] : null
	return (
		<svg
			aria-hidden
			viewBox={`0 0 ${w} ${h}`}
			className="absolute inset-0 w-full h-full overflow-visible pointer-events-none select-none"
		>
			<g fill="none" strokeWidth={0.75}>
				<path d={o.datum} stroke={`rgb(${CREAM} / 0.2)`} />
				<path d={o.witness} stroke={`rgb(${CREAM} / 0.13)`} strokeDasharray="1.5 2.5" />
				<path d={o.ticks} stroke={`rgb(${CREAM} / 0.5)`} />
				<path d={o.core} className="stroke-crimson" strokeOpacity={0.85} />
				<path d={o.coreTicks} className="stroke-crimson" />
			</g>
			<g className="fill-white/50 text-[9px] uppercase tracking-[0.14em]" dominantBaseline="central">
				{o.axisLabels.map((l) => (
					<text key={l.text} {...label(l)}>
						{l.text}
					</text>
				))}
			</g>
			<g
				className="fill-crimson text-[9px] tabular-nums"
				// over the ink the figures get a halo of the ground, so they read on any liquor
				stroke={cut === "cross" ? `rgb(${GROUND})` : undefined}
				strokeWidth={cut === "cross" ? 3 : undefined}
				paintOrder="stroke"
				strokeLinejoin="round"
			>
				{o.dateLabels.map((l) => (
					<text key={`${l.text}-${l.x}-${l.y}`} {...label(l)}>
						{l.text}
					</text>
				))}
			</g>
			{/* where each ring sits, for whatever needs to point at one */}
			<g>
				{o.anchors.map((a, k) => (
					<circle key={rings[k].slug} data-ring-anchor={rings[k].slug} cx={a.x} cy={a.y} r={0} />
				))}
			</g>
			{/* a registration mark on the pith: every ring is struck around this point */}
			{o.pith && (
				<g className="stroke-crimson" fill="none" strokeWidth={0.75}>
					<path d={`M${o.pith.x - 7} ${o.pith.y}H${o.pith.x + 7}M${o.pith.x} ${o.pith.y - 7}V${o.pith.y + 7}`} />
					<circle cx={o.pith.x} cy={o.pith.y} r={3} />
				</g>
			)}
			{/* the ring being read, marked on the date axis */}
			<g
				style={{
					transform: `translate(${(mark ?? o.marks[o.marks.length - 1]).x}px, ${(mark ?? o.marks[o.marks.length - 1]).y}px)`,
					transition: reduce ? undefined : "transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms",
					opacity: mark ? 1 : 0,
				}}
			>
				<circle r={3.5} fill={`rgb(${GROUND})`} className="stroke-crimson" strokeWidth={1.25} />
			</g>
			{/* crop marks: the plate's corners, nothing else of a frame */}
			<path
				d={`M0.5 9V0.5H9M${w - 9} 0.5H${w - 0.5}V9M${w - 0.5} ${h - 9}V${h - 0.5}H${w - 9}M9 ${h - 0.5}H0.5V${h - 9}`}
				fill="none"
				stroke={`rgb(${CREAM} / 0.2)`}
				strokeWidth={1}
			/>
		</svg>
	)
}

/**
 * The one line that says how to read a ring, in the device's own vocabulary. Both wordings are in
 * the markup; which shows follows the wall's data-input once it is known, and (hover: none) until then.
 */
function HowToRead() {
	return (
		<>
			<span className="[@media(hover:none)]:hidden group-data-[input=touch]/wall:hidden group-data-[input=mouse]/wall:inline">
				Hover a ring to see its tea, and click to open the session.
			</span>
			<span className="hidden [@media(hover:none)]:inline group-data-[input=mouse]/wall:hidden group-data-[input=touch]/wall:inline">
				Tap a ring to see its tea, and tap again to open the session.
			</span>
		</>
	)
}

/* --------------------------------------------------------------- inspector */

/**
 * The title block: names the ring being read. Empty, it says how to read one. On a phone it
 * follows the reader down the plank once a ring is held; on a tablet it sits in the corner the
 * wedge leaves free.
 */
function Inspector({
	ring,
	index,
	total,
	pinned,
	reduce,
	onClose,
}: {
	ring: LiquorRing | null
	index: number
	total: number
	pinned: boolean
	reduce: boolean
	onClose: () => void
}) {
	return (
		<section
			aria-label="Selected session"
			data-liquor-inspector
			className={cn(
				"relative z-10 min-h-[8.5rem] border-y border-white/[0.09] bg-background py-3",
				// held by a tap on a phone: it rides the bottom edge while the plank scrolls behind
				pinned && "@max-xl/editor:sticky @max-xl/editor:bottom-2 @max-xl/editor:px-3 @max-xl/editor:-mx-3 @max-xl/editor:shadow-[0_-18px_30px_-12px_rgb(18_16_18)]",
				"@xl/editor:col-start-1 @xl/editor:row-start-2 @xl/editor:self-end @xl/editor:justify-self-end @xl/editor:w-[17rem] @xl/editor:bg-transparent",
				"landscape:@[52rem]/editor:col-start-1 landscape:@[52rem]/editor:self-auto landscape:@[52rem]/editor:justify-self-auto landscape:@[52rem]/editor:w-auto"
			)}
		>
			{ring ? (
				<div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5">
					<p className="col-span-2 text-[10px] uppercase tracking-[0.16em] tabular-nums">
						<motion.span
							key={ring.slug}
							className="inline-block origin-left text-crimson"
							initial={reduce ? false : { scale: 1.35, opacity: 0 }}
							animate={{ scale: 1, opacity: 1 }}
							transition={{ type: "spring", stiffness: 520, damping: 26, mass: 0.7 }}
						>
							{`session ${index + 1} of ${total}`}
						</motion.span>
					</p>
					<div className="min-w-0 space-y-1">
						<p className="text-[15px] leading-snug text-white/90">{ring.title}</p>
						<p className="text-[11.5px] text-white/50">
							{[ring.year, ring.category, ring.style].filter(Boolean).join(" · ")}
						</p>
						<p className="flex flex-wrap items-center gap-x-2 text-[11.5px] tabular-nums text-white/50">
							{ring.hex ? (
								<>
									<span aria-hidden className="w-3 h-3" style={{ background: ring.hex }} />
									<span className="text-white/80">{ring.hex}</span>
								</>
							) : (
								<span className="basis-full text-white/60">No cup photo, so its color was not measured.</span>
							)}
							<span>{`steeped ${ring.date}`}</span>
							{ring.rating != null && <span>{`rated ${ring.rating}`}</span>}
						</p>
					</div>
					{ring.source ? (
						<ResponsiveImage
							src={ring.source}
							alt={ring.alt ?? `${ring.title}: the cup its liquor was measured from`}
							sizes="64px"
							width={64}
							height={64}
							loading="lazy"
							decoding="async"
							className="w-16 h-16 object-cover ring-1 ring-white/10"
						/>
					) : (
						<span />
					)}
					<p className="col-span-2 flex items-center justify-between text-[11.5px]">
						<Link
							href={ring.href}
							className="inline-flex items-center min-h-8 [@media(pointer:coarse)]:min-h-11 text-white/85 underline decoration-white/25 underline-offset-4 hover:text-white hover:decoration-white/60"
						>
							open the session →
						</Link>
						{pinned && (
							<button
								type="button"
								onClick={onClose}
								className="min-h-8 [@media(pointer:coarse)]:min-h-11 px-2 text-white/35 hover:text-white/70"
								aria-label="Close"
							>
								× close
							</button>
						)}
					</p>
				</div>
			) : (
				<p className="text-[11.5px] leading-relaxed text-white/40">
					<HowToRead />
				</p>
			)}
		</section>
	)
}

/* ------------------------------------------------------------------ legend */

/** The key, drawn with the plate's own marks: what a ring, a hairline, a band and the red rule say. */
const Legend = memo(function Legend({ rings, measured }: { rings: LiquorRing[]; measured: LiquorRing[] }) {
	const first = rings[0]?.date ?? ""
	const last = rings[rings.length - 1]?.date ?? ""
	// three real liquors for the ink sample: the darkest, the middle and the palest measured
	const sample = useMemo(() => {
		const byLight = [...measured].sort((a, b) => lightness(a.hex!) - lightness(b.hex!))
		return [byLight[0], byLight[byLight.length >> 1], byLight[byLight.length - 1]].filter(Boolean).map((r) => r.hex!)
	}, [measured])
	const mid = sample[1] ?? "#b88720"
	return (
		<dl
			data-liquor-legend
			className="grid grid-cols-[2.75rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2 text-[10.5px] leading-snug text-white/40 @xl/editor:row-start-3 landscape:@[52rem]/editor:col-start-1 landscape:@[52rem]/editor:row-start-3"
		>
			<dt className="pt-0.5">
				<svg aria-hidden width={44} height={10} className="block">
					{sample.map((hex, i) => (
						<rect key={hex} x={i * 15} y={1} width={14} height={8} fill={hex} />
					))}
				</svg>
			</dt>
			<dd>{`${measured.length} rings are colored with the tea itself, measured from a photo of the cup.`}</dd>
			<dt className="pt-0.5">
				<svg aria-hidden width={44} height={10} className="block">
					<path d="M0 3.5H44M0 6.5H44" stroke={DRY_INK} strokeWidth={0.8} />
				</svg>
			</dt>
			<dd>{`The other ${rings.length - measured.length} have no cup photo, so they are thin lines with no color.`}</dd>
			<dt className="pt-0.5">
				<svg aria-hidden width={44} height={10} className="block">
					<path d="M0 9C10 9 14 5 22 5S36 7 44 6V0H0Z" fill={mid} />
					<path d="M0 4C10 4 14 2 22 2S36 3 44 2V0H0Z" fill={SCREEN} />
				</svg>
			</dt>
			<dd>
				A ring is thicker toward the flavors that tea had more of. The solid part is how it tasted at the start of
				the session, and the dimmer part is how it finished.
				<span className="@xl/editor:hidden"> Every ring also has a minimum thickness, so it can be tapped.</span>
			</dd>
			<dt className="pt-0.5">
				<svg aria-hidden width={44} height={10} className="block">
					<path d="M0 5.5H44M14 1V5.5M33 1V5.5" className="stroke-crimson" strokeWidth={0.8} fill="none" />
				</svg>
			</dt>
			<dd>{`The red line is the date, from ${first} to ${last}.`}</dd>
			<dt className="pt-0.5">
				<svg aria-hidden width={44} height={10} className="block">
					<path d="M0 2.5H44M0.5 2.5V5.5M11.5 2.5V5.5M22.5 2.5V5.5M33.5 2.5V5.5M43.5 2.5V5.5" stroke={`rgb(${CREAM} / 0.3)`} strokeWidth={0.8} fill="none" />
				</svg>
			</dt>
			<dd>
				The overall shape adds every session together, so it reaches furthest toward the flavors the log has
				most of.
			</dd>
		</dl>
	)
})

/** Rough lightness of a hex, enough to order swatches. */
function lightness(hex: string): number {
	const v = parseInt(hex.slice(1), 16)
	return 0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)
}

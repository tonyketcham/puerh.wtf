"use client"

import { useEffect, useMemo, useRef, type PointerEvent, type RefObject } from "react"
import { useReducedMotion } from "motion/react"
import type { BrewState } from "@/lib/brewAlong"
import { liftLiquor, type RGB } from "@/lib/liquor"
import { cn } from "@/lib/utils/cn"
import { levelForVolume, wallRadius, type VesselModel } from "../teaware-drawing/geometry"
import {
	DEFAULT_PITCH,
	DEFAULT_YAW,
	PITCH_MAX,
	PITCH_MIN,
	Renderer,
	type ViewState,
} from "../teaware-drawing/render"
import { develop, leafVolume, liquorTone, seeded } from "./liquor"

const TAU = Math.PI * 2
const CREAM = "255 242 202"
const CRIMSON = "216 69 47"
const REVEAL_MS = 1300
/** seconds the liquor takes to come off */
export const DRAIN_SECONDS = 1.5
/** how much room the dial takes around the vessel, as a multiple of its radius */
const DIAL_ROOM = 1.3

/** Seconds water takes to go on: a kettle pours about 55 ml a second. */
export const pourSeconds = (ml: number) => Math.min(2.6, Math.max(1.2, ml / 55))

const smooth = (t: number) => {
	const x = Math.min(1, Math.max(0, t))
	return x * x * (3 - 2 * x)
}
/** linear through the middle (a steady stream), eased only where the stream starts and stops */
const stream = (t: number) => {
	const x = Math.min(1, Math.max(0, t))
	const e = 0.12
	if (x < e) return (x * x) / (2 * e * (1 - e))
	if (x > 1 - e) return 1 - ((1 - x) * (1 - x)) / (2 * e * (1 - e))
	return (x - e / 2) / (1 - e)
}
const rgba = (c: RGB, a: number) => `rgb(${c[0]} ${c[1]} ${c[2]} / ${a})`

/** one fleck of leaf: where it rests in the bed, and how it takes to being stirred */
type Fleck = {
	u: number
	theta: number
	h: number
	rise: number
	spin: number
	tilt: number
	len: number
}

export interface BrewStageProps {
	/** the vessel on the table */
	model: VesselModel
	/** its silhouette colour */
	accent: string
	/** the tea's measured liquor colour */
	liquor: RGB
	/** ml of water a steep puts in the drawn vessel (capped to what the drawing holds) */
	fillMl: number
	/** ml the session logged, which is what the level's label counts up to */
	ml: number
	/** grams of leaf */
	grams: number
	/** seeds the leaf, so a session's leaf is always the same leaf */
	seed: string
	/** the brew, read every frame */
	brew: RefObject<BrewState>
	/** seconds the steep on the leaf (or the next one) is timed for, read every frame */
	planned: RefObject<number>
	label: string
	className?: string
}

/**
 * The vessel on the brew table: the same wireframe as the teaware drawings, with the brew drawn
 * into it. Water goes in at a kettle's rate and stands where that volume stands in this cavity;
 * it develops toward the tea's liquor colour as the steep runs; the leaf lifts and turns in it,
 * then settles. The vessel turns once per steep on a dial ticked in seconds, so the drawing is
 * the clock: when it comes back round, pour.
 */
export default function BrewStage({
	model,
	accent,
	liquor,
	fillMl,
	ml,
	grams,
	seed,
	brew,
	planned,
	label,
	className,
}: BrewStageProps) {
	const reduce = useReducedMotion() ?? false
	const canvasRef = useRef<HTMLCanvasElement>(null)
	const boxRef = useRef<HTMLDivElement>(null)

	// the model as the stage fits it: no part labels (the brew has its own), room for the dial
	const staged = useMemo<VesselModel>(
		() => ({ ...model, callouts: [], radius: model.radius * DIAL_ROOM }),
		[model]
	)
	const flecks = useMemo<Fleck[]>(() => {
		const rand = seeded(seed)
		const count = Math.round(Math.min(96, Math.max(28, grams * 10)))
		return Array.from({ length: count }, () => ({
			u: Math.sqrt(rand()),
			theta: rand() * TAU,
			h: rand(),
			rise: 0.25 + rand() * 0.75,
			spin: 0.5 + rand(),
			tilt: (rand() - 0.5) * 1.6,
			len: 2.4 + rand() * 2.6,
		}))
	}, [seed, grams])

	// what the loop reads that can change under it
	const live = useRef({
		liquor,
		accent,
		fillMl,
		ml,
		grams,
		reduce,
		user: { yaw: 0, pitch: 0, at: -Infinity },
	})
	useEffect(() => {
		Object.assign(live.current, { liquor, accent, fillMl, ml, grams, reduce })
	}, [liquor, accent, fillMl, ml, grams, reduce])
	/** wakes the loop's next frame into a redraw */
	const kick = useRef<() => void>(() => {})

	useEffect(() => {
		const canvas = canvasRef.current
		const box = boxRef.current
		const cavity = staged.cavity
		if (!canvas || !box) return
		const font = () => `10px ${getComputedStyle(canvas).fontFamily}`
		const renderer = new Renderer(canvas, {
			accent: live.current.accent,
			cream: CREAM,
			font: font(),
		})
		renderer.setModel(staged)

		const pitch0 = staged.pitch ?? DEFAULT_PITCH
		const view: ViewState = {
			yaw: DEFAULT_YAW,
			pitch: pitch0,
			explode: 1,
			reveal: live.current.reduce ? 1.15 : 0,
			alpha: 1,
		}
		const dialR = staged.radius * 0.93
		const top = staged.height
		const bornAt = performance.now()
		let raf = 0
		let last = bornAt
		let visible = true
		let dirty = true
		/** what's left of a lap when the liquor comes off, eased out */
		let carry = 0
		/** how stirred the leaf is, 0 … 1 */
		let stir = 0
		/** how far the leaf has swirled (rad) */
		let swirl = 0
		let wasSteeping = brew.current.phase === "steeping"
		let lastFill = -1
		// the arc holds its last reading while it fades
		let arc = { angle: 0, over: false, alpha: 0 }

		const size = () => {
			const r = box.getBoundingClientRect()
			renderer.resize(r.width, r.height, Math.min(2, window.devicePixelRatio || 1))
			dirty = true
		}
		const ro = new ResizeObserver(size)
		ro.observe(box)
		size()
		document.fonts?.ready.then(() => {
			renderer.setInk({ accent: live.current.accent, cream: CREAM, font: font() })
			dirty = true
		})
		const onVisibility = () => {
			visible = document.visibilityState === "visible"
			if (visible) {
				last = performance.now()
				schedule()
			}
		}
		document.addEventListener("visibilitychange", onVisibility)

		const tick = (now: number) => {
			raf = 0
			const l = live.current
			const s = brew.current
			const wall = cavity?.wall ?? []
			const dt = Math.min(0.05, (now - last) / 1000)
			last = now
			const epoch = Date.now()
			const target = Math.max(1, planned.current)
			const steeping = s.phase === "steeping" && s.pouredAt != null
			const on = steeping ? (epoch - s.pouredAt!) / 1000 : 0
			const off = !steeping && s.decantedAt != null ? (epoch - s.decantedAt) / 1000 : Infinity
			const pourS = pourSeconds(l.fillMl)
			const draining = off < DRAIN_SECONDS
			let moving = dirty

			// the draw-on
			if (view.reveal < 1.15) {
				const t = Math.min(1, (now - bornAt) / REVEAL_MS)
				view.reveal = 1.15 * (1 - (1 - t) ** 3)
				moving = true
			}

			// how full, and of what
			const lastSteep = s.log[s.log.length - 1]
			const fill = l.reduce
				? steeping
					? 1
					: 0
				: steeping
				? stream(on / pourS)
				: draining
				? 1 - smooth(off / DRAIN_SECONDS)
				: 0
			const d = steeping
				? develop(on / target)
				: lastSteep
				? develop(lastSteep.actual / Math.max(1, lastSteep.planned))
				: 0
			const tone = liquorTone(l.liquor, d)
			const volume = l.fillMl * 1000 * fill
			const level = wall.length ? levelForVolume(wall, volume) : 0
			const floor = wall.length ? wall[0].z : 0

			// the turn of the dial
			const lap = steeping ? (on / target) * TAU : 0
			if (wasSteeping && !steeping && lastSteep) {
				// finish the lap the short way round
				const done = ((lastSteep.actual / Math.max(1, lastSteep.planned)) * TAU) % TAU
				carry = done > Math.PI ? TAU - done : -done
			}
			wasSteeping = steeping
			if (Math.abs(carry) > 0.0005) {
				carry *= Math.exp(-dt * 4.5)
				moving = true
			} else carry = 0
			if (steeping) {
				arc = { angle: lap, over: lap > TAU, alpha: 1 }
				moving = true
			} else if (arc.alpha > 0) {
				arc.alpha = Math.max(0, arc.alpha - dt * 1.8)
				moving = true
			}
			if (draining) moving = true

			// the visitor's turn of it eases back to the clock once they let go
			const u = l.user
			if (now - u.at > 1400 && Math.abs(u.yaw) > 0.0005) {
				u.yaw *= Math.exp(-dt * 3.4)
				moving = true
			}
			view.yaw = DEFAULT_YAW + (l.reduce ? 0 : carry - lap) + u.yaw
			view.pitch = Math.min(PITCH_MAX, Math.max(PITCH_MIN, pitch0 + u.pitch))

			// lid off for the water and the dry leaf, on for the steep and the pour-off
			const lid = (steeping && on > pourS) || draining ? 0 : 1
			if (Math.abs(view.explode - lid) > 0.001) {
				view.explode += (lid - view.explode) * Math.min(1, dt * (l.reduce ? 60 : 8))
				moving = true
			} else view.explode = lid

			// the leaf: stirred while water lands on it, a little as it comes off, then settling
			const stirTo = l.reduce ? 0 : steeping && on < pourS ? 1 : draining ? 0.35 : 0
			stir += (stirTo - stir) * Math.min(1, dt * (stirTo > stir ? 7 : 0.38))
			if (stir > 0.004) {
				swirl += stir * dt * 2.6
				moving = true
			} else stir = stirTo
			const steam = !l.reduce && steeping && on > pourS * 0.7
			if (steam) moving = true

			if (moving) {
				const bedMl = leafVolume(l.grams, s.log.length + (steeping ? Math.min(1, on / 4) : 0))
				const bed = wall.length ? levelForVolume(wall, bedMl * 1000) : 0
				const noYaw = { ...view, yaw: 0 }
				const { w, h, lanes } = renderer.stage
				const px = renderer.pxPerMm
				const sp = Math.sin(view.pitch)
				const ink = rgba(liftLiquor(l.liquor, 0.34), 1)
				const fade = Math.min(1, view.reveal)

				const under = (ctx: CanvasRenderingContext2D) => {
					ctx.globalAlpha = view.alpha * fade
					ctx.lineCap = "round"
					drawDial(ctx)
					if (wall.length && volume > 0) drawLiquor(ctx)
					if (wall.length) drawLeaf(ctx)
				}

				const drawDial = (ctx: CanvasRenderingContext2D) => {
					const ring = (r: number, from: number, to: number) => {
						const steps = Math.max(8, Math.ceil((Math.abs(to - from) / TAU) * 96))
						ctx.beginPath()
						for (let k = 0; k <= steps; k++) {
							const a = from + ((to - from) * k) / steps
							const [x, y] = renderer.at([r * Math.cos(a), r * Math.sin(a), 0], noYaw)
							if (k) ctx.lineTo(x, y)
							else ctx.moveTo(x, y)
						}
					}
					// the track
					ring(dialR, 0, TAU)
					ctx.strokeStyle = `rgb(${CREAM} / 0.13)`
					ctx.lineWidth = 0.7
					ctx.stroke()
					// a tick a second (or five, or ten), every fifth one long
					const step = target <= 60 ? 1 : target <= 180 ? 5 : 10
					const count = Math.floor(target / step + 1e-6)
					ctx.beginPath()
					for (let k = 0; k < count; k++) {
						const a = DEFAULT_YAW - (k * step * TAU) / target
						const major = k % 5 === 0
						const [ax, ay] = renderer.at([dialR * Math.cos(a), dialR * Math.sin(a), 0], noYaw)
						const out = dialR + (k === 0 ? 5.5 : major ? 3.4 : 1.8)
						const [bx, by] = renderer.at([out * Math.cos(a), out * Math.sin(a), 0], noYaw)
						ctx.moveTo(ax, ay)
						ctx.lineTo(bx, by)
					}
					ctx.strokeStyle = `rgb(${CREAM} / 0.42)`
					ctx.lineWidth = 0.8
					ctx.stroke()
					// how far round the steep is; a second lap is time it shouldn't have had
					if (arc.alpha > 0) {
						ctx.save()
						ctx.globalAlpha *= arc.alpha
						ring(dialR, DEFAULT_YAW, DEFAULT_YAW - Math.min(arc.angle, TAU))
						ctx.strokeStyle = ink
						ctx.lineWidth = 1.7
						ctx.stroke()
						if (arc.over) {
							ring(dialR + 2.6, DEFAULT_YAW, DEFAULT_YAW - Math.min(arc.angle - TAU, TAU))
							ctx.strokeStyle = `rgb(${CRIMSON})`
							ctx.lineWidth = 1.7
							ctx.stroke()
						}
						ctx.restore()
					}
					// the vessel's index, riding the track
					const [hx, hy] = renderer.at([dialR * 0.86, 0, 0], view)
					const [ix, iy] = renderer.at([dialR, 0, 0], view)
					ctx.beginPath()
					ctx.moveTo(hx, hy)
					ctx.lineTo(ix, iy)
					ctx.strokeStyle = arc.over && arc.alpha > 0 ? `rgb(${CRIMSON})` : ink
					ctx.lineWidth = 1.4
					ctx.stroke()
					ctx.beginPath()
					ctx.arc(ix, iy, 2.2, 0, TAU)
					ctx.fillStyle = ctx.strokeStyle
					ctx.fill()
				}

				/** the wall's rings from the floor up to a height, each as its ellipse on the stage */
				const rings = (to: number) => {
					const out: { y: number; rx: number }[] = []
					for (const p of wall) {
						if (p.z >= to) break
						out.push({ y: renderer.at([0, 0, p.z], view)[1], rx: p.r * px })
					}
					out.push({ y: renderer.at([0, 0, to], view)[1], rx: wallRadius(wall, to) * px })
					return out
				}
				const cx = renderer.at([0, 0, 0], view)[0]

				const drawLiquor = (ctx: CanvasRenderingContext2D) => {
					const body = rings(level)
					const surface = body[body.length - 1]
					const bottom = body[0]
					// one path, every subpath wound the same way, so the fill is their union:
					// each ring's ellipse and the band joining it to the next
					ctx.beginPath()
					for (let i = 0; i < body.length; i++) {
						const a = body[i]
						if (a.rx > 0.2) {
							ctx.moveTo(cx + a.rx, a.y)
							ctx.ellipse(cx, a.y, a.rx, a.rx * sp, 0, 0, TAU)
						}
						const b = body[i + 1]
						if (!b) continue
						ctx.moveTo(cx - a.rx, a.y)
						ctx.lineTo(cx - b.rx, b.y)
						ctx.lineTo(cx + b.rx, b.y)
						ctx.lineTo(cx + a.rx, a.y)
						ctx.closePath()
					}
					// depth reads as colour: thin at the surface, full at the floor
					const grad = ctx.createLinearGradient(0, surface.y, 0, bottom.y + bottom.rx * sp)
					grad.addColorStop(0, rgba(tone.rgb, tone.body * 0.5))
					grad.addColorStop(1, rgba(tone.rgb, tone.body))
					ctx.fillStyle = grad
					ctx.fill("nonzero")
					// the surface: a lighter skin and its meniscus line
					ctx.beginPath()
					ctx.ellipse(cx, surface.y, surface.rx, surface.rx * sp, 0, 0, TAU)
					ctx.fillStyle = rgba(tone.rgb, tone.body * 0.3)
					ctx.fill()
					ctx.strokeStyle = rgba(liftLiquor(tone.rgb, 0.36), 0.9)
					ctx.lineWidth = 1
					ctx.stroke()
				}

				const drawLeaf = (ctx: CanvasRenderingContext2D) => {
					const ceiling = Math.max(bed, level)
					ctx.beginPath()
					for (const f of flecks) {
						const rest = floor + f.h * (bed - floor)
						const z = rest + stir * f.rise * Math.max(0, ceiling - rest) * 0.85
						const r = Math.max(0.5, f.u * wallRadius(wall, z) * 0.9)
						const a = f.theta + swirl * f.spin
						const da = f.len / 2 / Math.max(2, r)
						const dz = f.tilt * (0.4 + stir)
						const [ax, ay] = renderer.at([r * Math.cos(a - da), r * Math.sin(a - da), z - dz], view)
						const [bx, by] = renderer.at([r * Math.cos(a + da), r * Math.sin(a + da), z + dz], view)
						ctx.moveTo(ax, ay)
						ctx.lineTo(bx, by)
					}
					ctx.strokeStyle = `rgb(${CREAM} / 0.5)`
					ctx.lineWidth = 1
					ctx.stroke()
				}

				const over = (ctx: CanvasRenderingContext2D) => {
					ctx.globalAlpha = view.alpha * fade
					ctx.lineCap = "round"
					if (wall.length && volume > 0) {
						const surfaceR = wallRadius(wall, level)
						const [sx, sy] = renderer.at([0, 0, level], view)
						if (steeping && on < pourS + 0.2 && !l.reduce) {
							// the stream, landing off-centre, and the rings it throws
							const [ex, ey] = renderer.at([surfaceR * 0.3, -surfaceR * 0.12, level], noYaw)
							const head = Math.min(1, on / 0.14)
							const tail = Math.min(1, Math.max(0, (on - pourS) / 0.16))
							const y0 = -6 + (ey + 6) * tail
							const y1 = -6 + (ey + 6) * head
							if (y1 > y0) {
								ctx.beginPath()
								for (const side of [-1, 1]) {
									for (let y = y0; y <= y1; y += 6) {
										const x = ex + side * 1.3 + Math.sin(y * 0.06 + now * 0.012) * 0.7
										if (y === y0) ctx.moveTo(x, y)
										else ctx.lineTo(x, y)
									}
								}
								ctx.strokeStyle = "rgb(196 222 230 / 0.5)"
								ctx.lineWidth = 0.9
								ctx.stroke()
							}
							if (head >= 1 && tail < 1)
								for (let k = 0; k < 3; k++) {
									const t = (on * 1.7 + k / 3) % 1
									const r = surfaceR * (0.08 + 0.5 * t) * px
									ctx.beginPath()
									ctx.ellipse(ex, ey, r, r * sp, 0, 0, TAU)
									ctx.strokeStyle = `rgb(${CREAM} / ${0.34 * (1 - t)})`
									ctx.lineWidth = 0.8
									ctx.stroke()
								}
						}
						if (lanes) {
							// the level, called out like any other dimension on the sheet
							const text = `▽ ${Math.round(l.ml * fill)} ml`
							ctx.font = font()
							ctx.textBaseline = "middle"
							const tw = ctx.measureText(text).width
							const lx = Math.min(w - 4 - tw, sx + staged.radius * px + 14)
							const ax = sx + surfaceR * px
							ctx.beginPath()
							ctx.moveTo(lx - 3, sy)
							ctx.lineTo(ax + 3, sy)
							ctx.setLineDash([2, 3])
							ctx.strokeStyle = `rgb(${CREAM} / 0.35)`
							ctx.lineWidth = 0.7
							ctx.stroke()
							ctx.setLineDash([])
							ctx.fillStyle = "rgb(255 255 255 / 0.62)"
							ctx.textAlign = "left"
							ctx.fillText(text, lx, sy)
						}
					}
					if (steam) {
						// three wisps off the lid while it steeps
						const rise = Math.min(1, (on - pourS * 0.7) / 1.2)
						for (let j = 0; j < 3; j++) {
							const [bx, by] = renderer.at([(j - 1) * staged.radius * 0.16, 0, top + 2], noYaw)
							const n = 14
							let px0 = bx
							let py0 = by
							for (let i = 1; i <= n; i++) {
								const t = i / n
								const x = bx + Math.sin(i * 0.55 - now * 0.0017 + j * 2.3) * 5.5 * t ** 1.2
								const y = by - t * 46
								ctx.beginPath()
								ctx.moveTo(px0, py0)
								ctx.lineTo(x, y)
								ctx.strokeStyle = `rgb(${CREAM} / ${0.26 * rise * (1 - t) ** 1.3})`
								ctx.lineWidth = 0.8
								ctx.stroke()
								px0 = x
								py0 = y
							}
						}
					}
				}

				dirty = renderer.draw(view, !l.reduce, { under, over })
				// for anything that needs to know the fill without reading pixels
				const shown = Math.round(fill * 20)
				if (shown !== lastFill) {
					lastFill = shown
					canvas.dataset.fill = (shown / 20).toFixed(2)
				}
			}
			schedule()
		}
		const schedule = () => {
			if (!raf && visible) raf = requestAnimationFrame(tick)
		}
		kick.current = () => {
			dirty = true
			schedule()
		}
		schedule()
		return () => {
			cancelAnimationFrame(raf)
			ro.disconnect()
			document.removeEventListener("visibilitychange", onVisibility)
			kick.current = () => {}
		}
	}, [staged, flecks, brew, planned])
	useEffect(() => kick.current(), [liquor, accent, fillMl, ml, grams, reduce])

	/* ---------------------------------------------------------------- input */

	const drag = useRef<{ x: number; y: number } | null>(null)
	const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
		e.currentTarget.setPointerCapture(e.pointerId)
		drag.current = { x: e.clientX, y: e.clientY }
		live.current.user.at = performance.now()
	}
	const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
		const d = drag.current
		if (!d) return
		const u = live.current.user
		u.yaw += (e.clientX - d.x) * 0.011
		u.pitch = Math.min(0.7, Math.max(-0.38, u.pitch + (e.clientY - d.y) * 0.006))
		u.at = performance.now()
		d.x = e.clientX
		d.y = e.clientY
		kick.current()
	}
	const onPointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
		drag.current = null
		live.current.user.at = performance.now()
		if (e.currentTarget.hasPointerCapture(e.pointerId))
			e.currentTarget.releasePointerCapture(e.pointerId)
		kick.current()
	}

	return (
		<div ref={boxRef} className={cn("relative w-full", className)}>
			{[
				"top-0 left-0 border-t border-l",
				"top-0 right-0 border-t border-r",
				"bottom-0 left-0 border-b border-l",
				"bottom-0 right-0 border-b border-r",
			].map((c) => (
				<span key={c} aria-hidden className={cn("absolute w-2.5 h-2.5 border-white/20", c)} />
			))}
			<canvas
				ref={canvasRef}
				role="img"
				aria-label={label}
				data-recording-key="brew-stage"
				className="absolute inset-0 w-full h-full font-fira-code cursor-grab active:cursor-grabbing touch-pan-y select-none"
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerCancel={() => (drag.current = null)}
			/>
		</div>
	)
}

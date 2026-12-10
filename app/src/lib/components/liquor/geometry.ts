/**
 * The liquor wall's geometry: the tea log, sectioned like a log of wood.
 *
 * Every session is one growth ring, oldest at the pith. Along each of the ten flavor bearings a
 * ring is as thick as that axis scored (its opening score, then its finishing score), so a ring
 * is the session's two radars unrolled into a band, and the outline of the whole section is every
 * radar in the log added up.
 *
 * The same solid is cut three ways, one per sheet shape:
 *   cross    the full section, bearings all the way round (wide sheets)
 *   quarter  a quarter-sawn wedge, pith in the corner, the ten bearings fanned over 90° (tablets)
 *   plank    the rings laid flat as strata, newest on top, the bearings as ten columns (phones)
 *
 * Pure arithmetic and typed arrays; nothing here is random. Path2D objects are only built by
 * the functions the canvas calls, so the module also loads on the server.
 */
import type { LiquorRing } from "./model"

export type Cut = "plank" | "quarter" | "cross"

/**
 * A ring's floor, in axis points: a session that scored 0 on a bearing still leaves a seam there.
 * The plank's is deep, so its strata stay bands a thumb can land on from edge to edge.
 */
const FLOOR: Record<Cut, number> = { cross: 1, quarter: 1.5, plank: 14 }
/** a dry ring (no cup photo) keeps this share of its thickness: a hairline's spacing, no body */
const DRY = 0.3
/** ground left bare before each inked ring, px */
const GAP = 1
const AXES = 10

export interface WallLayout {
	cut: Cut
	w: number
	h: number
	n: number
	/** samples along each ring */
	m: number
	/** rings close on themselves (the full section) */
	closed: boolean
	/** sample j at distance r from the bed sits at (px[j] + dx[j]·r, py[j] + dy[j]·r) */
	px: Float32Array
	py: Float32Array
	dx: Float32Array
	dy: Float32Array
	/** edge[k·m + j]: where ring k−1 ends and ring k's gap begins (k = 0: the bed), n + 1 rows */
	edge: Float32Array
	/** split[k·m + j]: where ring k's opening band ends and its finish begins */
	split: Float32Array
	/** bare ground before ring k */
	gap: Float32Array
	/** the pith (polar cuts) or the bed's left end (plank) */
	ox: number
	oy: number
	/** the farthest the section reaches from the bed */
	reach: number
	/** px per axis point on an inked ring */
	unit: number
	/** which sample each flavor axis sits on */
	axisSample: number[]
	/** the sample the date axis is read along */
	coreSample: number
}

const QUARTER = { ox: 5, oy: 34, margin: 32 }
const CROSS = { margin: 32 }
export const PLANK = { gutter: 34, top: 100, bottom: 6 }

/** The plank's height is set by counts alone, so CSS can reserve it before any script runs. */
export function plankHeight(rings: readonly LiquorRing[]): number {
	const inked = rings.reduce((c, r) => c + (r.hex ? 1 : 0), 0)
	return PLANK.top + PLANK.bottom + inked * 30 + (rings.length - inked) * 7
}

/** Catmull-Rom weights for the four axis values around a sample. */
function weights(pos: number, out: Float32Array, at: number) {
	const t = pos - Math.floor(pos)
	const t2 = t * t
	const t3 = t2 * t
	out[at] = 0.5 * (-t + 2 * t2 - t3)
	out[at + 1] = 0.5 * (2 - 5 * t2 + 3 * t3)
	out[at + 2] = 0.5 * (t + 4 * t2 - 3 * t3)
	out[at + 3] = 0.5 * (-t2 + t3)
}

export function buildLayout(rings: readonly LiquorRing[], cut: Cut, w: number, h: number): WallLayout {
	const n = rings.length
	const closed = cut === "cross"
	const m = cut === "cross" ? 240 : cut === "quarter" ? 132 : 100

	const px = new Float32Array(m)
	const py = new Float32Array(m)
	const dx = new Float32Array(m)
	const dy = new Float32Array(m)
	// each sample reads four neighbouring axes
	const idx = new Int8Array(m * 4)
	const wts = new Float32Array(m * 4)

	let ox = 0
	let oy = 0
	let room = 0
	let bed = 0
	if (cut === "cross") {
		ox = w / 2
		oy = h / 2
		room = Math.min(w, h) / 2 - CROSS.margin
		bed = Math.max(4, room * 0.02)
	} else if (cut === "quarter") {
		ox = QUARTER.ox
		oy = QUARTER.oy
		room = Math.min(w - ox, h - oy) - QUARTER.margin
		bed = Math.max(4, room * 0.012)
	} else {
		ox = PLANK.gutter
		oy = h - PLANK.bottom
		room = h - PLANK.top - PLANK.bottom
	}

	for (let j = 0; j < m; j++) {
		const u = closed ? j / m : j / (m - 1)
		if (cut === "plank") {
			px[j] = ox + u * (w - ox)
			py[j] = oy
			dx[j] = 0
			dy[j] = -1
		} else {
			// vegetal at twelve o'clock and clockwise, as the radar draws it; the wedge fans from its top face
			const a = cut === "cross" ? u * Math.PI * 2 - Math.PI / 2 : (u * Math.PI) / 2
			px[j] = ox
			py[j] = oy
			dx[j] = Math.cos(a)
			dy[j] = Math.sin(a)
		}
		// open cuts centre each axis in its tenth and hold the end values out to the faces
		const pos = closed ? u * AXES : u * AXES - 0.5
		const i = Math.floor(pos)
		weights(pos, wts, j * 4)
		for (let q = 0; q < 4; q++) {
			const a = i - 1 + q
			idx[j * 4 + q] = closed ? ((a % AXES) + AXES) % AXES : Math.min(AXES - 1, Math.max(0, a))
		}
	}

	// thickness in axis points, before the scale is known
	const open = new Float32Array(n * m)
	const close = new Float32Array(n * m)
	const total = new Float32Array(m)
	const gap = new Float32Array(n)
	let gaps = 0
	const floor = FLOOR[cut]
	for (let k = 0; k < n; k++) {
		const ring = rings[k]
		const share = ring.hex ? 1 : DRY
		// one profile holds for the whole session: the ring keeps its full body, undivided
		const finish = ring.finish ?? ring.start
		gap[k] = ring.hex ? GAP : 0
		gaps += gap[k]
		for (let j = 0; j < m; j++) {
			let s = 0
			let f = 0
			for (let q = 0; q < 4; q++) {
				const wt = wts[j * 4 + q]
				const a = idx[j * 4 + q]
				s += wt * ring.start[a]
				f += wt * finish[a]
			}
			const a = (floor / 2 + Math.max(0, s)) * share
			const b = (floor / 2 + Math.max(0, f)) * share
			open[k * m + j] = a
			close[k * m + j] = b
			total[j] += a + b
		}
	}
	let most = 0
	for (let j = 0; j < m; j++) most = Math.max(most, total[j])
	// a sheet too small for the gaps gives them up before the rings
	if (room - bed - gaps < room * 0.5) {
		gap.fill(0)
		gaps = 0
	}
	const unit = most > 0 ? Math.max(0, room - bed - gaps) / most : 0

	const edge = new Float32Array((n + 1) * m)
	const split = new Float32Array(n * m)
	for (let j = 0; j < m; j++) edge[j] = bed
	for (let k = 0; k < n; k++) {
		for (let j = 0; j < m; j++) {
			const inner = edge[k * m + j] + gap[k]
			split[k * m + j] = inner + open[k * m + j] * unit
			edge[(k + 1) * m + j] = split[k * m + j] + close[k * m + j] * unit
		}
	}

	const axisSample = Array.from({ length: AXES }, (_, i) =>
		closed ? Math.round((i / AXES) * m) % m : Math.round(((i + 0.5) / AXES) * (m - 1))
	)
	// the date axis: three o'clock on the full section (between fruits and spices), else the first face
	const coreSample = closed ? Math.round(m / 4) : 0

	return {
		cut, w, h, n, m, closed, px, py, dx, dy, edge, split, gap, ox, oy,
		reach: room,
		unit,
		axisSample,
		coreSample,
	}
}

/* ------------------------------------------------------------------ paths */

/** Where ring k's ink starts along sample j. */
export const innerOf = (L: WallLayout, k: number, j: number) => L.edge[k * L.m + j] + L.gap[k]
export const outerOf = (L: WallLayout, k: number, j: number) => L.edge[(k + 1) * L.m + j]

type Row = (j: number) => number

function trace(path: Path2D, L: WallLayout, r: Row, forward: boolean, move: boolean) {
	const { m, px, py, dx, dy } = L
	for (let s = 0; s < m; s++) {
		const j = forward ? s : m - 1 - s
		const d = r(j)
		const x = px[j] + dx[j] * d
		const y = py[j] + dy[j] * d
		if (s === 0 && move) path.moveTo(x, y)
		else path.lineTo(x, y)
	}
}

/** The band between two rows: an annulus on the full section, a strip on the open cuts. */
function band(L: WallLayout, inner: Row, outer: Row): Path2D {
	const path = new Path2D()
	trace(path, L, outer, true, true)
	if (L.closed) {
		path.closePath()
		// wound the other way, so the nonzero rule leaves the hole
		trace(path, L, inner, false, true)
		path.closePath()
	} else {
		trace(path, L, inner, false, false)
		path.closePath()
	}
	return path
}

/** A ring's whole inked body. */
export const ringPath = (L: WallLayout, k: number): Path2D =>
	band(L, (j) => innerOf(L, k, j), (j) => outerOf(L, k, j))

/** Its outer band: the finish. */
export const finishPath = (L: WallLayout, k: number): Path2D =>
	band(L, (j) => L.split[k * L.m + j], (j) => outerOf(L, k, j))

/** A ring's outer edge as a line: all a dry ring is. */
export function edgePath(L: WallLayout, k: number): Path2D {
	const path = new Path2D()
	trace(path, L, (j) => outerOf(L, k, j), true, true)
	if (L.closed) path.closePath()
	return path
}

/**
 * Everything laid down once `count` rings are in, in the order the cut reveals them: outward
 * from the pith, or (the plank) down from the surface.
 */
export function revealPath(L: WallLayout, count: number): Path2D {
	const c = Math.min(L.n, Math.max(0, count))
	const pad = 1.5
	if (L.cut === "plank") {
		return band(L, (j) => L.edge[(L.n - c) * L.m + j] - (c === L.n ? pad : 0), (j) => L.edge[L.n * L.m + j] + pad)
	}
	const path = new Path2D()
	trace(path, L, (j) => L.edge[c * L.m + j] + pad, true, true)
	if (!L.closed) path.lineTo(L.ox - pad, L.oy - pad)
	path.closePath()
	return path
}

/**
 * How many rings the growing-in has to lay down. The polar cuts show all of themselves; the
 * plank runs far below the screen, so it only plays down to `depth`, the px of it in view.
 */
export function revealSpan(L: WallLayout, depth: number): number {
	if (L.cut !== "plank" || !(depth < L.h)) return L.n
	for (let c = 1; c < L.n; c++) {
		let top = 0
		for (let j = 0; j < L.m; j++) top = Math.max(top, L.edge[(L.n - c) * L.m + j])
		if (top < L.oy - depth) return c
	}
	return L.n
}

/* ---------------------------------------------------------------- picking */

/**
 * The ring under a point, or -1. A finger gets some slack: off the edge of the section it still
 * finds the nearest ring, and on a dry hairline it prefers an inked neighbour within reach.
 */
export function pick(L: WallLayout, rings: readonly LiquorRing[], x: number, y: number, touch: boolean): number {
	const { m, n } = L
	let j = 0
	let r = 0
	const slack = touch ? 10 : 3
	if (L.cut === "plank") {
		const u = (x - L.ox) / (L.w - L.ox)
		if (u < -0.02 || u > 1.02) return -1
		j = Math.round(Math.min(1, Math.max(0, u)) * (m - 1))
		r = L.oy - y
	} else {
		const vx = x - L.ox
		const vy = y - L.oy
		r = Math.hypot(vx, vy)
		const a = Math.atan2(vy, vx)
		if (L.cut === "cross") {
			const u = (a + Math.PI / 2) / (Math.PI * 2)
			j = Math.round((u - Math.floor(u)) * m) % m
		} else {
			// past either cut face there is no section
			if (vx < -slack || vy < -slack) return -1
			j = Math.round((Math.min(Math.PI / 2, Math.max(0, a)) / (Math.PI / 2)) * (m - 1))
		}
	}
	if (r < L.edge[j] - slack || r > L.edge[n * m + j] + slack) return -1

	// edges only grow outward: bisect for the ring whose band holds r
	let lo = 0
	let hi = n - 1
	while (lo < hi) {
		const mid = (lo + hi) >> 1
		if (L.edge[(mid + 1) * m + j] < r) lo = mid + 1
		else hi = mid
	}
	if (touch && !rings[lo].hex) {
		for (let step = 1; step <= 3; step++) {
			const below = lo - step
			const above = lo + step
			if (below >= 0 && rings[below].hex && r - L.edge[(below + 1) * m + j] <= 7) return below
			if (above < n && rings[above].hex && L.edge[above * m + j] - r <= 7) return above
		}
	}
	return lo
}

/* ------------------------------------------------------------ annotations */

export interface OverlayLabel {
	x: number
	y: number
	text: string
	/** degrees */
	rot: number
	anchor: "start" | "middle" | "end"
}

/** The linework and lettering drawn over the ink, in the box's own px. */
export interface Overlay {
	/** the datum the section is read against, and its minor graduations */
	datum: string
	/** one tick per flavor axis, and a witness line back to the section's outline */
	ticks: string
	witness: string
	/** the date axis and its marks, in print red */
	core: string
	coreTicks: string
	axisLabels: OverlayLabel[]
	dateLabels: OverlayLabel[]
	/** per ring: a point well inside it, and its place on the date axis */
	anchors: { x: number; y: number }[]
	marks: { x: number; y: number }[]
	/** the pith, where a polar cut's plates register; the plank has none */
	pith: { x: number; y: number } | null
}

const f = (v: number) => (Math.round(v * 10) / 10).toString()

/** Keeps lettering upright: rotations stay within (-90°, 90°]. */
const upright = (deg: number) => {
	let d = deg % 360
	if (d > 90) d -= 180
	if (d <= -90) d += 180
	return d
}

export function annotate(L: WallLayout, rings: readonly LiquorRing[], axisLabels: readonly string[]): Overlay {
	const { m, n, ox, oy } = L
	const at = (j: number, r: number): [number, number] => [L.px[j] + L.dx[j] * r, L.py[j] + L.dy[j] * r]
	const top = (j: number) => L.edge[n * m + j]
	const o: Overlay = {
		datum: "",
		ticks: "",
		witness: "",
		core: "",
		coreTicks: "",
		axisLabels: [],
		dateLabels: [],
		anchors: [],
		marks: [],
		pith: L.cut === "plank" ? null : { x: ox, y: oy },
	}
	const core = L.coreSample
	const seg = (x1: number, y1: number, x2: number, y2: number) => `M${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}`

	// where each ring sits: the middle of its band where the band is widest, and on the date axis
	for (let k = 0; k < n; k++) {
		let best = 0
		let wide = -1
		for (let j = 0; j < m; j++) {
			const t = outerOf(L, k, j) - innerOf(L, k, j)
			if (t > wide) {
				wide = t
				best = j
			}
		}
		const [ax, ay] = at(best, (innerOf(L, k, best) + outerOf(L, k, best)) / 2)
		o.anchors.push({ x: ax, y: ay })
		const mid = (L.edge[k * m + core] + L.edge[(k + 1) * m + core]) / 2
		if (L.cut === "cross") {
			const [mx, my] = at(core, mid)
			o.marks.push({ x: mx, y: my })
		} else if (L.cut === "quarter") o.marks.push({ x: ox + mid, y: oy - 10 })
		else o.marks.push({ x: ox - 10, y: oy - mid })
	}

	// the first ring of each month and year, along the date axis
	const turns: { k: number; year: boolean; label: string }[] = []
	for (let k = 1; k < n; k++) {
		const [y0, m0] = rings[k - 1].date.split(".")
		const [y1, m1] = rings[k].date.split(".")
		if (y0 !== y1) turns.push({ k, year: true, label: y1 })
		else if (m0 !== m1) turns.push({ k, year: false, label: m1 })
	}

	if (L.cut === "plank") {
		const x0 = ox
		const x1 = L.w
		const datumY = PLANK.top - 8
		o.datum = seg(x0, datumY + 0.5, x1, datumY + 0.5)
		for (let i = 0; i <= 50; i++) {
			const x = x0 + (i / 50) * (x1 - x0)
			o.datum += seg(x, datumY, x, datumY + 3)
		}
		L.axisSample.forEach((j, i) => {
			const x = L.px[j]
			o.ticks += seg(x, datumY, x, datumY - 6)
			o.witness += seg(x, datumY + 5, x, oy - top(j) - 3)
			// ten names will not sit side by side across a phone: they stand on their ticks, reading upward
			o.axisLabels.push({ x, y: datumY - 10, text: axisLabels[i], rot: -90, anchor: "start" })
		})
		const rx = ox - 10
		o.core = seg(rx, oy - top(0), rx, oy)
		let last = Infinity
		for (const t of turns) {
			const y = oy - L.edge[t.k * m]
			o.coreTicks += seg(rx - (t.year ? 9 : 4), y, rx, y)
			if (t.year && last - y > 30) {
				o.dateLabels.push({ x: rx - 12, y: y - 4, text: t.label, rot: -90, anchor: "start" })
				last = y
			}
		}
		return o
	}

	const datumR = L.reach + 7
	const sweep = L.cut === "cross" ? Math.PI * 2 : Math.PI / 2
	const a0 = L.cut === "cross" ? -Math.PI / 2 : 0
	const polar = (a: number, r: number): [number, number] => [ox + Math.cos(a) * r, oy + Math.sin(a) * r]

	// the datum: a true arc the grown outline is read against
	const steps = L.cut === "cross" ? 100 : 50
	const [sx, sy] = polar(a0, datumR)
	if (L.cut === "cross") {
		const [hx, hy] = polar(a0 + Math.PI, datumR)
		o.datum = `M${f(sx)} ${f(sy)}A${f(datumR)} ${f(datumR)} 0 1 1 ${f(hx)} ${f(hy)}A${f(datumR)} ${f(datumR)} 0 1 1 ${f(sx)} ${f(sy)}`
	} else {
		const [ex, ey] = polar(a0 + sweep, datumR)
		o.datum = `M${f(sx)} ${f(sy)}A${f(datumR)} ${f(datumR)} 0 0 1 ${f(ex)} ${f(ey)}`
	}
	for (let i = 0; i < steps + (L.closed ? 0 : 1); i++) {
		const a = a0 + (i / steps) * sweep
		const [x1, y1] = polar(a, datumR)
		const [x2, y2] = polar(a, datumR + 3)
		o.datum += seg(x1, y1, x2, y2)
	}
	L.axisSample.forEach((j, i) => {
		const a = Math.atan2(L.dy[j], L.dx[j])
		const [x1, y1] = polar(a, datumR)
		const [x2, y2] = polar(a, datumR + 8)
		o.ticks += seg(x1, y1, x2, y2)
		const [wx1, wy1] = polar(a, top(j) + 4)
		const [wx2, wy2] = polar(a, datumR - 2)
		if (datumR - 2 > top(j) + 4) o.witness += seg(wx1, wy1, wx2, wy2)
		const [lx, ly] = polar(a, datumR + 17)
		o.axisLabels.push({ x: lx, y: ly, text: axisLabels[i], rot: upright((a * 180) / Math.PI + 90), anchor: "middle" })
	})

	if (L.cut === "cross") {
		const [cx1, cy1] = at(core, 0)
		const [cx2, cy2] = at(core, datumR)
		o.core = seg(cx1, cy1, cx2, cy2)
		for (const t of turns) {
			if (!t.year) continue
			const [x, y] = at(core, L.edge[t.k * m + core])
			o.coreTicks += seg(x, y - 6, x, y + 6)
			o.dateLabels.push({ x: x + 3, y: y - 8, text: t.label, rot: 0, anchor: "start" })
		}
	} else {
		// a rule along the top face, clear of the ink
		const ry = oy - 10
		o.core = seg(ox, ry, ox + datumR, ry)
		let last = -Infinity
		for (const t of turns) {
			const x = ox + L.edge[t.k * m]
			o.coreTicks += seg(x, ry - (t.year ? 9 : 4), x, ry)
			// every year is named; a month only where there is room for it
			if (t.year || x - last > 26) {
				o.dateLabels.push({ x: x + 3, y: ry - 6, text: t.label, rot: 0, anchor: "start" })
				last = x
			}
		}
	}
	return o
}

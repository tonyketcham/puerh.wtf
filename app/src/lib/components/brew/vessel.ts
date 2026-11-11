/**
 * Which drawing stands on the brew table for a session, and how full a steep fills it.
 *
 * Three of the log's vessels are drawn (teaware-drawing/vessels). A session brewed in one of them
 * gets that drawing, painting and all. Any other vessel gets a stand-in of the nearest shape, with
 * its print stripped (a cat on somebody else's gaiwan would be a lie) and a caption that says so.
 */
import type { SessionBrewing, SessionVessel } from "@/lib/types/session"
import type { VesselModel } from "../teaware-drawing/geometry"
import { DRAWINGS, type DrawingId, type DrawingSpec } from "../teaware-drawing/vessels"

export type TableVessel = {
	spec: DrawingSpec
	model: VesselModel
	/** the session's own vessel is the one drawn */
	exact: boolean
	/** what to call the vessel on the table */
	title: string
	slug: string | null
	/** for a stand-in: what is drawn in its place */
	standIn: string | null
	/** ml a steep puts in the drawing */
	fillMl: number
	/** ml the session logged per steep (the drawing's own capacity when it logged none) */
	ml: number
}

/** leave a little freeboard: nobody fills a gaiwan to the lip */
const WORKING_FILL = 0.94

const built = new Map<DrawingId, VesselModel>()
function modelOf(spec: DrawingSpec): VesselModel {
	let m = built.get(spec.id)
	if (!m) {
		m = spec.build()
		built.set(spec.id, m)
	}
	return m
}
const plain = new Map<DrawingId, VesselModel>()
function plainModelOf(spec: DrawingSpec): VesselModel {
	let m = plain.get(spec.id)
	if (!m) {
		m = { ...modelOf(spec), decals: [] }
		plain.set(spec.id, m)
	}
	return m
}

const drawing = (id: DrawingId) => DRAWINGS.find((d) => d.id === id)!

export function tableVessel(
	vessel: SessionVessel | null | undefined,
	brewing: SessionBrewing | null | undefined
): TableVessel {
	const own = vessel ? DRAWINGS.find((d) => d.slug && d.slug === vessel._slug) : undefined
	const spec = own ?? drawing(vessel?.kind === "teapot" ? "hongni-shuiping" : "cat-gaiwan")
	const exact = !!own
	const model = exact ? modelOf(spec) : plainModelOf(spec)
	const capacity = model.capacity ?? 100
	// what the real vessel holds, and what the session put in it
	const holds = vessel?.volume_ml && vessel.volume_ml > 0 ? vessel.volume_ml : capacity
	const logged = brewing?.liquid_amount && brewing.liquid_amount > 0 ? brewing.liquid_amount : null
	const ml = logged ?? Math.round(holds * WORKING_FILL)
	// the drawing fills as full as the real vessel would be
	const fraction = Math.min(WORKING_FILL, (ml / holds) * WORKING_FILL)
	return {
		spec,
		model,
		exact,
		title: vessel?.title ?? brewing?.vessel?.trim() ?? "Gaiwan",
		slug: vessel?._slug ?? null,
		standIn: exact ? null : vessel?.kind === "teapot" ? "a plain teapot" : "a plain gaiwan",
		fillMl: capacity * fraction,
		ml,
	}
}

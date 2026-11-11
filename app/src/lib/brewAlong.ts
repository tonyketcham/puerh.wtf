/**
 * Brew along: a session's logged brew (leaf, water, first steep + increment) played back as a
 * live gongfu timer. This is the pure half: the brew's state machine, its clock, and what the
 * log has to say at each point of it. No React, no DOM; time always comes in as an argument, so
 * a brew survives a reload or a throttled tab (nothing here counts ticks).
 */
import type { NoteStage, SessionBrewing, SessionNotes } from "@/lib/types/session"
import { NOTE_STAGES } from "@/lib/types/session"
import { findSteepMentions, steepSeconds } from "@/lib/steeps"

// ---------------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------------

/** A rinse is a flash: water on, water off. */
export const RINSE_SECONDS = 5
/** Sessions with no logged schedule brew on a plain gongfu ladder. */
const FALLBACK = { first: 10, increment: 5 }
/** The brewer may push the whole ladder this far either way (seconds). */
const OFFSET_MIN = -120
const OFFSET_MAX = 600

export type BrewSchedule = {
	first: number
	increment: number
	/** false when the session logged no first steep and the fallback ladder is in use */
	logged: boolean
}

export function brewSchedule(brewing: SessionBrewing | null | undefined): BrewSchedule {
	const first = brewing?.first_infusion_duration
	if (first == null || !Number.isFinite(first) || first <= 0) return { ...FALLBACK, logged: false }
	return { first, increment: brewing?.infusion_increment ?? 0, logged: true }
}

/**
 * Seconds steep n is timed for: the logged ladder plus the brewer's running offset, never under a
 * second. n = 0 is the rinse, which the offset leaves alone.
 */
export function plannedSeconds(
	brewing: SessionBrewing | null | undefined,
	n: number,
	offset = 0
): number {
	if (n <= 0) return RINSE_SECONDS
	const s = brewSchedule(brewing)
	const base = s.logged ? steepSeconds(brewing, n) ?? s.first : s.first + (n - 1) * s.increment
	return Math.max(1, Math.round(base + offset))
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export type BrewPhase = "ready" | "steeping" | "done"

export type SteepRecord = {
	/** steep number; 0 = rinse */
	n: number
	/** seconds it was timed for */
	planned: number
	/** seconds the water was actually on the leaf */
	actual: number
	/** epoch ms it was poured off */
	at: number
}

export type BrewState = {
	v: 1
	slug: string
	phase: BrewPhase
	/** the steep on the leaf, or the next one up (1-based) */
	steep: number
	/** the water on the leaf right now is the rinse */
	rinsing: boolean
	/** epoch ms the water went on (null unless steeping) */
	pouredAt: number | null
	/** epoch ms the last steep came off (drives the drain; null before any) */
	decantedAt: number | null
	/** seconds the brewer has pushed the ladder by */
	offset: number
	log: SteepRecord[]
	/** epoch ms of the first pour */
	startedAt: number | null
	endedAt: number | null
}

export type BrewAction =
	| { type: "pour"; now: number }
	| { type: "rinse"; now: number }
	| { type: "decant"; now: number; planned: number }
	| { type: "nudge"; seconds: number }
	| { type: "finish"; now: number; planned: number }
	| { type: "reset" }

export function initialBrew(slug: string): BrewState {
	return {
		v: 1,
		slug,
		phase: "ready",
		steep: 1,
		rinsing: false,
		pouredAt: null,
		decantedAt: null,
		offset: 0,
		log: [],
		startedAt: null,
		endedAt: null,
	}
}

/** Nothing has been poured yet: the leaf is dry, and a rinse is still on offer. */
export const isUntouched = (s: BrewState) => s.phase === "ready" && s.log.length === 0

/** A brew worth keeping on screen (and in storage): something is, or has been, on the leaf. */
export const isUnderway = (s: BrewState) => s.phase === "steeping" || s.log.length > 0

function decant(s: BrewState, now: number, planned: number): BrewState {
	if (s.phase !== "steeping" || s.pouredAt == null) return s
	const record: SteepRecord = {
		n: s.rinsing ? 0 : s.steep,
		planned,
		actual: Math.max(0, (now - s.pouredAt) / 1000),
		at: now,
	}
	return {
		...s,
		phase: "ready",
		steep: s.rinsing ? s.steep : s.steep + 1,
		rinsing: false,
		pouredAt: null,
		decantedAt: now,
		log: [...s.log, record],
	}
}

export function brewReducer(s: BrewState, a: BrewAction): BrewState {
	switch (a.type) {
		case "pour":
			if (s.phase !== "ready") return s
			return {
				...s,
				phase: "steeping",
				rinsing: false,
				pouredAt: a.now,
				startedAt: s.startedAt ?? a.now,
			}
		case "rinse":
			// only the dry leaf gets rinsed
			if (!isUntouched(s)) return s
			return { ...s, phase: "steeping", rinsing: true, pouredAt: a.now, startedAt: a.now }
		case "decant":
			return decant(s, a.now, a.planned)
		case "nudge":
			return { ...s, offset: Math.min(OFFSET_MAX, Math.max(OFFSET_MIN, s.offset + a.seconds)) }
		case "finish": {
			const poured = decant(s, a.now, a.planned)
			if (!isUnderway(poured)) return poured
			return { ...poured, phase: "done", endedAt: a.now }
		}
		case "reset":
			return initialBrew(s.slug)
	}
}

// ---------------------------------------------------------------------------
// Clock
// ---------------------------------------------------------------------------

/** Seconds the water has been on the leaf (0 unless steeping). */
export function elapsedSeconds(s: BrewState, now: number): number {
	return s.phase === "steeping" && s.pouredAt != null ? Math.max(0, (now - s.pouredAt) / 1000) : 0
}

export type BrewClock = {
	/** whole seconds shown: counting down to the pour-off, then up past it */
	seconds: number
	/** past the planned time: pour it off */
	over: boolean
	/** "0:12", "+0:03" */
	text: string
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`

/**
 * What the big clock reads. Counting down it shows the ceiling, so a 10 s steep opens on 0:10 and
 * lands on 0:00 at the moment it is done; past that it counts the overrun up.
 */
export function brewClock(elapsed: number, planned: number): BrewClock {
	const left = planned - elapsed
	if (left > 0) {
		const seconds = Math.ceil(left - 1e-6)
		return { seconds, over: false, text: mmss(seconds) }
	}
	const seconds = Math.floor(-left + 1e-6)
	return { seconds, over: true, text: `+${mmss(seconds)}` }
}

export type BrewTotals = {
	/** steeps drunk (the rinse isn't) */
	steeps: number
	/** ml of water over the leaf, rinse included */
	water: number
	/** seconds the leaf spent under water */
	contact: number
	/** seconds from the first pour to now (or to the end) */
	session: number
}

export function brewTotals(s: BrewState, ml: number | null | undefined, now: number): BrewTotals {
	const steeps = s.log.filter((r) => r.n > 0).length
	return {
		steeps,
		water: (ml ?? 0) * (s.log.length + (s.phase === "steeping" ? 1 : 0)),
		contact: s.log.reduce((sum, r) => sum + r.actual, 0),
		session: s.startedAt == null ? 0 : Math.max(0, ((s.endedAt ?? now) - s.startedAt) / 1000),
	}
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/** A brew left alone this long is over: the leaf has gone cold. */
export const BREW_STALE_MS = 6 * 60 * 60 * 1000

/** A stored brew for this slug that can be picked back up, or null. */
export function reviveBrew(raw: unknown, slug: string, now: number): BrewState | null {
	if (!raw || typeof raw !== "object") return null
	const s = raw as Partial<BrewState>
	if (s.v !== 1 || s.slug !== slug || !Array.isArray(s.log)) return null
	if (s.phase !== "ready" && s.phase !== "steeping" && s.phase !== "done") return null
	if (typeof s.steep !== "number" || s.steep < 1) return null
	const last = Math.max(s.pouredAt ?? 0, s.decantedAt ?? 0, s.endedAt ?? 0, s.startedAt ?? 0)
	if (!last || now - last > BREW_STALE_MS) return null
	if (s.phase === "steeping" && typeof s.pouredAt !== "number") return null
	return { ...initialBrew(slug), ...s } as BrewState
}

// ---------------------------------------------------------------------------
// What the log says
// ---------------------------------------------------------------------------

/** What to do with each stage of the notes while brewing. */
export const STAGE_CUE: Record<NoteStage, string> = {
	dry_leaf_nose: "warm the vessel, drop the leaf in, breathe it",
	wet_leaf_nose: "lift the lid and smell it",
	taste: "the first sips",
	mouthfeel: "hold it, move it around",
	finish: "wait after the swallow",
	empty_cup: "smell the cup once it's drained",
	cha_qi: "how it sits in the body",
}

/** The stages in the order a session meets them, cup by cup. */
const BY_CUP: readonly NoteStage[] = [
	"wet_leaf_nose",
	"taste",
	"mouthfeel",
	"finish",
	"empty_cup",
	"cha_qi",
]

/**
 * The stage of the notes a brew is at: the dry leaf before any water, the wet leaf once it has
 * been rinsed or the first steep is on, then one stage per cup drunk. Skips to the nearest stage
 * the session actually has notes for; null when it has none.
 */
export function noteStageAt(
	s: BrewState,
	notes: Partial<SessionNotes> | null | undefined
): NoteStage | null {
	const has = (stage: NoteStage) => !!notes?.[stage]?.trim()
	if (!NOTE_STAGES.some(has)) return null
	let want: NoteStage
	if (isUntouched(s)) want = "dry_leaf_nose"
	else {
		// cups drunk, counting the one in hand between steeps
		const cups = s.log.filter((r) => r.n > 0).length
		want = BY_CUP[Math.min(BY_CUP.length - 1, cups)]
	}
	if (has(want)) return want
	// nearest stage with notes, in tasting order, looking ahead first
	const order = ["dry_leaf_nose", ...BY_CUP] as NoteStage[]
	const i = order.indexOf(want)
	for (let d = 1; d < order.length; d++) {
		if (i + d < order.length && has(order[i + d])) return order[i + d]
		if (i - d >= 0 && has(order[i - d])) return order[i - d]
	}
	return null
}

const BLOCK_END = /<\/(?:p|li|h[1-6]|blockquote|td|th|dd|dt|figcaption|pre)>|<br\s*\/?>/gi
const ENTITIES: Record<string, string> = {
	"&amp;": "&",
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&#39;": "'",
	"&apos;": "'",
	"&nbsp;": " ",
}

/** The write-up as plain text blocks (one per paragraph, list item or heading). */
function textBlocks(html: string): string[] {
	return html
		.replace(BLOCK_END, "\n")
		.replace(/<[^>]+>/g, "")
		.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, (e) => ENTITIES[e] ?? e)
		.split("\n")
		.map((b) => b.replace(/\s+/g, " ").trim())
		.filter(Boolean)
}

const QUOTE_MAX = 220

/**
 * What the write-up says about each steep: for every steep the prose names ("second infusion",
 * "steeps 3-5", "the rinse"), the sentence that names it. First mention wins; a range covers
 * every steep in it. Keys are steep numbers, 0 the rinse.
 */
export function steepQuotes(html: string | null | undefined): Map<number, string> {
	const quotes = new Map<number, string>()
	if (!html) return quotes
	for (const block of textBlocks(html)) {
		// sentence spans within the block
		const spans: [number, number][] = []
		let from = 0
		for (const m of block.matchAll(/[.!?]+(?=\s|$)/g)) {
			const to = (m.index ?? 0) + m[0].length
			spans.push([from, to])
			from = to
		}
		if (from < block.length) spans.push([from, block.length])
		for (const mention of findSteepMentions(block)) {
			const span = spans.find(([a, b]) => mention.index >= a && mention.index < b)
			if (!span) continue
			let text = block.slice(span[0], span[1]).trim()
			if (text.length > QUOTE_MAX) text = `${text.slice(0, QUOTE_MAX - 1).trimEnd()}…`
			for (let n = mention.n; n <= (mention.nEnd ?? mention.n); n++)
				if (!quotes.has(n)) quotes.set(n, text)
		}
	}
	return quotes
}

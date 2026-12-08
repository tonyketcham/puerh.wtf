"use client"

/**
 * Route morphs into an entity page (plan §3.2 Motion): the clicked chip, crumb or peek header
 * grows into the page's Rock 3D title; everything else cross-fades.
 *
 * Why not React's <ViewTransition>: with Next 16's App Router the new page reaches the DOM in
 * a commit React doesn't consider for view transitions (no transition ever starts on a Link
 * navigation, verified on the static export), while a Suspense reveal on first load *does*
 * start one: a whole-page cross-fade on every hard load. So the morph drives the View
 * Transitions API itself, the way next-view-transitions does:
 *
 * 1. on a plain click, the source borrows the destination title's view-transition-name
 * 2. document.startViewTransition snapshots the old page, and its update callback pushes the
 *    route and waits
 * 3. the new title's layout effect (EntityTitle) clears the borrowed name and resolves the
 *    wait, so the new snapshot pairs the title with the source and the browser morphs it
 *
 * Browsers without the API just navigate. Reduced motion keeps the cross-fade and drops the
 * morph (transitions.css).
 *
 * Session pages morph too (the second half of this file), with the same handshake but without
 * a view transition: its snapshot costs more than a session navigation can spare. See there.
 */
import { useRouter } from "next/navigation"
import { useCallback, type MouseEvent } from "react"
import type { PageKind } from "@/lib/peek"
import {
	abortImageMorph,
	beginImageMorph,
	TAKEOVER_MS,
	imageMorphArriving,
	imageMorphCommitted,
} from "@/lib/components/session/imageMorph"

const SOURCE_ATTR = "data-vt-source"
/** view-transition-class shared by the title morph (timing lives in transitions.css) */
export const TITLE_CLASS = "entity-title"
/** give up on a page that never mounts a title (a 404, a slow network) and let it swap */
const MOUNT_TIMEOUT_MS = 2500

type Pending = { name: string; resolve: () => void }
let pending: Pending | null = null

/** What a title can belong to: an entity page, or a word of the flavor lexicon (/lexicon/[slug]). */
export type MorphKind = PageKind | "descriptor"

/**
 * A second pair that may ride along with the title: an element on the old page that grows
 * into one on the new page (the origin map inset → the origin page's hero map). The new page's
 * element carries the name itself; the source borrows it for the snapshot like the title does.
 */
export type MorphCompanion = { el: Element | null | undefined; name: string; className: string }

/** view-transition-class of the origin map morph (timing lives in map/map.css) */
export const ORIGIN_MAP_CLASS = "origin-map"

/** The view-transition-name of an origin's map (inset in Properties or a peek → page hero). */
export function originMapTransitionName(slug: string): string {
	return `origin-map-${slug.replace(/[^a-zA-Z0-9_-]/g, "_")}`
}

/** A valid CSS <custom-ident> for an entity's title. */
export function titleTransitionName(kind: MorphKind, slug: string): string {
	return `entity-${kind}-${slug.replace(/[^a-zA-Z0-9_-]/g, "_")}`
}

/** Clear borrowed names (the source may stay mounted, e.g. a Properties chip). */
export function clearMorphSources() {
	if (typeof document === "undefined") return
	for (const el of document.querySelectorAll<HTMLElement | SVGElement>(`[${SOURCE_ATTR}]`)) {
		el.style.removeProperty("view-transition-name")
		el.style.removeProperty("view-transition-class")
		el.removeAttribute(SOURCE_ATTR)
	}
}

/** Called by EntityTitle when it mounts: the new page is in the DOM, take the new snapshot. */
export function titleMounted(kind: MorphKind, slug: string) {
	clearMorphSources()
	if (pending && pending.name === titleTransitionName(kind, slug)) {
		pending.resolve()
		pending = null
	}
}

/** A plain primary click (new-tab and modified clicks keep the browser's behavior). */
export function isPlainClick(e: {
	button: number
	metaKey: boolean
	ctrlKey: boolean
	shiftKey: boolean
	altKey: boolean
}) {
	return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
}

type Router = ReturnType<typeof useRouter>

/**
 * Navigate to an entity page, morphing `source` into its title. Returns false (and does
 * nothing) when the browser can't, so the caller lets its link navigate normally.
 */
export function navigateWithMorph(
	router: Router,
	href: string,
	source: Element | null | undefined,
	kind: MorphKind,
	slug: string,
	companions: MorphCompanion[] = []
): boolean {
	if (typeof document === "undefined" || !("startViewTransition" in document)) return false
	if (`${location.pathname}` === href) return false
	const name = titleTransitionName(kind, slug)
	cancelSessionMorph()
	clearMorphSources()
	pending?.resolve()
	if (source instanceof HTMLElement) {
		source.style.setProperty("view-transition-name", name)
		source.style.setProperty("view-transition-class", TITLE_CLASS)
		source.setAttribute(SOURCE_ATTR, "")
	}
	for (const c of companions) {
		if (!(c.el instanceof HTMLElement || c.el instanceof SVGElement)) continue
		c.el.style.setProperty("view-transition-name", c.name)
		c.el.style.setProperty("view-transition-class", c.className)
		c.el.setAttribute(SOURCE_ATTR, "")
	}
	const transition = document.startViewTransition(
		() =>
			new Promise<void>((resolve) => {
				const done = () => {
					window.clearTimeout(timer)
					resolve()
				}
				const timer = window.setTimeout(() => {
					clearMorphSources()
					done()
				}, MOUNT_TIMEOUT_MS)
				pending = { name, resolve: done }
				router.push(href)
			})
	)
	transition.finished.finally(clearMorphSources).catch(() => {})
	return true
}

/**
 * onClick for a link into an entity page: on a plain click, prevent the link's own
 * navigation and morph instead. The morphing element defaults to the clicked one; pass a
 * selector (a descendant, like a card's name) or a function to pick another.
 */
export function useMorphClick(
	kind: MorphKind,
	slug: string,
	href: string | null,
	source?: string | ((el: HTMLElement) => Element | null | undefined)
) {
	const router = useRouter()
	return useCallback(
		(e: MouseEvent<HTMLElement>) => {
			if (!href || e.defaultPrevented || !isPlainClick(e)) return
			const el = e.currentTarget
			const picked =
				typeof source === "function" ? source(el) : source ? el.querySelector(source) : null
			if (navigateWithMorph(router, href, picked ?? el, kind, slug)) e.preventDefault()
		},
		[router, href, kind, slug, source]
	)
}

/* ---------------------------------------------------------------------------------------------
 * Into a session: the title you clicked (a log card, an Explorer row, a command bar result)
 * becomes the page's Rock 3D title, and the page's own parts arrive behind it in one short
 * cascade.
 *
 * Same handshake as above (the click notes its source, the title's layout effect lands it),
 * but no view transition. A transition's old snapshot is not free, and it grows with the page: from
 * the call to the update callback Chrome took 8ms on the 404 page, 22ms on the home page and
 * 33ms on a session (desktop GPU, static export), holding ordinary tasks back until the frame
 * that takes it is out. Wrapped around a session navigation, with the route push left on the
 * click where it belongs, it still put 33-54ms on click → commit, and every click that landed
 * while it waited for the page went to <html> instead of its link. A session is too heavy a
 * page to arrive late for a flourish, so here the morph may never cost navigation time:
 *
 * - The route push is not ours. The link (or router.push) navigates on the click exactly as it
 *   does without a morph; the click only notes where the clicked name is.
 * - Nothing is snapshotted and nothing waits. While React renders the session, the page being
 *   left recedes (an opacity animation, on the compositor). When the session commits, a copy of
 *   its title is lifted above the page at the clicked name's place and flown to the title's own
 *   by transform alone, so it runs through the main-thread work of a page that has just mounted.
 * - The page is the live page throughout: a second click navigates, wherever it lands.
 * - Browsing fast (a navigation within RAPID_NAV_MS of the last, or while one is in flight)
 *   drops what is running and navigates plainly.
 * - Back/forward never morph: they restore a page and its scroll position at once.
 * ------------------------------------------------------------------------------------------ */

/** the lifted copy of the title */
const FLIGHT_CLASS = "session-title-flight"
/** the title's travel: by distance, fast out and a long settle, like a thing with mass */
const TRAVEL_MS = { min: 220, max: 320 } as const
const TRAVEL_EASE = "cubic-bezier(0.3, 0.3, 0.1, 1)"
/** the page being left recedes to this, this fast; its parts arrive from the same level */
const RECEDE = { opacity: 0.3, ms: 120, ease: "cubic-bezier(0, 0, 0.4, 1)" } as const
/** a navigation this soon after the last one is browsing, not arriving */
const RAPID_NAV_MS = 500
/** a session that has not arrived by now arrives plainly, to a page given back its ink */
const WAIT_BUDGET_MS = 600
/**
 * The cascade. One order, on one clock, the compositor's (so it starts with the session's first
 * frame on screen, some 50ms after the commit, however busy the page is by then):
 *
 *   click   the page being left recedes to 30% in 120ms, while React renders
 *   0       the session's first frame: its parts at that same 30% (the swap is a cut between
 *           equals, and the column is never empty), a copy of its title on the clicked name
 *   0       the title travels to its own place: 220-320ms, by distance
 *   40      the photo cube      \
 *   80      the notes            }  180ms each: all in by 300
 *   120     the steep gutter    /
 *   360     the title's liquor pours in (SessionTitle)
 *
 * Only the title moves. The rest fades, because the notes and the gutter are measured where
 * they stand (FlowAroundArticle, SteepGutter): a part in flight would be measured wrong. What
 * both pages share (Explorer, command bar, and between two sessions the breadcrumb, Properties
 * and status bar) is never touched: it holds still.
 */
const CASCADE: readonly (readonly [part: string, delay: number])[] = [
	["[data-photo-cube]", 40],
	["[data-session-article]", 80],
	["[data-steep-gutter] > nav", 120],
]
/**
 * From a card with a photo, the photo leads instead (imageMorph.ts): a field of noise draws it
 * out across the page to the cube's front face in 600-780ms, and the cube grows out of it. The
 * rest falls in behind it (and the title's copy passes behind the photo, not over it):
 *
 *   click   the page recedes; the thumbnail stays lit and still, taken over by the shader
 *   0       the photo starts across (as soon as the cube's face and its image are there)
 *   60      the title's flight, a beat behind, landing well before the photo
 *   220     the notes     \  held back so the photo crosses a quiet page,
 *   300     the gutter    /  and still in before it lands
 *   land    the cube grows out of the landed photo (SessionCarousel, EMERGE): ~450ms
 */
const BEHIND_PHOTO = { title: 60, parts: 140 } as const
const PART = { ms: 180, ease: "cubic-bezier(0, 0, 0.2, 1)" } as const
/** arriving from elsewhere, the frame around the session is new too: it comes in with the title */
const FRAME_PARTS = "[data-properties-panel] > *, [data-statusbar-layout] > footer"
/** reduced motion: nothing travels or recedes; the parts fade in together, this fast */
const REDUCED_MS = 160

/** A click into a session that has not committed yet. */
type SessionMorph = {
	slug: string
	/** where the clicked name was */
	from: DOMRect
	reduce: boolean
	/** the page being left, receding */
	receding: Animation | null
	/** the frame around the session (breadcrumb, Properties, status bar) is new too */
	frame: boolean
	/** when the click was, by performance.now() */
	started: number
	timer: number
}
/** A title in flight: the copy, and the real heading it stands in for. */
type Flight = { title: HTMLElement; copy: HTMLElement; timer: number }

let sessionMorph: SessionMorph | null = null
let flight: Flight | null = null
/** the parts of the session that are still fading in */
let arriving: Animation[] = []
let lastSessionNav = -Infinity
let listening = false

const stripSlash = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p)

/**
 * Where an element's text is, rather than its box: a card's title is a block as wide as its
 * column, and the title should grow from the name, not from the column. Clipped to the box, for
 * a name that is cut short with an ellipsis.
 */
function inkRect(el: HTMLElement): DOMRect {
	const box = el.getBoundingClientRect()
	const range = document.createRange()
	range.selectNodeContents(el)
	let left = Infinity
	let top = Infinity
	let right = -Infinity
	let bottom = -Infinity
	for (const r of range.getClientRects()) {
		// (not the visually hidden text some titles carry for screen readers)
		if (r.width < 2 || r.height < 2) continue
		left = Math.min(left, Math.max(r.left, box.left))
		top = Math.min(top, Math.max(r.top, box.top))
		right = Math.max(right, Math.min(r.right, box.right))
		bottom = Math.max(bottom, Math.min(r.bottom, box.bottom))
	}
	return right - left > 1 && bottom - top > 1
		? new DOMRect(left, top, right - left, bottom - top)
		: box
}

function settleArrival() {
	for (const part of arriving) part.cancel()
	arriving = []
}

function landFlight() {
	if (!flight) return
	const { title, copy, timer } = flight
	flight = null
	window.clearTimeout(timer)
	copy.remove()
	title.style.removeProperty("visibility")
}

/** What a morph into a session sends back: the session being read, else the whole page. */
const leavingPage = () =>
	document.querySelector<HTMLElement>("[data-session-root]") ?? document.querySelector<HTMLElement>("main")

/**
 * The page being left recedes under a veil of the page's own ground colour, laid over it, and
 * not by its own opacity. To the eye the two are the same thing (content at 30% over the
 * ground is the ground at 70% over the content). To the browser they are not: opacity on `main`
 * turns everything in it into one compositing group, built on the main thread at the click and
 * kept up for every frame anything inside it changes, and the main thread is the navigation's.
 * Measured against the page without it: 8 to 12 ms later to commit on the home log and an
 * entity page, and 5 to 20% later under a 4x CPU throttle, where the home log's own per-frame
 * work makes every such frame dear. The veil is one flat layer that is already there.
 */
let veil: HTMLElement | null = null

/**
 * A pointer or the keyboard is on a link into a session: have the veil in the page now, so
 * that the click adds no layer, only moves and fades one.
 */
export function readySessionMorph() {
	if (typeof document === "undefined" || veil?.isConnected) return
	veil = document.createElement("div")
	veil.dataset.sessionRecede = ""
	veil.setAttribute("aria-hidden", "true")
	// over the page's content and under its fixed chrome (the search bar is z-40), the photo's
	// overlay (99) and the title's flying copy (100)
	veil.style.cssText =
		"position:fixed;left:0;top:0;width:0;height:0;z-index:39;pointer-events:none;opacity:0;will-change:opacity"
	document.body.appendChild(veil)
}

/** Lay the veil over `leaving` (as much of it as is on screen) and let it come down. */
function recede(leaving: HTMLElement, delay: number): Animation | null {
	readySessionMorph()
	if (!veil) return null
	const rect = leaving.getBoundingClientRect()
	const left = Math.max(0, rect.left)
	const top = Math.max(0, rect.top)
	const width = Math.min(window.innerWidth, rect.right) - left
	// (its content may run on past its own box: a page that scrolls is taller than its `main`)
	const bottom = rect.top + Math.max(rect.height, leaving.scrollHeight)
	const height = Math.min(window.innerHeight, bottom) - top
	if (width <= 0 || height <= 0) return null
	const style = veil.style
	style.left = `${left}px`
	style.top = `${top}px`
	style.width = `${width}px`
	style.height = `${height}px`
	style.backgroundColor = getComputedStyle(document.body).backgroundColor
	return veil.animate(
		{ opacity: [0, 1 - RECEDE.opacity] },
		{ duration: RECEDE.ms, delay, easing: RECEDE.ease, fill: "forwards" }
	)
}

/** Give the page being left its ink back: at once when its session has arrived, else gently. */
function stopReceding(morph: SessionMorph, arrived: boolean) {
	const receding = morph.receding
	morph.receding = null
	if (!receding) return
	if (arrived || !veil?.isConnected) return receding.cancel()
	const back = veil.animate(
		{ opacity: [getComputedStyle(veil).opacity, "0"] },
		{ duration: RECEDE.ms, easing: "ease-out" }
	)
	receding.cancel()
	back.finished.catch(() => {})
}

/** Drop a session morph (waiting, in flight or settling): the next thing wins. */
export function cancelSessionMorph() {
	if (typeof document === "undefined") return
	if (sessionMorph) {
		window.clearTimeout(sessionMorph.timer)
		stopReceding(sessionMorph, false)
		sessionMorph = null
	}
	landFlight()
	settleArrival()
	abortImageMorph()
}

/**
 * True while a click into a session (this one, when given) is waiting for it to commit. Its page
 * reads this as it renders, to fold its own entrances into the cascade instead of playing them
 * apart.
 */
export function sessionArriving(slug?: string): boolean {
	return !!sessionMorph && (slug === undefined || sessionMorph.slug === slug)
}

/**
 * Note that this click is navigating into a session, from `source`. Never navigates and never
 * delays: the caller's link (or router.push) does that, now. Returns whether a morph is armed.
 */
export function morphIntoSession(
	slug: string,
	href: string,
	source: Element | null | undefined,
	photo?: Element | null
): boolean {
	if (typeof document === "undefined" || typeof Element.prototype.animate !== "function") return false
	const now = performance.now()
	const rapid = sessionMorph !== null || flight !== null || now - lastSessionNav < RAPID_NAV_MS
	lastSessionNav = now
	cancelSessionMorph()
	if (rapid || document.visibilityState !== "visible") return false
	if (!(source instanceof HTMLElement)) return false
	// the page we are on (a hash or nothing changes): no title will mount
	if (stripSlash(new URL(href, location.href).pathname) === stripSlash(location.pathname)) return false

	if (!listening) {
		listening = true
		window.addEventListener("popstate", cancelSessionMorph)
	}
	// an entity morph in flight is superseded like any other
	clearMorphSources()
	pending?.resolve()
	pending = null

	const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
	const session = document.querySelector<HTMLElement>("[data-session-root]")
	// between sessions only the session itself leaves; from anywhere else, the whole page
	const leaving = leavingPage()
	// A card's photo starts its own way to the cube now: its overlay comes up over the thumbnail
	// and stirs while the session renders (nothing here waits for it, or for anything). The page
	// recedes once it is up, so the photo is never seen to dim on its way from one to the other.
	const lifted = !reduce && photo instanceof HTMLElement && beginImageMorph(photo)
	const morph: SessionMorph = {
		slug,
		from: inkRect(source),
		reduce,
		receding: reduce || !leaving ? null : recede(leaving, lifted ? TAKEOVER_MS : 0),
		frame: !session,
		started: now,
		timer: window.setTimeout(() => {
			if (sessionMorph !== morph) return
			sessionMorph = null
			stopReceding(morph, false)
			abortImageMorph()
		}, WAIT_BUDGET_MS),
	}
	morph.receding?.finished.catch(() => {})
	sessionMorph = morph
	return true
}

/**
 * Called by SessionTitle when it mounts: the session is in the DOM, not yet painted. Starts the
 * cascade on the page's parts and, if a name was clicked, flies a copy of the title in from it.
 */
export function sessionTitleMounted(slug: string, title: HTMLElement | null) {
	const morph = sessionMorph
	if (!morph || morph.slug !== slug) return
	sessionMorph = null
	window.clearTimeout(morph.timer)
	// The wait is held to the clock, not only to its timer: a main thread busy rendering the
	// session can reach this point before a timer that was already due has had its turn, and a
	// session that took that long arrives plainly.
	if (performance.now() - morph.started > WAIT_BUDGET_MS) {
		stopReceding(morph, false)
		abortImageMorph()
		return
	}
	stopReceding(morph, true)
	landFlight()

	settleArrival()
	if (!title) return abortImageMorph()
	// the session is in the DOM: its cube registers for the photo in this same commit
	imageMorphCommitted()
	const behind = imageMorphArriving() ? BEHIND_PHOTO : { title: 0, parts: 0 }

	// the cascade (see CASCADE): opacity alone, so it is the compositor's to time
	const fade = (part: Element | null, from: number, delay: number, duration: number = PART.ms) => {
		if (!part) return
		const fading = part.animate(
			{ opacity: [from, 1] },
			{ delay, duration, easing: PART.ease, fill: "backwards" }
		)
		arriving.push(fading)
		fading.finished.catch(() => {})
	}
	const page = title.closest("[data-session-root]")
	for (const [part, delay] of CASCADE) {
		if (morph.reduce) fade(page?.querySelector(part) ?? null, RECEDE.opacity, 0, REDUCED_MS)
		else fade(page?.querySelector(part) ?? null, RECEDE.opacity, delay + behind.parts)
	}
	if (morph.frame && !morph.reduce) {
		for (const part of title.closest("main")?.querySelectorAll(FRAME_PARTS) ?? []) fade(part, 0, 0)
	}

	const to = title.getBoundingClientRect()
	const { from } = morph
	// nothing travels under reduced motion, nor from a name that was not on screen
	if (morph.reduce || to.width <= 0 || from.width < 1) return
	// long travels take longer, but not in proportion: nothing looks slow, nothing frantic
	const distance = Math.hypot(
		to.left + to.width / 2 - (from.left + from.width / 2),
		to.top + to.height / 2 - (from.top + from.height / 2)
	)
	const ms = Math.round(
		Math.min(TRAVEL_MS.max, Math.max(TRAVEL_MS.min, TRAVEL_MS.min + (distance - 150) * 0.13))
	)

	// The copy sits exactly on the heading, above everything (the name may have been clicked in
	// the Explorer, its drawer or the command bar, all of which sit over the page), and the
	// heading hides under it until it lands. It keeps the heading's box and type by value: the
	// classes that size the heading read the editor column, which the copy is no longer inside.
	const style = getComputedStyle(title)
	const copy = title.cloneNode(true) as HTMLElement
	copy.removeAttribute("data-session-title")
	copy.setAttribute("aria-hidden", "true")
	copy.classList.add(FLIGHT_CLASS)
	// From where the clicked name was, by transform alone. That runs on the compositor: through
	// the main-thread work of a page that has just mounted, and from the first frame the page is
	// actually on screen (some 50ms from now), not from this moment.
	const start = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${
		from.width / to.width
	})`
	Object.assign(copy.style, {
		left: `${to.left}px`,
		top: `${to.top}px`,
		width: `${to.width}px`,
		fontSize: style.fontSize,
		lineHeight: style.lineHeight,
		color: style.color,
		transform: start,
	})
	document.body.appendChild(copy)
	title.style.setProperty("visibility", "hidden")
	// (the timer: an animation that is never ticked, in a hidden tab, never finishes)
	const mine: Flight = { title, copy, timer: window.setTimeout(landFlight, ms + 600) }
	flight = mine
	const land = () => flight === mine && landFlight()
	copy
		.animate(
			{ transform: [start, "none"] },
			{ delay: behind.title, duration: ms, easing: TRAVEL_EASE, fill: "both" }
		)
		.finished.then(land, land)
}

/**
 * Called by SessionTitle as it unmounts: a copy still flying to it has nowhere to land. Checked
 * once the commit is done, by whether the heading has left the document: StrictMode runs this
 * cleanup on a heading that is staying (it replays every effect once in development).
 */
export function sessionTitleUnmounted(title: HTMLElement | null) {
	queueMicrotask(() => {
		if (flight && flight.title === title && !title.isConnected) landFlight()
	})
}

/**
 * onClick for a link into a session. It does not prevent the link's own navigation: the push
 * happens on this click either way, and the morph rides along when it can. The morphing
 * element defaults to the clicked one; pass a selector (a descendant, like a card's title).
 */
export function useSessionMorphClick(
	slug: string | null | undefined,
	href: string | null,
	source?: string,
	/** a descendant holding the photo that is warped into the session's cube, if the link has one */
	photo?: string
) {
	return useCallback(
		(e: MouseEvent<HTMLElement>) => {
			if (!slug || !href || e.defaultPrevented || !isPlainClick(e)) return
			const el = e.currentTarget
			morphIntoSession(
				slug,
				href,
				(source ? el.querySelector(source) : null) ?? el,
				photo ? el.querySelector(photo) : null
			)
		},
		[slug, href, source, photo]
	)
}

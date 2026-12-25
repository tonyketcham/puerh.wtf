"use client"

import AuthoringNav from "@/lib/authoring/AuthoringNav"
import SiteHeader from "./SiteHeader"
import FileTree from "./filetree/FileTree"
import type { ExplorerSession } from "../types/session"
import type { Vendor } from "../types/vendor"
import type { Category } from "../types/category"
import Panel from "./containers/Panel"
import {
	useCallback,
	useDeferredValue,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react"
import { usePathname } from "next/navigation"
import { MotionConfig } from "motion/react"
import { useAtom, useAtomValue, useStore } from "jotai"
import "simplebar-react/dist/simplebar.min.css"
import {
	EMPTY_FACETS,
	hasAnyFilter,
	matchesFilters,
	toggleEntityFilter,
	type FacetKey,
	type FacetState,
} from "@/lib/filters"
import { filtersAtom, replaceFilters } from "@/lib/store/filterState"
import { sessionMatchesDescriptor } from "@/lib/descriptors"
import { LEGACY_ORIGIN_SLUGS, originChain } from "@/lib/origins"
import { lexiconOf } from "@/lib/lexicon"
import { buildRelationIndex, sessionsOf } from "@/lib/relations"
import type { PageKind } from "@/lib/peek"
import { descriptorAtom, explorerSortAtom, relationIndexAtom } from "@/lib/store/sessionAtom"
import { sortSessions } from "@/lib/sessionSort"
import SessionSortToggle from "@/lib/components/explorer/SessionSortToggle"
import YearRuler from "@/lib/components/explorer/YearRuler"
import FilterTokens, { type FilterToken } from "@/lib/components/explorer/FilterTokens"
import DescriptorReferences from "@/lib/components/explorer/DescriptorReferences"
import SheetStack from "@/lib/components/explorer/SheetStack"
import Specimen, { measuredCups } from "@/lib/components/explorer/specimens"
import FlatEntityView from "@/lib/components/explorer/FlatEntityView"
import LiquorView from "@/lib/components/explorer/LiquorView"
import { sectionOf } from "@/lib/components/explorer/sections"
import OriginsView from "@/lib/components/explorer/OriginsView"
import VendorsView from "@/lib/components/explorer/VendorsView"
import StylesView from "@/lib/components/explorer/StylesView"
import LexiconView from "@/lib/components/explorer/LexiconView"
import {
	explorerHoverAtom,
	explorerViewAtom,
	explorerDrawerOpenAtom,
	EXPLORER_DOCK_QUERY,
	type ExplorerView,
} from "@/lib/components/explorer/state"
import { countBy, stripSlash } from "@/lib/components/explorer/views"
import { EXPLORER_DRAWER_ID } from "@/lib/components/explorer/ExplorerToggle"
import { useMediaQuery } from "@/lib/utils/useMediaQuery"
import { useFocusTrap } from "@/lib/utils/useFocusTrap"
import { cn } from "@/lib/utils/cn"
import { X } from "lucide-react"

export interface ExplorerProps {
	sessions: ExplorerSession[]
	vendors: Vendor[]
	categories: Category[]
	recordingKey?: string
}

/** All filter controls read and update the same atom; URL persistence lives at the root. */
function useFilters() {
	const pathname = usePathname()
	const [filters, setFilters] = useAtom(filtersAtom)

	const setFacets = useCallback(
		(next: FacetState | ((current: FacetState) => FacetState)) => {
			setFilters((current) => ({
				...current,
				facets: typeof next === "function" ? next(current.facets) : next,
			}))
		},
		[setFilters]
	)

	const setQ = useCallback(
		(q: string) => setFilters((current) => ({ ...current, q })),
		[setFilters]
	)

	return { q: filters.q, setQ, facets: filters.facets, setFacets, filters, pathname }
}

const yearOf = (s: ExplorerSession) =>
	s.production_year ? String(Math.trunc(Number(s.production_year))) : ""

const FACET_KIND: Record<FacetKey, string> = {
	styles: "style",
	origins: "origin",
	years: "vintage",
	vendors: "vendor",
	cultivars: "cultivar",
	tags: "tag",
	vessels: "vessel",
}

/**
 * Below xl the Explorer is a modal drawer: a navigation puts it away, Escape closes it, focus
 * moves in when it opens and back to the masthead toggle when it closes, and the page under
 * it holds still. Docked (xl and up) none of this applies.
 */
function useDrawer(pathname: string | null) {
	const [open, setOpen] = useAtom(explorerDrawerOpenAtom)
	const drawer = !useMediaQuery(EXPLORER_DOCK_QUERY)
	const drawerRef = useRef<HTMLDivElement>(null)
	const closeDrawer = useCallback(() => setOpen(false), [setOpen])
	const previousPath = useRef(pathname)

	useEffect(() => {
		if (previousPath.current !== pathname) setOpen(false)
		previousPath.current = pathname
	}, [pathname, setOpen])

	const drawerOpen = drawer && open
	useFocusTrap(drawerRef, drawerOpen)
	useEffect(() => {
		if (!drawerOpen) return
		const root = document.documentElement
		const overflow = root.style.overflow
		root.style.overflow = "hidden"
		drawerRef.current?.focus({ preventScroll: true })
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") setOpen(false)
		}
		window.addEventListener("keydown", onKey)
		return () => {
			window.removeEventListener("keydown", onKey)
			root.style.overflow = overflow
			document.querySelector<HTMLElement>("[data-explorer-toggle]")?.focus({ preventScroll: true })
		}
	}, [drawerOpen, setOpen])

	return { drawerOpen, closeDrawer, drawerRef }
}

/**
 * The left sidebar: site header plus the Explorer, which is also the site's contents page. The
 * vintage ruler and the filter tokens sit over a stack of eight sheets, one per section
 * (SheetStack), and narrow all of them: every count and every spine's picture is redrawn, each
 * list ignoring its own facet.
 */
export default function Explorer({ sessions, vendors, categories, recordingKey }: ExplorerProps) {
	const { q, setQ, facets, setFacets, filters, pathname } = useFilters()
	const [descriptor, setDescriptor] = useAtom(descriptorAtom)
	const [sort, setSort] = useAtom(explorerSortAtom)
	const [view, setView] = useAtom(explorerViewAtom)
	const [hover, setHover] = useAtom(explorerHoverAtom)
	const { drawerOpen, closeDrawer, drawerRef } = useDrawer(pathname)

	const query = q.toLowerCase().trim()
	const sharedIndex = useAtomValue(relationIndexAtom)
	const index = useMemo(
		() => (sharedIndex.sessions === sessions ? sharedIndex : buildRelationIndex(sessions)),
		[sharedIndex, sessions]
	)

	// Reuse the non-year pool while scrubbing: relation/query matching does not change
	// with either handle. Only membership in the selected year set needs recomputing.
	const { styles, origins, vendors: vendorFilters, cultivars, tags, vessels } = facets
	const otherFacetsJson = JSON.stringify({
		styles,
		origins,
		vendors: vendorFilters,
		cultivars,
		tags,
		vessels,
		years: EMPTY_FACETS.years,
	})
	const otherFacets = useMemo<FacetState>(() => JSON.parse(otherFacetsJson), [otherFacetsJson])
	const sessionsExceptYears = useMemo(
		() => sessions.filter((s) => matchesFilters(s, otherFacets, query)),
		[sessions, otherFacets, query]
	)
	const selectedYearSet = useMemo(() => new Set(facets.years), [facets.years])
	const filteredSessions = useMemo(
		() =>
			selectedYearSet.size
				? sessionsExceptYears.filter((s) => selectedYearSet.has(yearOf(s)))
				: sessionsExceptYears,
		[sessionsExceptYears, selectedYearSet]
	)
	// Each entity view counts sessions passing every filter but its own. Every view stays
	// mounted (see the panes below), so each keeps its own pool: switching views recomputes
	// nothing, and a filter only refilters the views whose facet it touches.
	const poolExcept = (facet: FacetKey) =>
		facets[facet].length
			? sessions.filter((s) => matchesFilters(s, facets, query, { ignore: [facet] }))
			: filteredSessions
	/* eslint-disable react-hooks/exhaustive-deps -- poolExcept reads exactly these */
	const originsPool = useMemo(() => poolExcept("origins"), [sessions, facets, query, filteredSessions])
	const vendorsPool = useMemo(() => poolExcept("vendors"), [sessions, facets, query, filteredSessions])
	const stylesPool = useMemo(() => poolExcept("styles"), [sessions, facets, query, filteredSessions])
	const cultivarsPool = useMemo(() => poolExcept("cultivars"), [sessions, facets, query, filteredSessions])
	const vesselsPool = useMemo(() => poolExcept("vessels"), [sessions, facets, query, filteredSessions])
	/* eslint-enable react-hooks/exhaustive-deps */
	// display order (sessions arrive newest first, so date needs no sort)
	const orderedSessions = useMemo(
		() => (sort === "date" ? sessions : sortSessions(sessions, sort)),
		[sessions, sort]
	)
	const sortedSessions = useMemo(() => {
		if (sort === "date") return filteredSessions
		const kept = new Set(filteredSessions.map((s) => s.id))
		return orderedSessions.filter((s) => kept.has(s.id))
	}, [filteredSessions, orderedSessions, sort])
	const sessionTreeData = useMemo(
		() => [
			{
				id: "sessions",
				title: "Sessions",
				children: sortedSessions,
				total: hasAnyFilter(filters) ? sessions.length : undefined,
			},
		],
		[sortedSessions, filters, sessions.length]
	)

	// Descriptor "find references"
	const descriptorTerm = descriptor?.term ?? null
	const references = useMemo(() => {
		if (!descriptorTerm) return null
		const all = new Set(
			sessions.filter((s) => sessionMatchesDescriptor(s, descriptorTerm)).map((s) => s._slug)
		)
		const visible = sortedSessions.filter((s) => all.has(s._slug)).map((s) => s._slug)
		return { total: all.size, visible }
	}, [descriptorTerm, sessions, sortedSessions])

	// The entity row under the pointer previews its vintages on the ruler
	const previewYears = useMemo(() => {
		if (!hover) return null
		const years = sessionsOf(index, hover.kind, hover.slug)
			.map((s) => Math.trunc(Number(s.production_year)))
			.filter((y) => Number.isFinite(y) && y > 0)
		return years.length ? new Set(years) : null
	}, [hover, index])

	// Active filter tokens (labels resolved from the data, so command-bar filters read nicely)
	const labels = useMemo(() => {
		const map = {
			styles: new Map<string, { label: string; color?: string }>(),
			vendors: new Map<string, { label: string }>(),
			origins: new Map<string, { label: string }>(),
			cultivars: new Map<string, { label: string }>(),
			tags: new Map<string, { label: string }>(),
			vessels: new Map<string, { label: string }>(),
		}
		for (const c of categories) map.styles.set(c._slug, { label: c.title, color: c.color ?? undefined })
		for (const st of index.nodes.style.values())
			map.styles.set(st.slug, { label: st.title, color: st.color ?? undefined })
		for (const v of vendors) map.vendors.set(v._slug, { label: v.title })
		for (const s of sessions) {
			// label every node of the chain, so a filter on a parent (e.g. ?origins=yunnan) reads nicely
			for (const o of (s.origin || []).flatMap(originChain)) {
				const label = { label: o.title || o._slug }
				map.origins.set(o._slug, label)
				map.origins.set(o.id, label)
			}
			for (const c of s.cultivar || []) map.cultivars.set(c._slug, { label: c.title })
			for (const t of s.tags || []) if (t?._slug) map.tags.set(t._slug, { label: t.title })
			for (const v of s.vessel || []) if (v?._slug) map.vessels.set(v._slug, { label: v.title })
		}
		for (const [legacy, slug] of Object.entries(LEGACY_ORIGIN_SLUGS)) {
			const label = map.origins.get(slug)
			if (label) map.origins.set(legacy, label)
		}
		return map
	}, [categories, vendors, sessions, index])

	const vintages = useMemo(
		() => [...new Set(sessions.map(yearOf).filter(Boolean).map(Number))].sort((a, b) => a - b),
		[sessions]
	)

	const tokens = useMemo(() => {
		const out: FilterToken[] = []
		if (q) {
			out.push({ id: "q", kind: "find", label: `“${q}”`, onRemove: () => setQ("") })
		}
		for (const key of ["styles", "vendors", "origins", "cultivars", "vessels", "tags"] as const) {
			for (const value of facets[key]) {
				const meta = labels[key].get(value) as { label: string; color?: string } | undefined
				out.push({
					id: `${key}:${value}`,
					kind: FACET_KIND[key],
					label: meta?.label ?? value,
					color: meta?.color,
					onRemove: () => setFacets((f) => ({ ...f, [key]: f[key].filter((v) => v !== value) })),
				})
			}
		}
		// years: collapse consecutive vintages into one range token ("2005–2015")
		const years = [...new Set(facets.years.map(Number))]
			.filter(Number.isFinite)
			.sort((a, b) => a - b)
		const runs: number[][] = []
		for (const y of years) {
			const last = runs[runs.length - 1]
			const prev = last?.[last.length - 1]
			const iy = vintages.indexOf(y)
			const ip = prev === undefined ? -1 : vintages.indexOf(prev)
			// adjacent on the calendar, or adjacent vintages with no sessions in between
			const contiguous =
				prev !== undefined && (y === prev + 1 || (iy > -1 && ip > -1 && iy === ip + 1))
			if (last && contiguous) last.push(y)
			else runs.push([y])
		}
		for (const [i, run] of runs.entries()) {
			const label = run.length === 1 ? String(run[0]) : `${run[0]}–${run[run.length - 1]}`
			const remove = new Set(run.map(String))
			out.push({
				// Dragging changes this range's endpoints, not the identity of the filter.
				id: `years:${i}`,
				kind: FACET_KIND.years,
				label,
				onRemove: () =>
					setFacets((f) => ({
						...f,
						years: f.years.filter((y) => !remove.has(String(Math.trunc(Number(y))))),
					})),
			})
		}
		return out
	}, [q, facets, labels, vintages, setFacets, setQ])

	const clearAll = useCallback(() => replaceFilters({ q: "", facets: EMPTY_FACETS }), [])

	const onToggleFilter = useCallback(
		(kind: PageKind, slug: string) => {
			const id = kind === "origin" ? index.nodes.origin.get(slug)?.id : undefined
			replaceFilters((current) => toggleEntityFilter(current, kind, slug, id))
		},
		[index]
	)

	const filtered = hasAnyFilter({ q, facets })

	// what each sheet holds under the filters
	const pools = useMemo<Record<ExplorerView, readonly ExplorerSession[]>>(
		() => ({
			sessions: filteredSessions,
			origins: originsPool,
			vendors: vendorsPool,
			styles: stylesPool,
			cultivars: cultivarsPool,
			teaware: vesselsPool,
			lexicon: filteredSessions,
			liquor: filteredSessions,
		}),
		[filteredSessions, originsPool, vendorsPool, stylesPool, cultivarsPool, vesselsPool]
	)
	const counts = useMemo<Record<ExplorerView, number>>(() => {
		const passing = new Set(filteredSessions.map((s) => s._slug))
		return {
			sessions: filteredSessions.length,
			origins: countBy(originsPool, "origin").size,
			vendors: countBy(vendorsPool, "vendor").size,
			styles: countBy(stylesPool, "style").size,
			cultivars: countBy(cultivarsPool, "cultivar").size,
			teaware: countBy(vesselsPool, "vessel").size,
			lexicon: lexiconOf(index.sessions).paged.filter(
				(e) => !filtered || e.listed.some((slug) => passing.has(slug))
			).length,
			liquor: measuredCups(filteredSessions).length,
		}
	}, [filtered, filteredSessions, originsPool, vendorsPool, stylesPool, cultivarsPool, vesselsPool, index])
	// the pictures may trail the ruler by a frame; the numbers and the open list don't
	const pictured = useDeferredValue(pools)

	const [animate, setAnimate] = useState(false)
	const store = useStore()
	const changeView = useCallback(
		(next: ExplorerView) => {
			setAnimate(true)
			setView(next)
			// the hovered row is about to be covered without a pointerleave
			setHover(null)
		},
		[setView, setHover]
	)

	// the open sheet is the section you're in, so a page's siblings are at hand. A session leaves
	// the reader's pick alone, and so does arriving on the home page.
	const section = sectionOf(pathname ?? "/")
	const reading = (pathname ?? "").startsWith("/sessions/")
	const lastPlace = useRef<string | null>(null)
	useEffect(() => {
		const place = reading ? "reading" : section
		const last = lastPlace.current
		lastPlace.current = place
		if (last === place || reading || !section) return
		if (last === null && section === "sessions") return
		if (store.get(explorerViewAtom) === section) return
		if (last === null) setView(section)
		else changeView(section)
	}, [section, reading, store, setView, changeView])

	/*
	 * The sheets answer a tap at once (they read `view`); the lists follow `shown`, a deferred copy
	 * React may render after the sheets have started to move and abandon if another is tapped
	 * first. Every list stays mounted in an <Activity>: hidden ones keep their rows and state,
	 * pre-render at idle priority and pause their effects.
	 */
	const shown = useDeferredValue(view)

	// a lexicon word's "find all references": pin it and show the sessions that list it
	const findReferences = useCallback(
		(term: string) => {
			setDescriptor({ term, pinned: true })
			changeView("sessions")
		},
		[setDescriptor, changeView]
	)

	const onYearsChange = useCallback(
		(years: string[]) => setFacets((f) => ({ ...f, years })),
		[setFacets]
	)
	const togglePin = useCallback(
		() => setDescriptor((d) => (d ? { ...d, pinned: !d.pinned } : d)),
		[setDescriptor]
	)
	const clearDescriptor = useCallback(() => setDescriptor(null), [setDescriptor])

	const viewProps = {
		index,
		filters,
		narrowed: filtered,
		pathname: stripSlash(pathname ?? ""),
		onToggleFilter,
	}
	const renderView = (v: ExplorerView) => {
		switch (v) {
			case "sessions":
				return (
					<FileTree
						referenceSlugs={references?.visible ?? null}
						order={sort}
						data={sessionTreeData}
						rootless
					/>
				)
			case "origins":
				return <OriginsView {...viewProps} pool={originsPool} />
			case "vendors":
				return <VendorsView {...viewProps} pool={vendorsPool} vendors={vendors} />
			case "styles":
				return <StylesView {...viewProps} pool={stylesPool} categories={categories} />
			case "cultivars":
				return <FlatEntityView {...viewProps} kind="cultivar" pool={cultivarsPool} />
			case "teaware":
				return <FlatEntityView {...viewProps} kind="vessel" pool={vesselsPool} />
			case "liquor":
				return <LiquorView pool={filteredSessions} pathname={viewProps.pathname} />
			case "lexicon":
				return (
					<LexiconView {...viewProps} pool={filteredSessions} onFindReferences={findReferences} />
				)
		}
	}

	return (
		<MotionConfig reducedMotion="user">
			{/* below xl: the scrim behind the drawer (a click on the page puts it away) */}
			<div
				aria-hidden
				onClick={closeDrawer}
				className={cn(
					"fixed inset-0 z-[44] bg-black/55 transition-opacity duration-300 xl:hidden motion-reduce:transition-none",
					drawerOpen ? "opacity-100" : "opacity-0 pointer-events-none"
				)}
			/>
			<div
				ref={drawerRef}
				id={EXPLORER_DRAWER_ID}
				// docked from xl; below it app.css zeroes --explorer-w and the Explorer slides in
				// over the page from the masthead's toggle (CSS places it, so nothing jumps on hydration)
				className={cn(
					"fixed top-0 left-0 bottom-[var(--statusbar-h)] flex flex-col pointer-events-none font-fira-code outline-none",
					"xl:z-20 xl:w-[var(--explorer-w)] xl:p-6 xl:space-y-5 2xl:p-8 2xl:space-y-7",
					"max-xl:z-[45] max-xl:w-[min(22rem,calc(100vw-2.5rem))] max-xl:p-3 max-xl:duration-300 max-xl:ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
					// visible at once on the way in (so it can take focus), hidden only once it is out
					drawerOpen
						? "max-xl:transition-[translate]"
						: "max-xl:transition-[translate,visibility] max-xl:-translate-x-full max-xl:invisible"
				)}
				tabIndex={-1}
				// a dialog only while it is out; closed, `invisible` already keeps it out of focus,
				// clicks and the accessibility tree, and the docked rail stays live before hydration
				role={drawerOpen ? "dialog" : undefined}
				aria-modal={drawerOpen || undefined}
				aria-label={drawerOpen ? "Explorer" : undefined}
				data-recording-key={recordingKey}
			>
				{/* the drawer sits under the compact masthead, which already carries the mark */}
				<SiteHeader className="max-xl:hidden" />
				<Panel className="flex-1 contain-size explorer-panel" bare>
					<h2 className="sr-only">Explorer</h2>
					<div className="relative shrink-0 px-4 pt-4 max-h-[45%] overflow-y-auto max-xl:pr-14">
						<button
							type="button"
							onClick={closeDrawer}
							aria-label="Close Explorer"
							className="absolute top-2 right-2 grid size-9 rounded-[9px] outline-none place-items-center text-white/60 hover:text-white hover:bg-white/[0.06] focus-visible:ring-1 focus-visible:ring-white/50 xl:hidden"
						>
							<X size={16} strokeWidth={1.75} aria-hidden />
						</button>
						<YearRuler
							sessions={sessions}
							filteredSessions={sessionsExceptYears}
							activeYears={facets.years}
							onYearsChange={onYearsChange}
							previewYears={shown === "sessions" ? null : previewYears}
						/>
						<FilterTokens tokens={tokens} onClearAll={clearAll} />
					</div>
					<SheetStack
						view={view}
						shown={shown}
						onChange={changeView}
						section={section}
						pathname={viewProps.pathname}
						animate={animate}
						counts={counts}
						onNavigate={closeDrawer}
						specimen={(v) => <Specimen view={v} pool={pictured[v]} index={index} />}
						actions={(v) =>
							v === "sessions" ? (
								<SessionSortToggle value={sort} onChange={setSort} recordingKey="explorer-session-sort" />
							) : null
						}
					>
						{(v) => (
							<>
								{v === shown && <AuthoringNav view={v} />}
								{/* only a pinned descriptor earns the bar (it shifts the tree); a hover preview
								    just dims rows and drops in dots, which costs no layout */}
								{v === "sessions" && (
									<DescriptorReferences
										descriptor={descriptor?.pinned ? descriptor : null}
										total={references?.total ?? 0}
										hidden={references ? references.total - references.visible.length : 0}
										onTogglePin={togglePin}
										onClear={clearDescriptor}
									/>
								)}
								{renderView(v)}
							</>
						)}
					</SheetStack>
				</Panel>
			</div>
		</MotionConfig>
	)
}

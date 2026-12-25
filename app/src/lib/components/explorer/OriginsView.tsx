"use client"

import VirtualList from "./VirtualList"

import { memo, useCallback, useMemo } from "react"
import { useAtom, useAtomValue } from "jotai"
import { isEntityFiltered } from "@/lib/filters"
import { entityHref } from "@/lib/entities"
import { sessionColor, type EntityNode } from "@/lib/relations"
import Hatch from "@/lib/components/entity/Hatch"
import EntityRow from "./EntityRow"
import { OriginMark } from "./marks"
import { explorerHoverAtom, originTreeOpenAtom } from "./state"
import { countBy, stripSlash, type EntityViewProps } from "./views"

/** Unless opened or closed by hand, the tree starts open down to the counties (… › Mengla › Yiwu). */
const DEFAULT_OPEN_DEPTH = 4

type Row = { node: EntityNode; depth: number; ancestors: string[]; hasChildren: boolean }

/**
 * Origins as a collapsible tree, country → village, each node counting its own sessions and
 * every descendant's (Yiwu 11). The marker is the map's: precision in the center, one liquor
 * ring per session that names the place itself.
 */
function OriginsView({
	index,
	pool,
	filters,
	narrowed,
	pathname,
	onToggleFilter,
}: EntityViewProps) {
	const [openMap, setOpenMap] = useAtom(originTreeOpenAtom)
	const hover = useAtomValue(explorerHoverAtom)
	const hovered = hover?.kind === "origin" ? hover.slug : null

	const nodes = index.nodes.origin
	const children = index.children.origin
	const counts = useMemo(() => countBy(pool, "origin"), [pool])
	const direct = useMemo(() => countBy(pool, "origin", { rollup: false }), [pool])

	// the origin page being viewed keeps its branch open
	const currentSlug = useMemo(() => {
		const m = /^\/origins\/([^/]+)$/.exec(pathname)
		return m ? decodeURIComponent(m[1]) : null
	}, [pathname])
	const currentAncestors = useMemo(() => {
		const out = new Set<string>()
		let node = currentSlug ? nodes.get(currentSlug) : undefined
		while (node?.parent && !out.has(node.parent)) {
			out.add(node.parent)
			node = nodes.get(node.parent)
		}
		return out
	}, [currentSlug, nodes])

	const isOpen = useCallback(
		(slug: string, depth: number) =>
			openMap.get(slug) ?? (narrowed || depth < DEFAULT_OPEN_DEPTH || currentAncestors.has(slug)),
		[openMap, narrowed, currentAncestors]
	)

	const byCount = useCallback(
		(a: string, b: string) =>
			(counts.get(b)?.length ?? 0) - (counts.get(a)?.length ?? 0) ||
			(nodes.get(a)?.title ?? a).localeCompare(nodes.get(b)?.title ?? b),
		[counts, nodes]
	)

	const rows = useMemo(() => {
		const rows: Row[] = []
		const roots = [...nodes.values()].filter((n) => !n.parent).map((n) => n.slug)
		// a filtered origin stays listed (with its branch) even when nothing else passes, so it
		// can be turned off where it was turned on
		const kept = new Set<string>()
		for (const node of nodes.values()) {
			if (!isEntityFiltered(filters, "origin", node.slug, node.id)) continue
			for (
				let n: typeof node | undefined = node;
				n && !kept.has(n.slug);
				n = n.parent ? nodes.get(n.parent) : undefined
			)
				kept.add(n.slug)
		}
		const visible = (slug: string) => (counts.get(slug)?.length ?? 0) > 0 || kept.has(slug)
		const walk = (slug: string, depth: number, ancestors: string[]) => {
			const node = nodes.get(slug)
			if (!node || !visible(slug)) return
			const kids = (children.get(slug) ?? []).filter(visible).sort(byCount)
			rows.push({ node, depth, ancestors, hasChildren: kids.length > 0 })
			if (kids.length && isOpen(slug, depth)) {
				for (const kid of kids) walk(kid, depth + 1, [...ancestors, slug])
			}
		}
		for (const root of roots.filter(visible).sort(byCount)) walk(root, 0, [])
		return rows
	}, [nodes, children, counts, byCount, isOpen, filters])

	const onOpenChange = useCallback(
		(slug: string, open: boolean) =>
			setOpenMap((m) => {
				const next = new Map(m)
				next.set(slug, open)
				return next
			}),
		[setOpenMap]
	)

	const unplaced = useMemo(() => pool.filter((s) => !s.origin?.length).length, [pool])

	return (
		<div data-explorer-view="origins">
			<VirtualList
				items={rows}
				getKey={(row) => row.node.slug}
				rowHeight={28}
				label="Origins"
				renderRow={({ node, depth, ancestors, hasChildren }, i) => {
					const k = hovered ? ancestors.indexOf(hovered) : -1
					const own = direct.get(node.slug) ?? []
					return (
						<>
							<EntityRow
								kind="origin"
								slug={node.slug}
								title={node.title}
								sub={node.hanzi || undefined}
								count={counts.get(node.slug)?.length ?? 0}
								total={node.all.length}
								mark={
									<OriginMark kind={node.originKind} colors={own.map(sessionColor)} index={i} />
								}
								depth={depth}
								litGuides={k >= 0 ? [k] : null}
								expandable={hasChildren}
								open={hasChildren && isOpen(node.slug, depth)}
								onOpenChange={onOpenChange}
								parentSlug={node.parent}
								filtered={isEntityFiltered(filters, "origin", node.slug, node.id)}
								onToggleFilter={onToggleFilter}
								current={pathname === stripSlash(entityHref("origin", node.slug) ?? "")}
								recordingKey={`explorer-origin-${node.slug}`}
							/>
						</>
					)
				}}
			/>
			{rows.length === 0 && <p className="px-2 py-1.5 text-xs text-white/50">nothing matches</p>}
			{unplaced > 0 && <Unplaced count={unplaced} />}
		</div>
	)
}

/** Sessions with no recorded origin: blends, undisclosed gardens. Terra incognita, honestly marked. */
function Unplaced({ count }: { count: number }) {
	return (
		<div
			className="relative flex items-center gap-2 px-2 py-1.5 mt-2 overflow-hidden rounded-md text-[11px] text-white/60"
			title="Sessions with no recorded origin: blends and undisclosed gardens"
		>
			<Hatch className="absolute inset-0 w-full h-full opacity-70" />
			<span className="relative grid size-4 place-items-center text-white/40" aria-hidden>
				∅
			</span>
			<span className="relative flex-1">unplaced · blends &amp; undisclosed</span>
			<span className="relative pr-2 tabular-nums">{count}</span>
		</div>
	)
}

export default memo(OriginsView)

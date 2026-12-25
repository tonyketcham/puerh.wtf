"use client"

import { memo, useMemo, type ReactNode } from "react"
import VesselGlyph from "@/lib/components/entity/vessel/VesselGlyph"
import { ENTITY_FACET, isEntityFiltered } from "@/lib/filters"
import { entityHref } from "@/lib/entities"
import { sessionColor, type EntityNode } from "@/lib/relations"
import type { ExplorerSession } from "@/lib/types/session"
import EntityRow from "./EntityRow"
import { CupStrip } from "./marks"
import VirtualList from "./VirtualList"
import { countBy, stripSlash, type EntityViewProps } from "./views"

const CREAM = "#fff2ca"

const MARK: Record<"cultivar" | "vessel", (node: EntityNode, sessions: readonly ExplorerSession[]) => ReactNode> = {
	cultivar: () => (
		<svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0" fill={CREAM} fillOpacity={0.55}>
			<path d="M8 1C12.6 6 12 10.8 8.4 13V15.5H7.6V13C4 10.8 3.4 6 8 1Z" />
		</svg>
	),
	vessel: (node, sessions) => (
		<VesselGlyph
			kind={sessions[0]?.vessel?.find((v) => v?._slug === node.slug)?.kind}
			title={node.title}
			color={CREAM}
			weight={3}
			draw={false}
			className="w-5 h-[13px] shrink-0 -mx-0.5 opacity-70"
		/>
	),
}

/** Cultivars and teaware: a flat list of what has been in the cup or on the table, most used first. */
function FlatEntityView({
	kind,
	index,
	pool,
	filters,
	pathname,
	onToggleFilter,
}: EntityViewProps & { kind: "cultivar" | "vessel" }) {
	const rows = useMemo(() => {
		const counts = countBy(pool, kind)
		return (
			[...index.nodes[kind].values()]
				.map((node) => ({ node, sessions: counts.get(node.slug) ?? [] }))
				// a filtered one stays listed even when nothing passes, so it can be turned off here
				.filter((r) => r.sessions.length || filters.facets[ENTITY_FACET[kind]].includes(r.node.slug))
				.sort((a, b) => b.sessions.length - a.sessions.length || a.node.title.localeCompare(b.node.title))
		)
	}, [index, pool, kind, filters])

	return (
		<div data-explorer-view={kind}>
			<VirtualList
				items={rows}
				getKey={(row) => row.node.slug}
				rowHeight={28}
				label={kind === "vessel" ? "Teaware" : "Cultivars"}
				renderRow={({ node, sessions }, i) => (
					<EntityRow
						kind={kind}
						slug={node.slug}
						title={node.title}
						sub={node.hanzi || undefined}
						count={sessions.length}
						total={node.all.length}
						flat
						mark={MARK[kind](node, index.nodes[kind].get(node.slug)!.all.map((s) => index.bySlug.get(s)!))}
						trailing={<CupStrip colors={sessions.map(sessionColor)} index={i} />}
						filtered={isEntityFiltered(filters, kind, node.slug)}
						onToggleFilter={onToggleFilter}
						current={pathname === stripSlash(entityHref(kind, node.slug) ?? "")}
						muted={sessions.length === 0}
						recordingKey={`explorer-${kind}-${node.slug}`}
					/>
				)}
			/>
			{rows.length === 0 && <p className="px-2 py-1.5 text-xs text-white/50">nothing matches</p>}
		</div>
	)
}

export default memo(FlatEntityView)

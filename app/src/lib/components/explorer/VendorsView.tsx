"use client"

import VirtualList from "./VirtualList"

import { memo, useMemo } from "react"
import { isEntityFiltered } from "@/lib/filters"
import { entityHref } from "@/lib/entities"
import type { Vendor } from "@/lib/types/vendor"
import VendorMark from "@/lib/components/entity/VendorMark"
import EntityRow from "./EntityRow"
import { MixBar, type MixSegment } from "./marks"
import { countBy, stripSlash, type EntityViewProps } from "./views"

/**
 * Vendors by how many sessions they supplied, each with the category mix of its teas.
 * Vendors with no tasted tea stay at the bottom, dimmed, while nothing is filtered.
 */
function VendorsView({
	vendors,
	pool,
	filters,
	narrowed,
	pathname,
	onToggleFilter,
	index,
}: EntityViewProps & { vendors: Vendor[] }) {
	const counts = useMemo(() => countBy(pool, "vendor"), [pool])

	const rows = useMemo(() => {
		const list = vendors.map((v) => {
			const sessions = counts.get(v._slug) ?? []
			const mix = new Map<string, MixSegment>()
			for (const s of sessions) {
				const cat = s.style?.[0]?.category
				const key = cat?._slug ?? "?"
				const seg = mix.get(key)
				if (seg) seg.count++
				else
					mix.set(key, {
						key,
						color: cat?.color ?? "rgb(255 255 255 / 0.25)",
						count: 1,
						label: cat?.title ?? "unstyled",
					})
			}
			return {
				vendor: v,
				count: sessions.length,
				total: index.nodes.vendor.get(v._slug)?.all.length ?? 0,
				mix: [...mix.values()].sort((a, b) => b.count - a.count),
			}
		})
		return (
			list
				// a filtered vendor stays listed even when nothing passes, so it can be turned off here
				.filter(
					(r) => !narrowed || r.count > 0 || isEntityFiltered(filters, "vendor", r.vendor._slug)
				)
				.sort((a, b) => b.count - a.count || a.vendor.title.localeCompare(b.vendor.title))
		)
	}, [vendors, counts, narrowed, index, filters])

	const firstUntasted = rows[0]?.total ? rows.find((r) => r.total === 0) : undefined

	return (
		<div data-explorer-view="vendors">
			<VirtualList
				items={rows}
				getKey={(row) => row.vendor._slug}
				// the first vendor never poured from carries a heading over the rest
				rowHeight={(row) => (row === firstUntasted ? 54 : 28)}
				label="Vendors"
				renderRow={({ vendor, count, total, mix }, i) => (
					<div>
						{vendor === firstUntasted?.vendor && (
							<p className="flex items-end h-[26px] px-2 pb-1 text-[11px] leading-4 text-white/50">not tasted yet</p>
						)}
						<EntityRow
							kind="vendor"
							slug={vendor._slug}
							title={vendor.title}
							count={count}
							total={total}
							flat
							mark={
								<VendorMark
									src={vendor.image}
									title={vendor.title}
									sizes="18px"
									className="size-[18px] -my-px text-[10px]"
								/>
							}
							trailing={<MixBar segments={mix} index={i} />}
							filtered={isEntityFiltered(filters, "vendor", vendor._slug)}
							onToggleFilter={onToggleFilter}
							current={pathname === stripSlash(entityHref("vendor", vendor._slug) ?? "")}
							muted={count === 0}
							recordingKey={`explorer-vendor-${vendor._slug}`}
						/>
					</div>
				)}
			/>
			{rows.length === 0 && <p className="px-2 py-1.5 text-xs text-white/50">nothing matches</p>}
		</div>
	)
}

export default memo(VendorsView)

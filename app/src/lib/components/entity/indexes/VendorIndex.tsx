"use client"

import { useMemo } from "react"
import { useAtomValue } from "jotai"
import { related } from "@/lib/relations"
import { relationIndexAtom } from "@/lib/store/sessionAtom"
import { cn } from "@/lib/utils/cn"
import { sentence } from "@/lib/utils/sentence"
import type { EntityListItem } from "@/lib/content/entities"
import type { DotMapPoint } from "../page/DotMap"
import VendorMark from "../VendorMark"
import { buildEntityModel } from "../page/model"
import { EntityLink, IndexHeader } from "./IndexParts"

/**
 * /vendors (plan §3.3): a row per vendor, most-tasted first. Every session is one tick in its
 * category's color, on a scale shared down the page, so who gets drunk most reads as length and
 * what they sell reads as color.
 */
export default function VendorIndex({
	vendors,
	points,
}: {
	vendors: EntityListItem[]
	/** sourced origins per vendor slug */
	points: Record<string, DotMapPoint[]>
}) {
	const index = useAtomValue(relationIndexAtom)

	const rows = useMemo(
		() =>
			vendors
				.map((v) => {
					const { stats } = buildEntityModel(index, "vendor", v.slug)
					const mix = stats.count ? related(index, "vendor", v.slug, "category") : []
					return { v, stats, mix }
				})
				.sort((a, b) => b.stats.count - a.stats.count || a.v.title.localeCompare(b.v.title)),
		[vendors, index]
	)
	const tasted = rows.filter((r) => r.stats.count > 0).length
	const most = Math.max(1, ...rows.map((r) => r.stats.count))

	return (
		<div className="space-y-10">
			<IndexHeader
				kind="vendor"
				title="Vendors"
				summary={`Who the tea came from, most-poured first. ${tasted} of ${vendors.length} have made it to the table.`}
			/>
			<ul className="border-t border-white/[0.08]" data-recording-key="vendor-index">
				{rows.map(({ v, stats, mix }) => {
					const grown = (points[v.slug] ?? []).slice(0, 3).map((p) => p.title)
					return (
						<li key={v.slug} className="border-b border-white/[0.08]" data-vendor={v.slug}>
							<EntityLink
								kind="vendor"
								slug={v.slug}
								className="group grid grid-cols-[3rem_minmax(0,1fr)_auto] @3xl/editor:grid-cols-[3rem_minmax(0,17rem)_minmax(0,1fr)_7rem] items-center gap-x-5 gap-y-3 py-4 outline-none rounded-sm focus-visible:ring-1 focus-visible:ring-white/50"
							>
								<VendorMark src={v.image} title={v.title} sizes="48px" className="size-12 text-2xl" />
								<span className="min-w-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-1.5 group-focus-visible:translate-x-1.5">
									<span
										className={cn(
											"block text-[19px] leading-tight truncate transition-colors group-hover:text-white",
											stats.count ? "text-white/90" : "text-white/60"
										)}
										data-morph-title
									>
										{v.title}
									</span>
									{v.place && (
										<span className="block mt-0.5 text-[13px] leading-snug text-white/60 text-pretty">{v.place}</span>
									)}
								</span>

								{/* sessions as cups on one shared scale, so the lengths compare down the page */}
								<span className="min-w-0 @max-3xl/editor:order-last @max-3xl/editor:col-span-full @max-3xl/editor:pl-[4.25rem]">
									{stats.count > 0 ? (
										<>
											<span
												aria-hidden
												className="flex gap-[2px] h-2.5"
												style={{ width: `${(stats.count / most) * 100}%` }}
											>
												{mix.flatMap((m) =>
													Array.from({ length: m.count }, (_, k) => (
														<span
															key={`${m.node.slug}${k}`}
															className="flex-1 min-w-[2px] rounded-[1.5px] opacity-80 transition-opacity duration-200 group-hover:opacity-100"
															style={{ backgroundColor: m.node.color || "#d9a441" }}
														/>
													))
												)}
											</span>
											<span className="block mt-2 text-[13px] leading-snug text-white/65 truncate">
												{sentence(mix.slice(0, 3).map((m) => m.node.title))}
												{grown.length > 0 && (
													<span className="text-white/50"> from {sentence(grown)}</span>
												)}
											</span>
										</>
									) : (
										<span className="text-[13px] text-white/60">Not tasted yet</span>
									)}
								</span>

								<span className="text-right">
									{stats.count > 0 && (
										<>
											<span className="block text-[19px] leading-tight tabular-nums text-white">
												{stats.count}
											</span>
											{stats.avgRating != null && (
												<span className="block mt-0.5 text-[13px] text-white/60">
													{stats.count === 1 ? "rated" : "averages"}{" "}
													<span className="tabular-nums">{Math.round(stats.avgRating)}</span>
												</span>
											)}
										</>
									)}
								</span>
							</EntityLink>
						</li>
					)
				})}
			</ul>
		</div>
	)
}

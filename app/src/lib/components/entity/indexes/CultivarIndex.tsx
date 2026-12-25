"use client"

import { Suspense, useMemo } from "react"
import { useAtomValue } from "jotai"
import { motion, useReducedMotion } from "motion/react"
import EntityRef from "@/lib/components/entity/EntityRef"
import { related } from "@/lib/relations"
import { relationIndexAtom } from "@/lib/store/sessionAtom"
import { cn } from "@/lib/utils/cn"
import type { EntityListItem } from "@/lib/content/entities"
import LeafGlyph, { leafSize } from "../page/LeafGlyph"
import { buildEntityModel } from "../page/model"
import { EntityLink, IndexHeader } from "./IndexParts"

const EASE = [0.22, 1, 0.36, 1] as const

/**
 * /cultivars (plan §3.3): one row per cultivar with its hanzi, a leaf-size glyph (only when
 * the name says: da ye, zhong xiao ye, xiao ye), session count and the styles made from it.
 * The count bar is drawn against the most-tasted cultivar (Da Ye Zhong, by a mile).
 */
export default function CultivarIndex({ cultivars }: { cultivars: EntityListItem[] }) {
	const index = useAtomValue(relationIndexAtom)
	const reduce = useReducedMotion() ?? false

	const rows = useMemo(
		() =>
			cultivars
				.map((c) => {
					const model = buildEntityModel(index, "cultivar", c.slug)
					return {
						c,
						count: model.stats.count,
						accent: model.accentText,
						styles: model.stats.count
							? related(index, "cultivar", c.slug, "style").slice(0, 3)
							: [],
					}
				})
				.sort((a, b) => b.count - a.count || a.c.title.localeCompare(b.c.title)),
		[cultivars, index]
	)
	const tasted = rows.filter((r) => r.count).length

	return (
		<div className="space-y-10">
			<IndexHeader
				kind="cultivar"
				title="Cultivars"
				summary={`The plant itself, before anyone picks or presses it. ${tasted} of these ${cultivars.length} have been in the cup.`}
			/>
			<ol
				className="divide-y divide-white/[0.05] border-y border-white/[0.05]"
				data-recording-key="cultivar-index"
			>
				{rows.map(({ c, count, accent, styles }, i) => (
					<motion.li
						key={c.slug}
						className="relative group"
						initial={reduce ? { opacity: 0 } : { opacity: 0, x: -6 }}
						animate={{ opacity: 1, x: 0 }}
						transition={
							reduce
								? { duration: 0.2 }
								: { duration: 0.4, ease: EASE, delay: Math.min(i, 14) * 0.03 }
						}
					>
						<div
							className={cn(
								"grid grid-cols-[minmax(0,1fr)_auto] @2xl/editor:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_4rem] items-center gap-x-6 gap-y-1.5 py-3.5",
								"transition-colors group-hover:bg-white/[0.025]"
							)}
						>
							<span className="min-w-0">
								<EntityLink
									kind="cultivar"
									slug={c.slug}
									className={cn(
										"flex items-center gap-2.5 text-[19px] leading-tight outline-none hover:text-white focus-visible:underline after:absolute after:inset-0",
										count ? "text-white/90" : "text-white/60"
									)}
								>
									<span data-morph-title className="truncate">
										{c.title}
									</span>
									{c.hanzi && (
										<span lang="zh" className="text-base text-white/55 shrink-0">
											{c.hanzi}
										</span>
									)}
									{leafSize(c.title) && (
										<LeafGlyph size={leafSize(c.title)} color={accent} className="w-9 shrink-0" />
									)}
								</EntityLink>
								{c.summary && (
									<span className="block mt-0.5 text-[13px] text-white/60 line-clamp-1">{c.summary}</span>
								)}
							</span>
							<span className="relative z-10 flex flex-wrap gap-x-4 gap-y-1 min-w-0 text-[13px] @max-2xl/editor:order-last @max-2xl/editor:col-span-full">
								<Suspense fallback={null}>
									{styles.map((s) => (
										<EntityRef
											key={s.node.slug}
											kind="style"
											slug={s.node.slug}
											label={s.node.title}
											color={s.node.color}
											variant="crumb"
										/>
									))}
								</Suspense>
							</span>
							<span className="flex flex-col items-end gap-1">
								<span className="text-sm tabular-nums text-white/70">{count || <span className="text-xs font-fira-code text-white/50">not yet</span>}</span>
							</span>
						</div>
					</motion.li>
				))}
			</ol>
		</div>
	)
}

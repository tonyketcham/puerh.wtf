"use client"

import { useMemo, type CSSProperties } from "react"
import { useAtomValue } from "jotai"
import FlavorGlyph from "@/lib/components/command/FlavorGlyph"
import { computeStats, sessionsOf } from "@/lib/relations"
import { relationIndexAtom } from "@/lib/store/sessionAtom"
import { cn } from "@/lib/utils/cn"
import type { EntityListItem } from "@/lib/content/entities"
import { EntityLink, IndexHeader } from "./IndexParts"

/**
 * /styles (plan §3.3): a ledger. Each category's name holds still at the left while its styles
 * pass, with their average flavor shape and session count. Styles nobody has tasted yet stay
 * listed: a nudge to go find one.
 */
export default function StyleIndex({
	categories,
	styles,
}: {
	categories: EntityListItem[]
	styles: EntityListItem[]
}) {
	const index = useAtomValue(relationIndexAtom)

	const bands = useMemo(() => {
		const count = (kind: "style" | "category", slug: string) => sessionsOf(index, kind, slug).length
		return categories
			.map((c) => ({
				c,
				count: count("category", c.slug),
				styles: styles
					.filter((s) => s.parent === c.slug)
					.map((s) => {
						const sessions = sessionsOf(index, "style", s.slug)
						return { s, count: sessions.length, centroid: computeStats(sessions).centroid }
					})
					.sort((a, b) => b.count - a.count || a.s.title.localeCompare(b.s.title)),
			}))
			.sort((a, b) => b.count - a.count || a.c.title.localeCompare(b.c.title))
	}, [categories, styles, index])

	const tasted = bands.reduce((n, b) => n + b.styles.filter((s) => s.count).length, 0)

	return (
		<div className="space-y-10">
			<IndexHeader
				kind="style"
				title="Styles"
				summary={`What happened to the leaf after picking. ${tasted} of ${styles.length} styles tasted; the rest are a shopping list.`}
			/>
			<div className="border-t border-white/[0.08]" data-recording-key="style-index">
				{bands.map(({ c, count, styles: rows }) => {
					const color = c.color || "#d9a441"
					return (
						<section
							key={c.slug}
							aria-labelledby={`cat-${c.slug}`}
							className="grid gap-x-10 gap-y-4 py-8 border-b border-white/[0.08] @3xl/editor:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]"
							style={{ "--band": color } as CSSProperties}
						>
							<header className="space-y-3 @3xl/editor:sticky @3xl/editor:top-[calc(var(--commandbar-h)+1rem)] @3xl/editor:self-start">
								<EntityLink
									kind="category"
									slug={c.slug}
									id={`cat-${c.slug}`}
									className="block w-fit max-w-full font-rock-3d text-[44px] leading-[0.95] text-white outline-none transition-colors duration-200 hover:text-[var(--band)] focus-visible:text-[var(--band)]"
								>
									<span data-morph-title>{c.title}</span>
								</EntityLink>
								<p className="flex items-center gap-2 text-sm text-white/65">
									<span aria-hidden className="size-2 rounded-full bg-[var(--band)]" />
									{count === 0
										? "Not tasted yet"
										: count === 1
										? "One session"
										: `${count} sessions`}
								</p>
								{c.summary && (
									<p className="max-w-[34ch] text-sm leading-relaxed text-white/60 text-pretty">
										{c.summary}
									</p>
								)}
							</header>

							<ul>
								{rows.map(({ s, count: n, centroid }) => (
									<li key={s.slug} className="border-b border-white/[0.05] last:border-b-0">
										<EntityLink
											kind="style"
											slug={s.slug}
											className="group grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-4 min-h-12 py-2.5 outline-none focus-visible:ring-1 focus-visible:ring-white/50 rounded-sm"
										>
											<span className="grid size-7 place-items-center">
												{centroid ? (
													<FlavorGlyph axes={centroid} color={color} active={false} size={28} />
												) : (
													<span
														aria-hidden
														className="block size-3 rounded-full border border-dashed border-white/35"
													/>
												)}
											</span>
											<span className="min-w-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-1.5 group-focus-visible:translate-x-1.5">
												<span
													className={cn(
														"block text-[17px] leading-snug truncate transition-colors group-hover:text-white",
														n ? "text-white/90" : "text-white/60"
													)}
													data-morph-title
												>
													{s.title}
												</span>
												{s.summary && (
													<span className="block text-[13px] leading-snug text-white/60 line-clamp-1">
														{s.summary}
													</span>
												)}
											</span>
											{n ? (
												<span className="text-sm tabular-nums text-white/75">{n}</span>
											) : (
												<span className="text-xs text-white/50">not yet</span>
											)}
										</EntityLink>
									</li>
								))}
								{rows.length === 0 && (
									<li className="py-3 text-sm text-white/60">No styles filed under this one yet.</li>
								)}
							</ul>
						</section>
					)
				})}
			</div>
		</div>
	)
}

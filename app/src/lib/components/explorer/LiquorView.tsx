"use client"

import Link from "next/link"
import { memo, useMemo } from "react"
import { buildLink } from "@/lib/utils/BuildLinkToGivenCollectionNode"
import { cn } from "@/lib/utils/cn"
import type { ExplorerSession } from "@/lib/types/session"
import { measuredCups } from "./specimens"
import { stripSlash } from "./views"
import VirtualList from "./VirtualList"

/**
 * Every measured cup from palest to darkest. The rows' colors meet edge to edge, so the list is
 * one pour down the sheet's side; each color is named once, where it starts.
 */
function LiquorView({ pool, pathname }: { pool: readonly ExplorerSession[]; pathname: string }) {
	const rows = useMemo(() => {
		const cups = measuredCups(pool)
		return cups.map((c, i) => ({ ...c, first: cups[i - 1]?.name !== c.name }))
	}, [pool])

	return (
		<div data-explorer-view="liquor">
			<VirtualList
				items={rows}
				getKey={(row) => row.session._slug}
				rowHeight={28}
				label="Sessions by liquor color"
				renderRow={({ session, hex, name, first }, i) => {
					const href = buildLink(session)
					const here = pathname === stripSlash(href)
					return (
						<Link
							href={href}
							aria-current={here ? "page" : undefined}
							aria-label={`${session.title}, ${name}`}
							className="group/row relative flex items-center h-7 pl-9 pr-2 gap-2 text-[13px] leading-4 rounded-r-md outline-none transition-colors hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white/25"
						>
							<span
								aria-hidden
								className={cn(
									"absolute left-2 inset-y-0 w-4 origin-left transition-[width] duration-200 ease-out group-hover/row:w-[22px] group-focus-visible/row:w-[22px]",
									here && "w-[22px]",
									i === 0 && "rounded-t-[3px]",
									i === rows.length - 1 && "rounded-b-[3px]"
								)}
								style={{ background: hex }}
							/>
							<span className={cn("flex-1 min-w-0 truncate transition-colors", here ? "text-white" : "text-white/65 group-hover/row:text-white")}>
								{session.title}
							</span>
							<span
								className={cn(
									"shrink-0 text-[11px] text-white/55",
									!first && "hidden group-hover/row:inline group-focus-visible/row:inline"
								)}
							>
								{name}
							</span>
						</Link>
					)
				}}
			/>
			{rows.length === 0 && <p className="px-2 py-1.5 text-xs text-white/50">nothing matches</p>}
		</div>
	)
}

export default memo(LiquorView)

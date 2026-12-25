import Link from "next/link"
import Github from "./icons/Github"
import Instagram from "./icons/Instagram"
import { cn } from "@/lib/utils/cn"
import ExplorerToggle from "./explorer/ExplorerToggle"

/**
 * `compact` is the masthead while the Explorer is a drawer (below xl): same mark, one size
 * down, with the drawer's toggle and the links at its side.
 */
export default function SiteHeader({
	compact = false,
	className,
}: {
	compact?: boolean
	className?: string
}) {
	return (
		<header className={cn("flex flex-row justify-between px-4 py-1 font-rock-3d", className)}>
			<Link href="/" aria-label="home" className="pointer-events-auto rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-white/80">
				<h1
					className={cn(
						"text-bai-cha-100 select-none drop-shadow-split",
						// the docked rail is 300px until 2xl: the full mark and its links don't fit side by side
						compact ? "text-[44px] leading-9" : "text-[52px] leading-11 2xl:text-[64px] 2xl:leading-13"
					)}
				>
					<span>puerh</span>
					<br />
					<span className={cn("block", compact ? "-ml-3" : "-ml-4")}>.wtf</span>
				</h1>
			</Link>

			<div
				className={cn(
					"flex opacity-80 text-white",
					compact ? "flex-row items-center gap-3" : "flex-col m-auto space-y-1.5 pt-4"
				)}
			>
				{compact && <ExplorerToggle className="mr-1" />}
				<a
					aria-label="source code"
					href="https://github.com/tonyketcham/puerh.wtf"
					className="w-6 rounded-sm outline-none pointer-events-auto focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-4 focus-visible:ring-offset-background"
				>
					<Github />
				</a>

				<a
					aria-label="puerh.wtf instagram"
					href="https://instagram.com/puerh.wtf/"
					className="w-6 rounded-sm outline-none pointer-events-auto focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-4 focus-visible:ring-offset-background"
				>
					<Instagram />
				</a>
			</div>
		</header>
	)
}

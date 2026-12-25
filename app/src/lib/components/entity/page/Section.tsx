import type { ReactNode } from "react"
import { cn } from "@/lib/utils/cn"

/**
 * A section of an entity page. The heading is type and space, nothing else, and the content is
 * simply there: no reveal on scroll, so a fast scroll, a print or an anchor never lands on a blank.
 */
export default function Section({
	id,
	label,
	count,
	aside,
	children,
	className,
	recordingKey,
}: {
	id: string
	label: string
	count?: ReactNode
	aside?: ReactNode
	children: ReactNode
	className?: string
	recordingKey?: string
}) {
	return (
		<section
			aria-labelledby={`${id}-h`}
			className={cn("space-y-5 scroll-mt-24", className)}
			data-recording-key={recordingKey}
		>
			<div className="flex items-baseline gap-3">
				<h2 id={`${id}-h`} className="text-[22px] leading-none text-white">
					{label}
				</h2>
				{count !== undefined && <span className="text-sm tabular-nums text-white/50">{count}</span>}
				{aside && <span className="ml-auto">{aside}</span>}
			</div>
			{children}
		</section>
	)
}

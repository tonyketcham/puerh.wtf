import type { ReactNode } from "react"
import EditorFrame from "@/lib/components/containers/EditorFrame"

/** The same editor column the other indexes sit in; an index takes its full width. */
export default function LiquorLayout({ children }: { children: ReactNode }) {
	return (
		<div className="flex-1 bg-background text-ink" data-liquor-shell>
			<EditorFrame>{children}</EditorFrame>
		</div>
	)
}

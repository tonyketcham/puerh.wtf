import SessionProperties from "@/lib/components/SessionProperties"
import StatusBar from "@/lib/components/session/StatusBar"
import SessionBreadcrumb from "@/lib/components/session/SessionBreadcrumb"
import EditorFrame from "@/lib/components/containers/EditorFrame"
import SessionNext from "@/lib/components/session/SessionNext"
import BrewHost from "@/lib/components/brew/BrewHost"
import type { PropsWithChildren } from "react"
// the copy of a session's title that flies in from the name that was clicked (viewTransition.ts)
import "@/lib/components/entity/page/transitions.css"

export default async function SessionLayout({ children }: PropsWithChildren) {
	return (
		// [data-statusbar-layout] turns on --statusbar-h (see app.css)
		<div className="flex-1 bg-background text-ink" data-statusbar-layout>
			<EditorFrame panel={<SessionProperties />} after={<SessionNext />}>
				{/* persists across sessions, so shared crumbs hold still while the tail changes */}
				<SessionBreadcrumb className="mb-4" recordingKey="session-breadcrumb" />
				<div className="space-y-8">{children}</div>
			</EditorFrame>

			<StatusBar />
			{/* the brew table: this session's brew as a live timer (B, or the status bar's chip) */}
			<BrewHost />
		</div>
	)
}

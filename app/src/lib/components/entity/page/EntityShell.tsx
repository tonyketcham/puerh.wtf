"use client"

import "./transitions.css"
import type { ReactNode } from "react"
import { useParams } from "next/navigation"
import EditorFrame from "@/lib/components/containers/EditorFrame"
import type { PageKind } from "@/lib/peek"
import EntityProperties from "./EntityProperties"
import { ONE_COLUMN, useMediaQuery } from "@/lib/utils/useMediaQuery"
import OriginsMapBar from "@/lib/components/map/OriginsMapBar"

/**
 * The editor frame for one kind's routes (/vendors, /vendors/[slug], …), mounted by each
 * route folder's layout so it persists while you move between entities of that kind: the
 * Properties radar morphs instead of remounting.
 *
 * Entity pages get the Properties panel and a capped editor; index pages take the full
 * width (see EditorFrame). The page renders before the panel (see SetEntityPage).
 */
export default function EntityShell({ kind, children }: { kind: PageKind; children: ReactNode }) {
	const params = useParams<{ slug?: string }>()
	// on one column the panel would trail every session and all of Related: EntityPage sets it instead
	const narrow = useMediaQuery(ONE_COLUMN)
	const slug = params?.slug ? decodeURIComponent(params.slug) : null

	// the map on /origins is the one page here with controls worth docking
	const mapBar = kind === "origin" && !slug

	return (
		<div
			className="flex-1 bg-background text-ink"
			// turns on --statusbar-h (see app.css)
			data-statusbar-layout={mapBar ? "" : undefined}
			data-entity-shell={kind}
		>
			<EditorFrame panel={slug && !narrow ? <EntityProperties kind={kind} slug={slug} /> : undefined}>
				{children}
			</EditorFrame>

			{mapBar && <OriginsMapBar />}
		</div>
	)
}

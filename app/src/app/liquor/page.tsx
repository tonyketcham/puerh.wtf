import type { Metadata } from "next"
import { getExplorerSessions } from "@/lib/api"
import LiquorWall from "@/lib/components/liquor/LiquorWall"
import { buildLiquorRings } from "@/lib/components/liquor/model"
import { pageMetadata } from "@/lib/siteMetadata"

export const metadata: Metadata = pageMetadata({
	title: "Liquor · puerh.wtf",
	description:
		"Every tea session in the log drawn as a ring, colored with the tea itself as measured from a photo of the cup, and thicker toward the flavors it had more of.",
	path: "/liquor/",
})

export default async function LiquorPage() {
	return <LiquorWall rings={buildLiquorRings(await getExplorerSessions())} />
}

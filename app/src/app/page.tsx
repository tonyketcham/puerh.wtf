import SessionLog from "@/lib/components/home/SessionLog"
import type { Metadata } from "next"
import { getExplorerSessions, getSession, getSessionRoutes } from "@/lib/api"
import { entityKeys } from "@/lib/relations"
import { pageMetadata, SITE_DESCRIPTION, SITE_TITLE } from "@/lib/siteMetadata"
import { getEntityList } from "@/lib/content/entities.server"
import type { DrawnVessel } from "@/lib/components/teaware-drawing/TeawareDrawing"
import Hero, { type HeroStats } from "@/lib/components/home/Hero"

/** The share card carries the newest session's first photo. */
export async function generateMetadata(): Promise<Metadata> {
	const routes = await getSessionRoutes()
	let photo = null
	for (const route of routes.slice(0, 5)) {
		photo = (await getSession(route._slug))?.images?.[0] ?? null
		if (photo) break
	}
	return pageMetadata({
		title: SITE_TITLE,
		description: SITE_DESCRIPTION,
		path: "/",
		image: photo ? { url: photo.image, alt: photo.alt } : null,
	})
}

export default async function HomePage() {
	const [all, vessels] = await Promise.all([getExplorerSessions(), getEntityList("vessel")])
	// One clock for the whole list, so every card's tape ages against the same "now".
	const now = new Date()
	// how often each vessel was brewed in, and when last
	const use = new Map<string, { n: number; last: string }>()
	for (const s of all)
		for (const v of s.vessel ?? []) {
			const u = use.get(v._slug) ?? { n: 0, last: "" }
			u.n++
			if (s.date > u.last) u.last = s.date
			use.set(v._slug, u)
		}
	const drawn: DrawnVessel[] = vessels.map((v) => ({
		slug: v.slug,
		title: v.title,
		hanzi: v.hanzi,
		kind: v.vessel?.kind ?? null,
		material: v.vessel?.material ?? null,
		volume_ml: v.vessel?.volume_ml ?? null,
		sessions: use.get(v.slug)?.n ?? 0,
		lastBrewed: use.get(v.slug)?.last.slice(0, 10).replace(/-/g, ".") || null,
	}))

	const dates = all.map((s) => s.date).filter(Boolean).sort()
	const years = all.map((s) => s.production_year).filter((y): y is number => typeof y === "number")
	const stats: HeroStats = {
		sessions: all.length,
		since: dates.length ? new Date(dates[0]).getFullYear() : null,
		oldest: years.length ? Math.min(...years) : null,
		// what the sessions actually came from, the same tally the Explorer keeps
		origins: new Set(all.flatMap((s) => entityKeys(s, "origin"))).size,
		vendors: new Set(all.flatMap((s) => entityKeys(s, "vendor"))).size,
	}

	return (
		<div className="relative pt-4 pb-10 xl:pt-0">
			<Hero vessels={drawn} stats={stats} />
			<SessionLog sessions={all} now={now} />
		</div>
	)
}

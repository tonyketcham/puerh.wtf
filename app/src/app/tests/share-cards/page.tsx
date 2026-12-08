import type { Metadata } from "next"
import TestPageWrapper from "@/lib/components/TestPageWrapper"
import { getExplorerSessions, getVendors } from "@/lib/api"
import { getEntityList } from "@/lib/content/entities.server"
import { SessionShareCard, SiteShareCard } from "./ShareCard"
import { sessionCardModel, siteCardModel } from "./model"

export const metadata: Metadata = { title: "share cards · fixture", robots: { index: false, follow: false } }

/**
 * Every share card (Open Graph image) the site has, drawn as real DOM so they use the site's own
 * fonts, colours and geometry: one 1200 × 630 `[data-share-card]` per session, plus the site's
 * default. `pnpm cards` (scripts/share-cards.mjs) opens this page in a dev server, photographs each
 * card into public/og/, and the images are committed; a production build never draws anything.
 *
 * A fixture, like the rest of /tests: TestPageWrapper keeps it out of production exports (the
 * page there is the "not available" stub, and no session is loaded for it), robots.txt disallows
 * /tests/, and the sitemap leaves it out.
 */
export default async function ShareCardsPage() {
	// the same switch TestPageWrapper reads; checked here too so a production build skips the queries
	const enabled = process.env.NODE_ENV === "development" || process.env.PUERH_TEST_FIXTURES === "1"
	if (!enabled) return <TestPageWrapper>{null}</TestPageWrapper>

	const [sessions, origins, vendors] = await Promise.all([
		getExplorerSessions(),
		getEntityList("origin"),
		getVendors(),
	])
	// a stable order whatever the query returns: by slug, in code-unit order (no locale tables)
	const models = sessions.map(sessionCardModel).sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
	const site = siteCardModel(sessions, { origins: origins.length, vendors: vendors.length })

	return (
		<TestPageWrapper>
			{/* over the app's chrome, so a card is photographed with nothing of the IDE frame in it */}
			<div data-share-cards className="fixed inset-0 z-[1000] flex flex-col items-start gap-10 overflow-auto bg-black">
				<SiteShareCard model={site} />
				{models.map((model) => (
					<SessionShareCard key={model.slug} model={model} />
				))}
			</div>
		</TestPageWrapper>
	)
}

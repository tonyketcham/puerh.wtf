/**
 * Page metadata shared by every route: canonical URL, Open Graph and Twitter cards.
 * Next replaces (does not merge) a parent's `openGraph`/`twitter` objects, so each page
 * builds its full set here instead of relying on the root layout's defaults.
 */
import type { Metadata } from "next"
import shareCards from "@/generated/share-cards.json"

export const SITE_URL = "https://puerh.wtf"
export const SITE_NAME = "puerh.wtf"
export const SITE_TITLE = "puerh.wtf - a tea log"
export const SITE_DESCRIPTION =
	"A tea log for documenting tea sessions to learn complexities like terroir in retrospect while focusing more on an individual tea."

/** An image for `pageMetadata`: a site-root path (metadataBase makes it absolute), with its size when known. */
export type PageImage = { url: string; alt?: string; width?: number; height?: number; type?: string }

type ShareCards = { width: number; height: number; cards: Record<string, { hash: string }> }
const SHARE_CARDS = shareCards as ShareCards

/**
 * The share card (Open Graph image) drawn for a session, or the site's own when `slug` is
 * omitted. The cards are files in public/og, drawn by `pnpm cards` and listed in
 * src/generated/share-cards.json; a session whose card hasn't been drawn yet gets the site's.
 */
export function shareCard(slug?: string | null, alt?: string): PageImage {
	const own = slug && SHARE_CARDS.cards[slug] ? slug : null
	return {
		url: `/og/${own ?? "default"}.jpg`,
		width: SHARE_CARDS.width,
		height: SHARE_CARDS.height,
		type: "image/jpeg",
		alt: (own && alt) || `${SITE_NAME}, a tea log: cups of tea from pale to dark, and what the log holds`,
	}
}

export type PageMetadataInput = {
	title: string
	description: string
	/** site-relative path with trailing slash, e.g. `/vendors/` */
	path: string
	/** omitted or null: the site's own share card */
	image?: PageImage | null
	type?: "website" | "article"
	/** ISO date, for articles */
	publishedTime?: string | null
}

export function pageMetadata({
	title,
	description,
	path,
	image,
	type = "website",
	publishedTime,
}: PageMetadataInput): Metadata {
	// Every page carries a card: its own, or the site's. Next would not inherit the layout's here.
	const card = image ?? shareCard()
	const images = [{ ...card, alt: card.alt || title }]
	return {
		title,
		description,
		alternates: { canonical: path },
		openGraph: {
			title,
			description,
			url: path,
			siteName: SITE_NAME,
			locale: "en_US",
			type,
			...(type === "article" && publishedTime ? { publishedTime } : {}),
			images,
		},
		twitter: {
			card: "summary_large_image",
			title,
			description,
			images,
		},
	}
}

/** Route of a session page, matching the static params of app/sessions/[year]/[month]/[slug]. */
export function sessionPath(session: { _slug: string; date?: string | null }): string {
	const date = session.date ? new Date(session.date) : null
	if (!date) return `/sessions/${session._slug}/`
	const month = String(date.getMonth() + 1).padStart(2, "0")
	return `/sessions/${date.getFullYear()}/${month}/${session._slug}/`
}

/**
 * The eight sections of the site, once: each is a sheet in the Explorer's stack and a page of
 * its own. The sheet is the list to pick from; the page is the picture, and `page` is the word
 * for what that picture is ("map", "rings"), which is how the link to it is spoken.
 */
import type { ExplorerView } from "./state"

export const SECTIONS: Record<
	ExplorerView,
	{ label: string; href: string; page: string; noun: [one: string, many: string] }
> = {
	sessions: { label: "Sessions", href: "/", page: "log", noun: ["session", "sessions"] },
	origins: { label: "Origins", href: "/origins/", page: "map", noun: ["place", "places"] },
	vendors: { label: "Vendors", href: "/vendors/", page: "page", noun: ["vendor", "vendors"] },
	styles: { label: "Styles", href: "/styles/", page: "page", noun: ["style", "styles"] },
	cultivars: { label: "Cultivars", href: "/cultivars/", page: "page", noun: ["cultivar", "cultivars"] },
	teaware: { label: "Teaware", href: "/teaware/", page: "photos", noun: ["vessel", "vessels"] },
	lexicon: { label: "Lexicon", href: "/lexicon/", page: "page", noun: ["word", "words"] },
	liquor: { label: "Liquor", href: "/liquor/", page: "rings", noun: ["measured cup", "measured cups"] },
}

/** The section a path belongs to: `/vendors/x` → vendors, `/` and every session → sessions. */
export function sectionOf(pathname: string): ExplorerView | null {
	const folder = pathname.split("/")[1] ?? ""
	if (folder === "") return "sessions"
	if (folder === "categories") return "styles"
	return folder in SECTIONS ? (folder as ExplorerView) : null
}

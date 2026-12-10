import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { expect, test, type Page } from "@playwright/test"

/**
 * Share cards (Open Graph images): the files `pnpm cards` draws into public/og, the manifest that
 * lists them, and the metadata that links to them. Whether a card is up to date with its session
 * is `pnpm cards --check`, which needs a browser to draw with and is not run here.
 */

const appRoot = path.resolve(import.meta.dirname, "..")
const OG_DIR = path.join(appRoot, "public", "og")
// read from disk: the test runner loads modules as ESM, where a bare JSON import is refused
const manifest = JSON.parse(readFileSync(path.join(appRoot, "src", "generated", "share-cards.json"), "utf8")) as {
	cards: Record<string, { hash: string }>
}
const cards = Object.keys(manifest.cards)

const meta = (page: Page, key: string) =>
	page.locator(`meta[property="${key}"], meta[name="${key}"]`).first().getAttribute("content")

test("every card in the manifest is a file, and every file is in the manifest", () => {
	expect(cards.length).toBeGreaterThan(1)
	expect(cards).toContain("default")
	for (const slug of cards) expect(existsSync(path.join(OG_DIR, `${slug}.jpg`)), slug).toBe(true)
	expect(readdirSync(OG_DIR).sort()).toEqual(cards.map((slug) => `${slug}.jpg`).sort())
})

test("a session page links to its own card, at the large preview size", async ({ page, request }) => {
	await page.goto("/sessions/2020/12/2019-dripd-obitters/")
	const image = await meta(page, "og:image")
	expect(image).toBe("https://puerh.wtf/og/2019-dripd-obitters.jpg")
	expect(await meta(page, "og:image:width")).toBe("1200")
	expect(await meta(page, "og:image:height")).toBe("630")
	expect(await meta(page, "og:image:alt")).toContain("Bitters")
	expect(await meta(page, "twitter:card")).toBe("summary_large_image")
	expect(await meta(page, "twitter:image")).toBe(image)

	// the file the metadata names is served from this site
	const served = await request.get(new URL(image!).pathname)
	expect(served.status()).toBe(200)
	expect(served.headers()["content-type"]).toContain("image/jpeg")
})

test("the home page and pages without a card of their own carry the site's", async ({ page }) => {
	await page.goto("/")
	expect(await meta(page, "og:image")).toBe("https://puerh.wtf/og/default.jpg")
	expect(await meta(page, "twitter:card")).toBe("summary_large_image")

	await page.goto("/lexicon/")
	expect(await meta(page, "og:image")).toBe("https://puerh.wtf/og/default.jpg")
	expect(await meta(page, "twitter:card")).toBe("summary_large_image")
})

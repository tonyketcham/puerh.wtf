import { expect, test, type Page } from "@playwright/test"

test.use({ viewport: { width: 1440, height: 900 } })

const NAMES = ["Sessions", "Origins", "Vendors", "Styles", "Cultivars", "Teaware", "Lexicon", "Liquor"]
const sections = (page: Page) => page.getByRole("navigation", { name: "Sections" })
const spine = (page: Page, name: string) => sections(page).getByRole("button", { name, exact: true })
const count = async (page: Page, name: string) =>
	Number((await spine(page, name).getAttribute("aria-description"))!.split(" ")[0])

/** every spine's top edge, once the sheets are still */
async function tops(page: Page) {
	await page.waitForFunction(() => {
		const moving = document
			.querySelector(".sheets")!
			.getAnimations({ subtree: true })
			.some((a) => a instanceof CSSTransition && a.transitionProperty === "translate")
		// a press lights its spine at once; the sheets leave a few frames later, with the list
		const arrived = document.querySelector(".sheet[data-open] .sheet-body:not([inert])")
		return arrived && !moving
	})
	return Promise.all(NAMES.map(async (n) => (await spine(page, n).boundingBox())!))
}

test("every section keeps its name in view whichever sheet is open", async ({ page }) => {
	await page.goto("/")
	for (const open of ["Sessions", "Liquor", "Origins", "Teaware"]) {
		if (open !== "Sessions") await spine(page, open).click()
		await expect(spine(page, open)).toHaveAttribute("aria-expanded", "true")
		await expect(sections(page).locator('.sheet-spine [aria-expanded="true"]')).toHaveCount(1)
		await page.mouse.move(900, 600)
		const boxes = await tops(page)
		const at = NAMES.indexOf(open)
		for (let i = 1; i < boxes.length; i++) {
			const gap = boxes[i].y - (boxes[i - 1].y + boxes[i - 1].height)
			// only the open sheet has room under its spine
			if (i - 1 === at) expect(gap).toBeGreaterThan(200)
			else expect(Math.abs(gap)).toBeLessThan(1)
		}
		expect(boxes.at(-1)!.y + boxes.at(-1)!.height).toBeLessThanOrEqual(900)
	}
})

test("the spine opens a list in place; its named link goes to the page", async ({ page }) => {
	await page.goto("/sessions/2022/03/1988-wuyi/")
	const url = page.url()
	await spine(page, "Liquor").click()
	await expect(page.getByRole("region", { name: "Liquor", exact: true })).toBeVisible()
	expect(page.url()).toBe(url)
	await sections(page).getByRole("link", { name: "Liquor rings" }).click()
	await expect(page).toHaveURL(/\/liquor\/$/)
	await expect(spine(page, "Liquor")).toHaveAttribute("aria-current", "true")
	await expect(sections(page).locator("button[aria-current]")).toHaveCount(1)
	// already there, so nothing left to go to
	await expect(sections(page).getByRole("link", { name: "Liquor rings" })).toHaveCount(0)
})

test("pressing an open spine goes to its page; a double-click only opens it", async ({ page }) => {
	await page.goto("/")
	await spine(page, "Styles").dblclick()
	await expect(spine(page, "Styles")).toHaveAttribute("aria-expanded", "true")
	await page.waitForTimeout(600)
	expect(new URL(page.url()).pathname).toBe("/")
	await spine(page, "Styles").click()
	await expect(page).toHaveURL(/\/styles\/$/)
})

test("the open sheet follows the page, and the ruler recounts every section", async ({ page }) => {
	await page.goto("/cultivars/")
	await expect(spine(page, "Cultivars")).toHaveAttribute("aria-expanded", "true")
	const before = await Promise.all(NAMES.map((n) => count(page, n)))
	expect(before.every((n) => n > 0)).toBe(true)
	const earliest = page.getByRole("slider", { name: "Earliest vintage" })
	await earliest.focus()
	await page.keyboard.press("End")
	for (const [i, name] of NAMES.entries())
		await expect.poll(() => count(page, name)).toBeLessThan(before[i])
})

test("arrows walk the spines and Enter opens one", async ({ page }) => {
	await page.goto("/")
	await spine(page, "Sessions").focus()
	await page.keyboard.press("ArrowUp")
	await expect(spine(page, "Liquor")).toBeFocused()
	await page.keyboard.press("Home")
	await page.keyboard.press("ArrowDown")
	await expect(spine(page, "Origins")).toBeFocused()
	await page.keyboard.press("Enter")
	await expect(spine(page, "Origins")).toHaveAttribute("aria-expanded", "true")
	await expect(spine(page, "Origins")).toBeFocused()
})

test.describe("on a phone held sideways", () => {
	test.use({ viewport: { width: 734, height: 343 }, hasTouch: true, isMobile: true })

	test("spines never overlap, and the open list has room and comes into view", async ({ page }) => {
		await page.goto("/")
		await page.locator("[data-explorer-toggle]").tap()
		for (const open of ["Vendors", "Liquor", "Origins"]) {
			await spine(page, open).tap()
			await expect(spine(page, open)).toHaveAttribute("aria-expanded", "true")
			const boxes = await tops(page)
			for (let i = 1; i < boxes.length; i++)
				expect(boxes[i].y - (boxes[i - 1].y + boxes[i - 1].height)).toBeGreaterThan(-1)
			const list = page.locator(".sheet[data-open] .sheet-body")
			await expect(list).toBeInViewport({ ratio: 0.95 })
			expect((await list.boundingBox())!.height).toBeGreaterThanOrEqual(159)
		}
	})
})

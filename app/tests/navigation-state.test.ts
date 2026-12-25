import { expect, test, type Page } from "@playwright/test"

test.use({ viewport: { width: 1600, height: 1000 } })

const commandInput = (page: Page) => page.getByRole("combobox")

test("reduced motion reveals the entity title's liquor fill after a fresh load", async ({
	page,
}) => {
	await page.emulateMedia({ reducedMotion: "reduce" })
	await page.goto("/origins/yiwu/")
	const fill = page.locator("[data-entity-title] > [aria-hidden]")
	await expect(fill).toHaveCSS("opacity", "1")
	await expect(fill).toHaveCSS("clip-path", "inset(0%)")
})

async function openCommands(page: Page, query: string) {
	await page.getByRole("button", { name: /Search and commands/ }).click()
	await commandInput(page).fill(`> ${query}`)
}

for (const destination of ["Vendors", "Go home"]) {
	test(`leaving a session for ${destination} clears the compare context`, async ({ page }) => {
		await page.goto("/")
		await page.locator('#explorer-view-panel a[href^="/sessions/"]').first().click()
		await expect(page).toHaveURL(/\/sessions\/\d{4}\/\d{2}\//, { timeout: 30_000 })
		await expect(page.locator("[data-session-root]")).toBeVisible()
		await openCommands(page, "compare")
		await expect(page.getByRole("option", { name: /Compare with/ })).toBeVisible()
		await page.keyboard.press("Escape")
		await openCommands(page, destination)
		await page.getByRole("option", { name: new RegExp(destination) }).click()
		await expect(page).toHaveURL(
			(url) => url.pathname === (destination === "Vendors" ? "/vendors/" : "/")
		)
		await openCommands(page, "compare")
		await expect(page.getByRole("option", { name: /Compare with/ })).toHaveCount(0)
	})
}

test("moving between sessions publishes the new compare context after retiring the old one", async ({
	page,
}) => {
	await page.goto("/")
	await page.locator('#explorer-view-panel a[href^="/sessions/"]').first().click()
	await expect(page).toHaveURL(/\/sessions\/\d{4}\/\d{2}\//, { timeout: 30_000 })
	await expect(page.locator("[data-session-root]")).toBeVisible()
	const first = page.url()
	await page
		.locator('#explorer-view-panel a[href^="/sessions/"]:not([aria-current="page"])')
		.first()
		.click()
	await expect(page).not.toHaveURL(first, { timeout: 30_000 })
	await openCommands(page, "compare")
	await expect(page.getByRole("option", { name: /Compare with/ })).toBeVisible()
})

test("page and peek style filters toggle the same facet without replacing the query", async ({
	page,
}) => {
	await page.goto("/styles/blended-sheng/?styles=blended-sheng&q=sheng")
	const pageFilter = page.locator('[data-entity-root] button[title="Remove the Explorer filter"]')
	await expect(pageFilter).toHaveAttribute("aria-pressed", "true")
	await pageFilter.click()
	await expect(
		page.getByRole("button", { name: "Remove filter style: Blended Sheng" })
	).toHaveCount(0)
	await expect(page.getByRole("button", { name: /Remove filter find:.*sheng/ })).toBeVisible()
	await page
		.locator('[data-entity-root] button[title="Show only Blended Sheng in the Explorer"]')
		.click()
	// a style's page opens the Styles sheet by itself (pressing an open one leaves for its page)
	await expect(page.locator("#explorer-spine-styles")).toHaveAttribute("aria-expanded", "true")
	const style = page.locator('a[data-peek="style:blended-sheng"]').first()
	await style.focus()
	await style.press("p")
	const peek = page.locator('[data-recording-key="entity-peek"]')
	const peekFilter = peek.getByRole("button", { name: /^Filtered/ })
	await expect(peekFilter).toHaveAttribute("aria-pressed", "true")
	await peekFilter.click()
	await expect(
		page.getByRole("button", { name: "Remove filter style: Blended Sheng" })
	).toHaveCount(0)
	await expect(page.getByRole("button", { name: /Remove filter find:.*sheng/ })).toBeVisible()
})

for (const origin of ["yiwu-xishuangbanna-yunnan-china", "88d4ea3a-b772-4472-bd44-566c55bb608e"]) {
	test(`the page filter removes a Yiwu filter shared as ${origin}`, async ({ page }) => {
		await page.goto(`/origins/yiwu/?origins=${origin}`)
		const filter = page.locator('[data-entity-root] button[title="Remove the Explorer filter"]')
		await expect(filter).toHaveAttribute("aria-pressed", "true")
		await filter.click()
		await expect(page.getByRole("button", { name: "Remove filter origin: Yiwu" })).toHaveCount(0)
		await expect.poll(() => new URL(page.url()).searchParams.get("origins")).toBeNull()
	})
}

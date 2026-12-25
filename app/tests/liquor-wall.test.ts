import { expect, test, type Page } from "@playwright/test"
import { readFileSync } from "node:fs"
import sharp from "sharp"
import path from "node:path"
import { buildLayout } from "../src/lib/components/liquor/geometry"
import type { LiquorRing } from "../src/lib/components/liquor/model"

/** The sessions `pnpm liquor` could measure: the only ones the wall may ink or list. */
const measured = Object.keys(
	JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../src/generated/liquor-colors.json"), "utf8")) as Record<string, unknown>
).sort()

const wall = (page: Page) => page.locator("[data-liquor-wall]")
const canvas = (page: Page) => page.locator("[data-liquor-canvas]")
const schedule = (page: Page) => page.locator("[data-liquor-schedule] a")
const inspector = (page: Page) => page.locator("[data-liquor-inspector]")

/** How many of the canvas's pixels carry ink. */
const inked = (page: Page) =>
	canvas(page).evaluate((c: HTMLCanvasElement) => {
		const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data
		let n = 0
		for (let i = 3; i < d.length; i += 4) if (d[i] > 200) n++
		return n
	})

/** Where the piece says a ring sits, in page coordinates. */
async function ringPoint(page: Page, slug: string) {
	const anchor = page.locator(`[data-ring-anchor="${slug}"]`)
	const box = (await canvas(page).boundingBox())!
	return {
		x: box.x + Number(await anchor.getAttribute("cx")),
		y: box.y + Number(await anchor.getAttribute("cy")),
	}
}

/**
 * Watches the canvas from the first script on: the share of it that is inked, noted every frame
 * it changes, until a moment after the plate reports itself finished. Reads pixels, so it holds
 * for a minified export as well as the dev server.
 */
const watchInk = (page: Page) =>
	page.addInitScript(() => {
		const w = window as unknown as { __ink: number[] }
		w.__ink = []
		let after = 0
		const look = () => {
			const c = document.querySelector<HTMLCanvasElement>("[data-liquor-canvas]")
			// 300×150 is an unsized canvas: nothing has been laid out yet
			if (c && c.width > 300) {
				const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data
				let n = 0
				for (let i = 3; i < d.length; i += 16) if (d[i] > 200) n++
				const share = n / (d.length / 16)
				if (w.__ink[w.__ink.length - 1] !== share) w.__ink.push(share)
			}
			if (document.querySelector("[data-liquor-wall][data-ready]")) after++
			if (after < 30) requestAnimationFrame(look)
		}
		requestAnimationFrame(look)
	})
/** The inked share of every frame that drew something. */
const inkSeen = (page: Page) =>
	page.evaluate(() => (window as unknown as { __ink: number[] }).__ink.filter((share) => share > 0))

/** The how-to-read lines actually on screen: the wall must speak one input vocabulary at a time. */
const howToRead = (page: Page) =>
	wall(page)
		.locator("span")
		.evaluateAll((spans) =>
			spans
				.filter((el) => el.children.length === 0 && el.getClientRects().length > 0)
				.map((el) => /^\s*(hover|tap) a ring/i.exec(el.textContent ?? "")?.[1]?.toLowerCase())
				.filter(Boolean)
		)

async function open(page: Page) {
	await page.goto("/liquor/")
	await expect(wall(page)).toHaveAttribute("data-ready", "true")
}

test.describe("Liquor wall", () => {
	test.use({ viewport: { width: 1600, height: 1000 } })
	// no growing-in, so the plate holds still between assertions
	test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: "reduce" }))

	test("renders the section, its key and its title", async ({ page }) => {
		await open(page)
		await expect(page).toHaveTitle("Liquor · puerh.wtf")
		await expect(page.getByRole("heading", { level: 1, name: "Liquor" })).toBeVisible()
		await expect(wall(page)).toHaveAttribute("data-cut", "cross")
		await expect.poll(() => inked(page)).toBeGreaterThan(50_000)
		await expect(page.locator("[data-liquor-legend]")).toContainText("were never measured")
		// the ten flavor bearings are lettered round the datum
		await expect(page.locator("[data-liquor-wall] svg text", { hasText: "nuts & roast" })).toHaveCount(1)
	})

	test("the schedule lists exactly the measured sessions, and no dry ring is among them", async ({ page }) => {
		await open(page)
		const listed = await schedule(page).evaluateAll((links) => links.map((a) => a.getAttribute("data-ring")!))
		expect([...listed].sort()).toEqual(measured)
		// every row says the measured colour in words (its hex on hover), and leads to that session
		for (const slug of measured.slice(0, 5)) {
			const row = page.locator(`[data-liquor-schedule] a[data-ring="${slug}"]`)
			await expect(row.locator("[title^='#']")).toHaveAttribute("title", /^#[0-9a-f]{6}$/i)
			await expect(row.locator("[title^='#']")).toHaveText(/^[a-z ]+$/)
			await expect(row).toHaveAttribute("href", new RegExp(`/sessions/\\d{4}/\\d{2}/${slug}/?$`))
		}
		// the rest of the log is present, and plainly not measured
		const rings = await page.locator("[data-ring-anchor]").count()
		expect(rings).toBeGreaterThan(measured.length)
		await expect(page.locator("[data-liquor-dry] a")).toHaveCount(rings - measured.length)
		await expect(page.locator("[data-liquor-dry] a", { hasText: /#[0-9a-f]{6}/ })).toHaveCount(0)
	})

	test("hovering a ring reads it and clicking opens its session", async ({ page }) => {
		await open(page)
		const slug = "2019-asamiya-black"
		const { x, y } = await ringPoint(page, slug)
		await page.mouse.move(x, y)
		await expect(inspector(page)).toContainText("Asamiya Black")
		await expect(inspector(page)).toContainText("rust")
		await expect(page.locator(`[data-liquor-schedule] a[data-ring="${slug}"]`)).toHaveClass(/text-white(?!\/)/)
		await page.mouse.click(x, y)
		await expect(page).toHaveURL(new RegExp(`/sessions/\\d{4}/\\d{2}/${slug}/?$`))
	})

	test("a dry ring is read as unmeasured, never given a colour", async ({ page }) => {
		await open(page)
		const { x, y } = await ringPoint(page, "2010-milk-float-nomad")
		await page.mouse.move(x, y)
		await expect(inspector(page)).toContainText("Its color was never measured")
		await expect(inspector(page)).not.toContainText(/#[0-9a-f]{6}/)
	})

	test("the ink on screen is the measured hex: nothing lies over it", async ({ page }) => {
		await open(page)
		const box = (await canvas(page).boundingBox())!
		let seen = 0
		let true_ = 0
		for (const hex of ["#eaa754", "#b94801", "#e2bf4e"]) {
			const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
			// runs of solid ink in the upper half of the section, clear of the date axis and the lettering
			const patches = await canvas(page).evaluate((c: HTMLCanvasElement, [r, g, b]) => {
				const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data
				const k = c.width / c.clientWidth
				const solid = (x: number, y: number) => {
					const i = (y * c.width + x) * 4
					return d[i] === r && d[i + 1] === g && d[i + 2] === b && d[i + 3] === 255
				}
				const found: { x: number; y: number }[] = []
				for (let y = Math.round(c.height * 0.12); y < c.height * 0.45 && found.length < 4; y += 2) {
					for (let x = Math.round(c.width * 0.3); x < c.width * 0.7; x++) {
						let run = 0
						while (run < 12 && solid(x + run, y) && solid(x + run, y + 1)) run++
						if (run === 12) {
							found.push({ x: (x + 1) / k, y: y / k })
							y += 10
							break
						}
					}
				}
				return found
			}, rgb)
			expect(patches.length, `solid runs of ${hex}`).toBeGreaterThan(0)
			for (const patch of patches) {
				const shot = await page.screenshot({ clip: { x: box.x + patch.x, y: box.y + patch.y, width: 10, height: 2 } })
				const { data } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true })
				for (let i = 0; i < data.length; i += 3) {
					seen++
					if (rgb.every((v, ch) => Math.abs(data[i + ch] - v) <= 2)) true_++
				}
			}
		}
		// a texture or a veil over the plate would move a third of these off the hex
		expect(true_ / seen).toBeGreaterThan(0.97)
	})

	test("says hover and click to a mouse, and only that", async ({ page }) => {
		await open(page)
		expect(await howToRead(page)).toEqual(["hover"])
	})

	test("the schedule works from the keyboard", async ({ page }) => {
		await open(page)
		const first = schedule(page).first()
		await first.focus()
		const slug = await first.getAttribute("data-ring")
		// focusing a row reads its ring on the plate
		await expect(inspector(page)).toContainText(/session \d+ of \d+/)
		await page.keyboard.press("Enter")
		await expect(page).toHaveURL(new RegExp(`/sessions/\\d{4}/\\d{2}/${slug}/?$`))
	})

	test("the command bar reaches it", async ({ page }) => {
		await page.goto("/")
		const box = page.getByRole("combobox", { name: "Search or run a command" })
		await expect(async () => {
			if (!(await box.isVisible()))
				await page.getByRole("button", { name: /^Search and commands(?: \(\d+ filters active\))?$/ }).click()
			await expect(box).toBeVisible({ timeout: 1500 })
		}).toPass({ timeout: 15000 })
		await box.fill("> Liquor")
		await page.getByRole("option").filter({ hasText: "Liquor" }).first().click()
		await expect(page).toHaveURL(/\/liquor\/?$/)
		await expect(wall(page)).toHaveAttribute("data-ready", "true")
	})
})

test.describe("Liquor wall, motion", () => {
	test.use({ viewport: { width: 1600, height: 1000 } })

	test("reduced motion gets the finished plate at once, and it is the plate the growing-in ends on", async ({
		page,
		browser,
	}) => {
		await page.emulateMedia({ reducedMotion: "reduce" })
		await watchInk(page)
		await open(page)
		await expect.poll(() => inked(page)).toBeGreaterThan(50_000)
		const still = await canvas(page).evaluate((c: HTMLCanvasElement) => c.toDataURL())
		// no frame ever showed a half-grown plate: the first ink on the canvas was all of it
		const stillFrames = await inkSeen(page)
		expect(stillFrames.length).toBeGreaterThan(0)
		expect(Math.min(...stillFrames)).toBeGreaterThan(0.98 * stillFrames[stillFrames.length - 1])

		const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: "no-preference" })
		const moving = await context.newPage()
		await watchInk(moving)
		await moving.goto("/liquor/")
		await expect(wall(moving)).toHaveAttribute("data-ready", "true", { timeout: 15000 })
		// with motion it grows in: many frames short of the full plate, and none inked past it
		// (a ring printed twice on its way in would show as more ink than the plate holds)
		const grown = await inkSeen(moving)
		const full = grown[grown.length - 1]
		expect(grown.filter((share) => share < 0.9 * full).length).toBeGreaterThan(5)
		expect(Math.max(...grown)).toBeLessThanOrEqual(full * 1.01)
		// and it ends on exactly the still plate
		await expect.poll(() => canvas(moving).evaluate((c: HTMLCanvasElement) => c.toDataURL())).toBe(still)
		await context.close()
	})
})

test.describe("Liquor wall, on a laptop", () => {
	test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: "reduce" }))

	for (const [width, height] of [
		[1280, 800],
		[1440, 900],
	] as const) {
		test(`${width}×${height}: the full section beside its text, whole on the first screen`, async ({ page }) => {
			await page.setViewportSize({ width, height })
			await open(page)
			await expect(wall(page)).toHaveAttribute("data-cut", "cross")
			const plate = (await canvas(page).boundingBox())!
			const column = (await wall(page).boundingBox())!
			expect(plate.y).toBeGreaterThanOrEqual(0)
			expect(plate.y + plate.height).toBeLessThanOrEqual(height)
			// the plate takes the measure the text column leaves, and sits beside the title block
			expect(plate.width).toBeGreaterThan(column.width * 0.6)
			const reading = (await inspector(page).boundingBox())!
			expect(reading.x + reading.width).toBeLessThanOrEqual(plate.x)
			expect(reading.y + reading.height).toBeLessThanOrEqual(height)
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
		})
	}
})

test.describe("Liquor wall, on a phone", () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
	test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: "reduce" }))

	test("is cut as a plank; a tap reads a ring and a second tap opens it", async ({ page }) => {
		await open(page)
		await expect(wall(page)).toHaveAttribute("data-cut", "plank")
		const slug = "2019-asamiya-black"
		const anchor = page.locator(`[data-ring-anchor="${slug}"]`)
		const cy = Number(await anchor.getAttribute("cy"))
		await canvas(page).evaluate(
			(c, y) => window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY + y - window.innerHeight / 2),
			cy
		)
		const { x, y } = await ringPoint(page, slug)
		await page.touchscreen.tap(x, y)
		await expect(inspector(page)).toContainText("Asamiya Black")
		await expect(page).toHaveURL(/\/liquor\/?$/)
		// held, the title block rides the bottom of the screen
		await expect(inspector(page)).toBeInViewport()
		await page.touchscreen.tap(x, y)
		await expect(page).toHaveURL(new RegExp(`/sessions/\\d{4}/\\d{2}/${slug}/?$`))
	})

	test("says tap everywhere, and keeps saying it", async ({ page }) => {
		await open(page)
		// under the title and in the title block
		expect(await howToRead(page)).toEqual(["tap", "tap"])
		// a full-page capture drops Chrome's touch emulation for a moment: the wall has made up its mind
		await page.screenshot({ fullPage: true })
		expect(await howToRead(page)).toEqual(["tap", "tap"])
	})

	test("schedule rows are finger-sized", async ({ page }) => {
		await open(page)
		const heights = await schedule(page).evaluateAll((links) => links.map((a) => a.getBoundingClientRect().height))
		expect(Math.min(...heights)).toBeGreaterThanOrEqual(44)
	})
})

test.describe("Liquor wall, on a tablet", () => {
	test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true })
	test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: "reduce" }))

	test("is cut as a quarter", async ({ page }) => {
		await open(page)
		await expect(wall(page)).toHaveAttribute("data-cut", "quarter")
		await expect.poll(() => inked(page)).toBeGreaterThan(50_000)
	})
})

test("a session logged with one flavor profile keeps a full-bodied ring", () => {
	const ring = (slug: string, start: number[], finish: number[] | null): LiquorRing => ({
		slug,
		href: `/${slug}/`,
		title: slug,
		year: 2020,
		date: "2020.01.01",
		style: null,
		category: null,
		rating: null,
		hex: "#a7853a",
		source: null,
		alt: null,
		start,
		finish,
		no: 1,
	})
	const start = [3, 4, 5, 5, 7, 7, 6, 5, 4, 4]
	const one = buildLayout([ring("a", start, null)], "cross", 900, 900)
	const twice = buildLayout([ring("a", start, start)], "cross", 900, 900)
	const collapsed = buildLayout([ring("a", start, start.map(() => 0))], "cross", 900, 900)

	// the one profile stands for the whole session: the ring is as thick as if it had held
	expect(Array.from(one.edge)).toEqual(Array.from(twice.edge))
	// and not the sliver a finish of zeros draws, which fills the sheet with half the body
	expect(one.unit).toBeLessThan(collapsed.unit)
})

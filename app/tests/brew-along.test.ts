import { expect, test } from "@playwright/test"
import {
	brewClock,
	brewReducer,
	brewTotals,
	initialBrew,
	noteStageAt,
	plannedSeconds,
	reviveBrew,
	steepQuotes,
	BREW_STALE_MS,
	type BrewState,
} from "../src/lib/brewAlong"
import { develop, leafVolume, liquorTone, mixOklab, WATER } from "../src/lib/components/brew/liquor"
import { tableVessel } from "../src/lib/components/brew/vessel"
import {
	levelForVolume,
	wallRadius,
	wallVolume,
} from "../src/lib/components/teaware-drawing/geometry"
import { DRAWINGS } from "../src/lib/components/teaware-drawing/vessels"

const BREWING = {
	first_infusion_duration: 10,
	infusion_increment: 10,
	liquid_amount: 100,
	material_amount: 5.4,
}
const T0 = 1_800_000_000_000

/** pours and pours off a steep that sat `seconds` on the leaf */
function steep(s: BrewState, at: number, seconds: number, rinse = false): BrewState {
	const poured = brewReducer(s, { type: rinse ? "rinse" : "pour", now: at })
	const planned = plannedSeconds(BREWING, poured.rinsing ? 0 : poured.steep, poured.offset)
	return brewReducer(poured, { type: "decant", now: at + seconds * 1000, planned })
}

test.describe("brew machine", () => {
	test("walks the logged ladder, and the brewer's nudges carry forward", () => {
		expect([1, 2, 3].map((n) => plannedSeconds(BREWING, n))).toEqual([10, 20, 30])
		expect(plannedSeconds(BREWING, 3, -5)).toBe(25)
		// never under a second, however hard it's nudged
		expect(plannedSeconds(BREWING, 1, -60)).toBe(1)
		// the rinse is a flash, whatever the ladder says
		expect(plannedSeconds(BREWING, 0, 30)).toBe(5)
		// no schedule logged: a plain gongfu ladder
		expect([1, 2].map((n) => plannedSeconds({ liquid_amount: 100 }, n))).toEqual([10, 15])
	})

	test("a rinse is only for the dry leaf and doesn't count as a steep", () => {
		let s = steep(initialBrew("tea"), T0, 4, true)
		expect(s.log).toMatchObject([{ n: 0, planned: 5, actual: 4 }])
		expect(s.steep).toBe(1)
		// once water has been on the leaf, the rinse is off the table
		expect(brewReducer(s, { type: "rinse", now: T0 + 9000 })).toBe(s)
		s = steep(s, T0 + 10_000, 12)
		expect(s.log.map((r) => r.n)).toEqual([0, 1])
		expect(s.steep).toBe(2)
		expect(s.phase).toBe("ready")
	})

	test("ignores a pour while steeping and a pour-off while empty", () => {
		const ready = initialBrew("tea")
		expect(brewReducer(ready, { type: "decant", now: T0, planned: 10 })).toBe(ready)
		const steeping = brewReducer(ready, { type: "pour", now: T0 })
		expect(brewReducer(steeping, { type: "pour", now: T0 + 500 })).toBe(steeping)
	})

	test("ending a session pours off what's on the leaf, and totals it", () => {
		let s = steep(initialBrew("tea"), T0, 10)
		s = brewReducer(s, { type: "pour", now: T0 + 60_000 })
		s = brewReducer(s, { type: "finish", now: T0 + 82_000, planned: 20 })
		expect(s.phase).toBe("done")
		expect(s.log).toHaveLength(2)
		expect(brewTotals(s, 100, T0 + 999_999)).toEqual({
			steeps: 2,
			water: 200,
			contact: 32,
			session: 82,
		})
		// nothing poured: there's no session to end
		expect(brewReducer(initialBrew("tea"), { type: "finish", now: T0, planned: 10 }).phase).toBe(
			"ready"
		)
	})

	test("the clock counts down to the pour-off, then counts the overrun", () => {
		expect(brewClock(0, 10)).toEqual({ seconds: 10, over: false, text: "0:10" })
		expect(brewClock(0.2, 10).text).toBe("0:10")
		expect(brewClock(9.4, 10).text).toBe("0:01")
		expect(brewClock(10, 10)).toEqual({ seconds: 0, over: true, text: "+0:00" })
		expect(brewClock(83.5, 10).text).toBe("+1:13")
		expect(brewClock(5, 95).text).toBe("1:30")
	})

	test("picks a stored brew back up, unless it has gone cold or isn't this tea's", () => {
		const s = brewReducer(steep(initialBrew("tea"), T0, 10), { type: "pour", now: T0 + 30_000 })
		const stored = JSON.parse(JSON.stringify(s))
		expect(reviveBrew(stored, "tea", T0 + 40_000)).toEqual(s)
		expect(reviveBrew(stored, "another-tea", T0 + 40_000)).toBeNull()
		expect(reviveBrew(stored, "tea", T0 + 30_000 + BREW_STALE_MS + 1)).toBeNull()
		expect(reviveBrew({ ...stored, v: 0 }, "tea", T0 + 40_000)).toBeNull()
		expect(reviveBrew("nonsense", "tea", T0)).toBeNull()
	})
})

test.describe("what the log says", () => {
	const notes = { dry_leaf_nose: "plums", wet_leaf_nose: "grape", taste: "honey", finish: "almond" }

	test("moves through the notes a cup at a time, skipping stages with none", () => {
		let s = initialBrew("tea")
		expect(noteStageAt(s, notes)).toBe("dry_leaf_nose")
		s = brewReducer(s, { type: "pour", now: T0 })
		expect(noteStageAt(s, notes)).toBe("wet_leaf_nose")
		s = brewReducer(s, { type: "decant", now: T0 + 10_000, planned: 10 })
		expect(noteStageAt(s, notes)).toBe("taste")
		s = steep(s, T0 + 20_000, 20)
		// mouthfeel has no notes: the next stage that does is the finish
		expect(noteStageAt(s, notes)).toBe("finish")
		for (let i = 0; i < 6; i++) s = steep(s, T0 + 60_000 * (i + 1), 30)
		expect(noteStageAt(s, notes)).toBe("finish")
		expect(noteStageAt(s, {})).toBeNull()
	})

	test("quotes the sentence that names each steep", () => {
		const quotes = steepQuotes(
			`<h3>Infusions</h3><p>The rinse smelled of <em>plums</em>. After the first steep it turned to almond &amp; licorice! Nothing here.</p>
			<ul><li>Steeps 3-4 were thick and sweet.</li><li>Later steeps faded.</li></ul>`
		)
		expect(quotes.get(0)).toBe("The rinse smelled of plums.")
		expect(quotes.get(1)).toBe("After the first steep it turned to almond & licorice!")
		expect(quotes.get(3)).toBe("Steeps 3-4 were thick and sweet.")
		expect(quotes.get(4)).toBe(quotes.get(3))
		expect(quotes.has(2)).toBe(false)
		expect(steepQuotes(null).size).toBe(0)
	})
})

test.describe("the liquor", () => {
	test("stands where its volume stands in each drawn cavity", () => {
		for (const id of [
			"cat-gaiwan",
			"hongni-shuiping",
			"thousand-lines",
			"jianshui-zitao-xishi",
			"glazed-shiboridashi",
		] as const) {
			const model = DRAWINGS.find((d) => d.id === id)!.build()
			const cavity = model.cavity!
			const brimful = wallVolume(cavity.wall, cavity.brim)
			// the wall integrates to the capacity the drawing was scaled to hold
			expect(brimful / 1000).toBeCloseTo(model.capacity!, 3)
			let last = cavity.wall[0].z
			for (const fraction of [0.1, 0.25, 0.5, 0.75, 0.94, 1]) {
				const level = levelForVolume(cavity.wall, brimful * fraction)
				// levelling a volume and measuring that level give the volume back
				expect(wallVolume(cavity.wall, level) / brimful).toBeCloseTo(fraction, 5)
				expect(level).toBeGreaterThan(last)
				expect(wallRadius(cavity.wall, level)).toBeGreaterThan(0)
				last = level
			}
			expect(levelForVolume(cavity.wall, 0)).toBe(cavity.wall[0].z)
			expect(levelForVolume(cavity.wall, brimful * 3)).toBeCloseTo(cavity.brim, 6)
		}
	})

	test("develops from water to the measured colour on time, then past it", () => {
		const liquor: [number, number, number] = [190, 135, 21]
		expect(develop(0)).toBe(0)
		expect(develop(1)).toBeCloseTo(1, 6)
		let last = -1
		for (let x = 0; x <= 3; x += 0.05) {
			const d = develop(x)
			expect(d).toBeGreaterThanOrEqual(last)
			last = d
		}
		expect(liquorTone(liquor, 0).rgb).toEqual(mixOklab(WATER, liquor, 0))
		expect(liquorTone(liquor, 1).rgb).toEqual(liquor)
		// an oversteeped liquor is darker and has more body than one poured on time
		const over = liquorTone(liquor, develop(4))
		expect(over.rgb[0] + over.rgb[1] + over.rgb[2]).toBeLessThan(liquor[0] + liquor[1] + liquor[2])
		expect(over.body).toBeGreaterThan(liquorTone(liquor, 1).body)
		// the leaf opens up over the first few waters
		expect(leafVolume(5, 4)).toBeGreaterThan(leafVolume(5, 0) * 2)
	})

	test("puts the session's own vessel on the table, or an honest stand-in", () => {
		const cat = tableVessel(
			{ id: "1", _slug: "cat-gaiwan", title: "Cat Gaiwan", kind: "gaiwan", volume_ml: 100 },
			BREWING
		)
		expect(cat).toMatchObject({ exact: true, standIn: null, ml: 100 })
		expect(cat.model.decals.length).toBeGreaterThan(0)
		expect(cat.fillMl).toBeLessThan(cat.model.capacity!)

		// the drawn pots and the shiboridashi stand for themselves, scaled to what they hold
		const xishi = tableVessel(
			{
				id: "2",
				_slug: "jianshui-zitao-xishi",
				title: "Jianshui Zitao Xishi",
				kind: "teapot",
				volume_ml: 110,
			},
			{ ...BREWING, liquid_amount: 55 }
		)
		expect(xishi).toMatchObject({ exact: true, standIn: null, ml: 55 })
		expect(xishi.spec.id).toBe("jianshui-zitao-xishi")
		expect(xishi.model.capacity).toBeCloseTo(110, 3)
		expect(xishi.fillMl / xishi.model.capacity!).toBeCloseTo(0.47, 2)
		const shibo = tableVessel(
			{
				id: "4",
				_slug: "glazed-shiboridashi",
				title: "Glazed Shiboridashi",
				kind: "shiboridashi",
				volume_ml: 120,
			},
			BREWING
		)
		expect(shibo).toMatchObject({ exact: true, standIn: null, ml: 100 })
		expect(shibo.spec.id).toBe("glazed-shiboridashi")
		expect(shibo.model.capacity).toBeCloseTo(120, 3)

		// a pot nobody has drawn gets the plain teapot
		const shipiao = tableVessel(
			{
				id: "2",
				_slug: "jianshui-zitao-shipiao",
				title: "Jianshui Zitao Shipiao",
				kind: "teapot",
				volume_ml: 100,
			},
			{ ...BREWING, liquid_amount: 50 }
		)
		expect(shipiao).toMatchObject({ exact: false, standIn: "a plain teapot", ml: 50 })
		expect(shipiao.spec.id).toBe("hongni-shuiping")
		// half the real pot's water half fills the stand-in
		expect(shipiao.fillMl / shipiao.model.capacity!).toBeCloseTo(0.47, 2)

		// somebody else's gaiwan doesn't get the cat
		const sakura = tableVessel(
			{ id: "3", _slug: "sakura-gaiwan", title: "Sakura Gaiwan", kind: "gaiwan", volume_ml: 95 },
			BREWING
		)
		expect(sakura.model.decals).toHaveLength(0)
		expect(tableVessel(null, null).standIn).toBe("a plain gaiwan")
	})
})

test.describe("brew table", () => {
	const SESSION = "/sessions/2021/11/2021-yesheng-gushu-hongcha/"

	test("brews a session along, keeps time when put away, and survives a reload", async ({
		page,
	}) => {
		// one long sitting, with a reload in the middle of it
		test.slow()
		await page.clock.install({ time: new Date("2026-11-11T10:00:00Z") })
		await page.goto(SESSION)
		const chip = page.locator('[data-recording-key="brew-chip"]')
		await expect(chip).toContainText("brew along")
		await chip.click()

		const table = page.getByRole("dialog", { name: /Brew along/ })
		const clock = table.locator('[data-recording-key="brew-clock"]')
		const stage = table.locator('[data-recording-key="brew-stage"]')
		await expect(table).toBeVisible()
		await expect(table.getByRole("heading", { name: "Dry leaf" })).toBeVisible()
		await expect(clock).toHaveAttribute("aria-label", "10s planned")
		await expect(table.locator('[aria-current="step"]').first()).toContainText("dry leaf")

		// water on: the vessel fills, the clock runs, the notes move to the wet leaf
		await page.keyboard.press("Space")
		await expect(table.getByRole("heading", { name: "Steep 1" })).toBeVisible()
		await page.clock.runFor(4000)
		await expect(clock).toHaveAttribute("aria-label", /remaining 0:0[56]/)
		await expect(stage).toHaveAttribute("data-fill", "1.00")
		await expect(table.locator("aside [aria-current='step']")).toContainText("wet leaf")
		await expect(page).toHaveTitle(/0:0\d · 1st steep/)

		// put the table away mid-steep: the status bar carries the clock
		await page.keyboard.press("Escape")
		await expect(table).toBeHidden()
		await expect(chip).toContainText("steep 1")
		await page.clock.runFor(8000)
		await expect(chip).toContainText("pour it off")

		// back at the table, over time; pour it off and the cup lands on the ladder
		await page.keyboard.press("b")
		await expect(clock).toHaveAttribute("aria-label", /over by \+0:0\d/)
		await page.keyboard.press("Space")
		const first = table.locator('li[data-steep="1"]')
		await expect(first).toHaveAttribute("data-poured", "")
		await expect(first).toContainText(/1[2-4]s/)
		await expect(table.getByRole("heading", { name: "Steep 2" })).toBeVisible()
		await expect(clock).toHaveAttribute("aria-label", "20s planned")
		await page.clock.runFor(2500)
		await expect(stage).toHaveAttribute("data-fill", "0.00")

		// the brewer's nudge moves this steep and the ladder after it
		await page.keyboard.press("ArrowRight")
		await expect(clock).toHaveAttribute("aria-label", "25s planned")
		await expect(table.locator('li[data-steep="3"]')).toContainText("35s")

		// a reload picks the brew back up
		await page.keyboard.press("Space")
		await page.clock.runFor(3000)
		await page.reload()
		// (the chip is counting the second steep or asking for it back: a slow machine can spend
		// the whole 25 seconds getting here, and either way the brew was picked up)
		await expect(chip).toContainText(/steep 2|pour it off/)
		await chip.click()
		await expect(table.locator('li[data-steep="1"]')).toHaveAttribute("data-poured", "")
		// still on the second steep, however long the reload took
		await expect(table.getByRole("heading", { name: "Steep 2" })).toBeVisible()
		await expect(clock).toHaveAttribute("aria-label", /^(remaining|over by) /)

		// end it: the receipt, and nothing left behind for the next visit
		await page.keyboard.press("e")
		await expect(table.getByRole("heading", { name: "Spent" })).toBeVisible()
		await expect(table.locator('[data-recording-key="brew-receipt"]')).toContainText("200 ml")
		await page.getByRole("button", { name: "Brew it again" }).click()
		await expect(table.getByRole("heading", { name: "Dry leaf" })).toBeVisible()
		expect(
			await page.evaluate(() =>
				Object.keys(localStorage).filter((k) => k.startsWith("puerh:brew:"))
			)
		).toEqual([])
	})

	test("sound switched on in the middle of a steep still chimes", async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem("puerh:brew-sound", "off")
			const heard = { contexts: 0, struck: 0 }
			;(window as unknown as { __heard: typeof heard }).__heard = heard
			const Real = window.AudioContext
			window.AudioContext = class extends Real {
				constructor(options?: AudioContextOptions) {
					super(options)
					heard.contexts++
				}
				createOscillator() {
					heard.struck++
					return super.createOscillator()
				}
			}
		})
		const heard = () =>
			page.evaluate(
				() => (window as unknown as { __heard: { contexts: number; struck: number } }).__heard
			)
		await page.goto(SESSION)
		await page.locator('[data-recording-key="brew-chip"]').click()
		const table = page.getByRole("dialog", { name: /Brew along/ })
		await expect(table).toBeVisible()

		// water on with the sound off: nothing is made to play it
		await page.keyboard.press("Space")
		await expect(table.getByRole("heading", { name: "Steep 1" })).toBeVisible()
		expect(await heard()).toEqual({ contexts: 0, struck: 0 })

		// sound on, mid-steep: the toggle itself starts the audio and strikes the steep's chime
		await page.keyboard.press("m")
		await expect.poll(async () => (await heard()).contexts).toBe(1)
		await expect.poll(async () => (await heard()).struck).toBeGreaterThan(0)
	})

	test("a steep picked up after a reload chimes once the page is touched", async ({ page }) => {
		await page.addInitScript(() => {
			const heard = { contexts: 0, struck: 0 }
			;(window as unknown as { __heard: typeof heard }).__heard = heard
			const Real = window.AudioContext
			window.AudioContext = class extends Real {
				constructor(options?: AudioContextOptions) {
					super(options)
					heard.contexts++
				}
				createOscillator() {
					heard.struck++
					return super.createOscillator()
				}
			}
		})
		const heard = () =>
			page.evaluate(
				() => (window as unknown as { __heard: { contexts: number; struck: number } }).__heard
			)
		await page.goto(SESSION)
		const chip = page.locator('[data-recording-key="brew-chip"]')
		await chip.click()
		const table = page.getByRole("dialog", { name: /Brew along/ })
		await expect(table).toBeVisible()
		// a steep long enough that a slow reload doesn't outlast it
		for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight")
		await expect(table.locator('[data-recording-key="brew-clock"]')).toHaveAttribute(
			"aria-label",
			"1:00 planned"
		)
		await page.keyboard.press("Space")
		await expect(table.getByRole("heading", { name: "Steep 1" })).toBeVisible()

		// the reloaded page has had no gesture: it keeps time, and has made nothing to play
		await page.reload()
		await expect(chip).toContainText("steep 1")
		expect(await heard()).toEqual({ contexts: 0, struck: 0 })

		// reopening the table is one: the audio starts and the steep's chime is struck
		await chip.click()
		await expect(table).toBeVisible()
		await expect.poll(async () => (await heard()).contexts).toBe(1)
		await expect.poll(async () => (await heard()).struck).toBeGreaterThan(0)
	})

	test("is reachable from the command bar and leaves typing alone", async ({ page }) => {
		await page.goto(SESSION)
		// the chip arrives with the session's state: the page is hydrated and listening
		await expect(page.locator('[data-recording-key="brew-chip"]')).toBeVisible()
		await page.keyboard.press("Control+k")
		const input = page.getByRole("combobox").first()
		// keystroke by keystroke: "> brew " mustn't fall into the tea picker before "along" lands
		await input.pressSequentially("> brew along")
		// typing a b into the palette is typing, not a shortcut
		await expect(page.getByRole("dialog", { name: /Brew along/ })).toBeHidden()
		await expect(page.getByRole("option", { name: /Brew along/ }).first()).toBeVisible()
		await page.keyboard.press("Enter")
		await expect(page.getByRole("dialog", { name: /Brew along/ })).toBeVisible()

		// anything else after "brew " still picks a tea to open
		await expect(input).toHaveCount(0)
		await page.keyboard.press("Escape")
		await expect(page.getByRole("dialog", { name: /Brew along/ })).toHaveCount(0)
		await page.keyboard.press("Control+k")
		await input.pressSequentially("> brew yi")
		await expect(input).toHaveValue("yi")
	})
})

import { expect, test, type Locator, type Page } from "@playwright/test"

/**
 * The morph into a session (viewTransition.ts, morphIntoSession) may decorate a navigation but
 * never own it: the link navigates on the click, a second click wins, and when it is over the
 * page is exactly the page (no copy of the title left flying, nothing left hidden or faded).
 */

test.use({ viewport: { width: 1600, height: 1000 } })

type Probe = {
	flights: number
	transitions: number
	/** ms from the click until each session was in place, everything it does on mounting done */
	arrivals: number[]
	/** and until it was put in the document, just before the morph decides whether to fly */
	insertions: number[]
	/** times the photo's WebGL overlay came on screen, frames it drew, cubes it landed on */
	overlays: number
	draws: number
	landings: number
	/** frames it drew as a cloud of points (a photo whose depth map was to hand) */
	clouds: number
}

/**
 * Count the title copies that take off and any view transition (a session takes no snapshot),
 * and time each session's arrival from the click that asked for it. Count, too, what the photo's
 * overlay does (imageMorph.ts): shows, draws, lands.
 */
async function watch(page: Page) {
	await page.addInitScript(() => {
		const probe = { flights: 0, transitions: 0, arrivals: [] as number[], insertions: [] as number[], overlays: 0, draws: 0, landings: 0, clouds: 0 }
		Object.assign(window, { sessionMorphProbe: probe })
		let clicked = 0
		window.addEventListener("click", () => (clicked = performance.now()), true)
		const holdsSession = (node: Node) =>
			node instanceof HTMLElement &&
			(node.matches("[data-session-root]") || node.querySelector("[data-session-root]") !== null)
		let inserted: number | null = null
		for (const method of ["appendChild", "insertBefore"] as const) {
			const insert = Node.prototype[method] as (...args: unknown[]) => Node
			Node.prototype[method] = function (this: Node, ...args: unknown[]) {
				if (this.isConnected && holdsSession(args[0] as Node)) inserted = performance.now()
				return insert.apply(this, args)
			} as never
		}
		new MutationObserver((records) => {
			for (const record of records)
				for (const node of record.addedNodes) {
					if (!(node instanceof HTMLElement)) continue
					if (node.classList.contains("session-title-flight")) probe.flights++
					if (node.matches("canvas[data-session-image-morph]")) {
						let shown = false
						new MutationObserver(() => {
							const now = node.dataset.sessionImageMorph === "up"
							if (now && !shown) probe.overlays++
							shown = now
						}).observe(node, { attributes: true, attributeFilter: ["data-session-image-morph"] })
					}
					if (holdsSession(node)) {
						const now = performance.now()
						probe.arrivals.push(now - clicked)
						probe.insertions.push((inserted ?? now) - clicked)
						inserted = null
					}
				}
		}).observe(document, { childList: true, subtree: true })
		new MutationObserver((records) => {
			for (const record of records)
				if ((record.target as HTMLElement).dataset.emerge === "out") probe.landings++
		}).observe(document, { attributes: true, attributeFilter: ["data-emerge"], subtree: true })
		for (const gl of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
			if (!gl) continue
			const drawArrays = gl.prototype.drawArrays
			gl.prototype.drawArrays = function (...args) {
				if ((this.canvas as HTMLCanvasElement).dataset?.sessionImageMorph !== undefined) {
					probe.draws++
					// (and not the one point the cloud's program is warmed with, before any morph)
					if (args[0] === this.POINTS && args[2] > 1) probe.clouds++
				}
				return drawArrays.apply(this, args)
			}
		}
		const start = Document.prototype.startViewTransition
		if (!start) return
		Document.prototype.startViewTransition = function (...args) {
			probe.transitions++
			return start.apply(this, args)
		}
	})
}

const probe = (page: Page) =>
	page.evaluate(() => (window as unknown as { sessionMorphProbe: Probe }).sessionMorphProbe)

/**
 * One title flew for every session that arrived in time. A session that takes longer than the
 * morph will wait (600ms: a cold dev server, a loaded CI machine) arrives plainly, by design, so
 * the count is held to what the arrivals allow rather than to a fixed number. The morph decides
 * between the two times: a session in place by 450ms must have flown, and one that flew was in
 * the document by 600ms (and a little, for the click to reach its handler), however long a slow
 * machine then took to mount it.
 */
async function expectFlights(page: Page) {
	const { flights, transitions, arrivals, insertions } = await probe(page)
	expect(transitions).toBe(0)
	expect(flights).toBeGreaterThanOrEqual(arrivals.filter((ms) => ms < 450).length)
	expect(flights).toBeLessThanOrEqual(insertions.filter((ms) => ms < 650).length)
}

/** The morph is over and has left nothing behind. */
async function expectSettled(page: Page) {
	await expect
		.poll(() =>
			page.evaluate(() => {
				const main = document.querySelector("main")
				const title = document.querySelector("[data-session-title]")
				const notes = document.querySelector("[data-session-article]")
				const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-session-image-morph]")
				const cube = document.querySelector<HTMLElement>("[data-photo-cube]")
				const faces = cube?.querySelector('[aria-roledescription="carousel"]')
				return {
					copies: document.querySelectorAll(".session-title-flight").length,
					page: main ? getComputedStyle(main).opacity : null,
					session: getComputedStyle(document.querySelector("[data-session-root]")!).opacity,
					notes: notes ? getComputedStyle(notes).opacity : null,
					title: title ? getComputedStyle(title).visibility : null,
					// the photo's overlay: idle, transparent, holding no pixels, flown by nothing
					overlay: canvas
						? [
								canvas.dataset.sessionImageMorph,
								getComputedStyle(canvas).opacity,
								canvas.width * canvas.height,
								canvas.getAnimations().length,
						  ].join()
						: "idle,0,1,0",
					// the veil the page being left receded under: lifted
					veil: getComputedStyle(document.querySelector("[data-session-recede]") ?? document.body).opacity,
					// and the cube it was bound for: not held back for it, faces and all
					held: document.querySelectorAll('[data-emerge="held"]').length,
					cube: cube ? getComputedStyle(cube).opacity : "1",
					faces: faces ? getComputedStyle(faces).opacity : "1",
				}
			})
		)
		.toEqual({
			copies: 0,
			page: "1",
			session: "1",
			notes: "1",
			title: "visible",
			overlay: "idle,0,1,0",
			veil: "0",
			held: 0,
			cube: "1",
			faces: "1",
		})
}

async function expectSession(page: Page, href: string, title: string) {
	await expect(page).toHaveURL((url) => url.pathname === href, { timeout: 30_000 })
	// two stacked copies of the name share the heading; the first is the real one
	await expect(page.locator("[data-session-title] > span").first()).toHaveText(title)
	const slug = href.split("/").filter(Boolean).pop()
	await expect(page.locator("[data-session-root]")).toHaveAttribute("data-session-slug", slug!)
}

/** React owns the link: a click is a client navigation, not the anchor's own page load. */
async function hydrated(link: Locator) {
	await expect
		.poll(() => link.evaluate((el) => Object.keys(el).some((key) => key.startsWith("__reactProps"))))
		.toBe(true)
}

/** A session row of the Explorer: its link, where to click it, and the name it shows. */
async function explorerRow(page: Page, index: number) {
	const link = page.locator('#explorer-view-panel a[href^="/sessions/"]').nth(index)
	await expect(link).toBeVisible()
	await hydrated(link)
	const href = (await link.getAttribute("href"))!
	const title = (await link.locator("[data-morph-title]").innerText()).trim()
	const box = (await link.boundingBox())!
	return { href, title, x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function homeCard(page: Page) {
	const link = page.locator('main a[href^="/sessions/"]').first()
	const heading = link.locator("[data-morph-title]")
	await hydrated(link)
	await heading.scrollIntoViewIfNeeded()
	const href = (await link.getAttribute("href"))!
	// the heading also holds the vintage for screen readers; the page title is the name alone
	const title = await heading.evaluate((el) =>
		[...el.childNodes]
			.filter((node) => node.nodeType === Node.TEXT_NODE)
			.map((node) => node.textContent)
			.join("")
			.trim()
	)
	return { link, heading, href, title }
}

test("a log card's title flies to the session title, without a view transition", async ({
	page,
}) => {
	await watch(page)
	await page.goto("/")
	const card = await homeCard(page)
	await card.heading.click()
	await expectSession(page, card.href, card.title)
	await expectSettled(page)
	await expectFlights(page)
})

test("an Explorer row's name flies to the session title, session to session", async ({ page }) => {
	await watch(page)
	await page.goto("/")
	const first = await explorerRow(page, 1)
	await page.mouse.click(first.x, first.y)
	await expectSession(page, first.href, first.title)
	await expectSettled(page)
	// past the window in which a second navigation counts as browsing
	await page.waitForTimeout(600)
	const second = await explorerRow(page, 3)
	await page.mouse.click(second.x, second.y)
	await expectSession(page, second.href, second.title)
	await expectSettled(page)
	await expectFlights(page)
})

/** A browser that starts the title's flight and never ticks it (a tab that went to sleep). */
async function stallFlights(page: Page) {
	await page.addInitScript(() => {
		const animate = Element.prototype.animate
		Element.prototype.animate = function (...args) {
			const animation = animate.apply(this, args)
			if (this.classList.contains("session-title-flight")) animation.pause()
			return animation
		}
	})
}

test("a morph whose animations never finish still lands", async ({ page }) => {
	await stallFlights(page)
	await watch(page)
	await page.goto("/")
	const row = await explorerRow(page, 2)
	await page.mouse.click(row.x, row.y)
	await expectSession(page, row.href, row.title)
	await expectSettled(page)
	await expectFlights(page)
})

test("a second click before the session arrives wins, and browses plainly", async ({ page }) => {
	await watch(page)
	await page.goto("/")
	const first = await explorerRow(page, 1)
	const second = await explorerRow(page, 3)
	await page.mouse.click(first.x, first.y)
	// raw clicks: nothing here waits for the row to become clickable again
	await page.mouse.click(second.x, second.y)
	await expectSession(page, second.href, second.title)
	await expectSettled(page)
	expect(await probe(page)).toMatchObject({ flights: 0, transitions: 0 })
})

test("a click while the title is still flying wins", async ({ page }) => {
	// held in the air, so the second click is certain to come mid-flight
	await stallFlights(page)
	await watch(page)
	await page.goto("/")
	const first = await explorerRow(page, 1)
	const second = await explorerRow(page, 3)
	await page.mouse.click(first.x, first.y)
	await expectSession(page, first.href, first.title)
	// if its title is in the air (it is, unless the session was too slow to earn one), this
	// click goes through it; either way it lands at once, on a page that has only just arrived
	await page.mouse.click(second.x, second.y)
	await expectSession(page, second.href, second.title)
	await expectSettled(page)
	expect((await probe(page)).transitions).toBe(0)
})

test("back restores the log where it was, without a morph", async ({ page }) => {
	await watch(page)
	await page.goto("/")
	const card = await homeCard(page)
	await card.heading.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }))
	const scrolled = await page.evaluate(() => window.scrollY)
	expect(scrolled).toBeGreaterThan(100)
	await card.heading.click()
	await expectSession(page, card.href, card.title)
	expect(await page.evaluate(() => window.scrollY)).toBe(0)
	await expectSettled(page)

	await page.goBack()
	await expect(page).toHaveURL((url) => url.pathname === "/", { timeout: 30_000 })
	// (as long as the URL was given: on a loaded machine the log is still rendering when it changes)
	await expect
		.poll(() => page.evaluate(() => window.scrollY), { timeout: 30_000 })
		.toBeGreaterThan(scrolled - 60)
	await expect(page.locator("main")).toHaveCSS("opacity", "1")
	// (the log coming back is no session arriving: nothing flew for it)
	await expectFlights(page)
})

test("reduced motion: nothing flies", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" })
	await watch(page)
	await page.goto("/")
	const row = await explorerRow(page, 2)
	await page.mouse.click(row.x, row.y)
	await expectSession(page, row.href, row.title)
	await expectSettled(page)
	expect(await probe(page)).toMatchObject({ flights: 0, transitions: 0 })
})

/* ---- the photo: a card's thumbnail warped into the session's cube (imageMorph.ts) ---- */

/** The first log card with a photo, its pointer already on it (which is what readies the overlay). */
async function photoCard(page: Page, { warm = true } = {}) {
	const link = page.locator('main a[href^="/sessions/"]:has([data-morph-photo] img)').first()
	const heading = link.locator("[data-morph-title]")
	await hydrated(link)
	await heading.scrollIntoViewIfNeeded()
	const href = (await link.getAttribute("href"))!
	const title = await heading.evaluate((el) =>
		[...el.childNodes]
			.filter((node) => node.nodeType === Node.TEXT_NODE)
			.map((node) => node.textContent)
			.join("")
			.trim()
	)
	await heading.hover()
	if (warm) {
		// the context and program exist, and the thumbnail has had time to become a texture
		await expect(page.locator("canvas[data-session-image-morph]")).toHaveCount(1)
		await page.waitForTimeout(400)
	}
	const depth = await link.evaluate((el) => el.querySelector("[data-morph-depth]")?.getAttribute("data-morph-depth") ?? null)
	return { link, heading, href, title, depth }
}

test("a card's photo is warped into the session's cube, and leaves nothing behind", async ({ page }) => {
	await watch(page)
	await page.goto("/")
	const card = await photoCard(page)
	await card.heading.click()
	await expectSession(page, card.href, card.title)
	await expectSettled(page)
	const { overlays, draws, landings, arrivals, transitions, clouds } = await probe(page)
	// the overlay took the thumbnail's place on the click, whatever came after
	expect(overlays).toBe(1)
	expect(draws).toBeGreaterThan(0)
	// its depth map was to hand (the card names one, and the hover fetched it): where it flew, it flew as a cloud
	expect(card.depth).toBeTruthy()
	if (landings) expect(clouds).toBeGreaterThan(0)
	expect(transitions).toBe(0)
	// and landed on the cube, if the session arrived inside the time the morph will wait
	expect(landings).toBeGreaterThanOrEqual(arrivals.filter((ms) => ms < 450).length)
	expect(landings).toBeLessThanOrEqual(1)
	await expectFlights(page)
	// nothing runs once it is over: the overlay draws no further frame
	await page.waitForTimeout(300)
	const after = (await probe(page)).draws
	await page.waitForTimeout(300)
	expect((await probe(page)).draws).toBe(after)
})

test("a photo with no depth map crosses as the warped picture", async ({ page }) => {
	await watch(page)
	await page.goto("/")
	// (before any pointer shows interest: the map is looked for when one does)
	await page.evaluate(() => {
		for (const frame of document.querySelectorAll("[data-morph-depth]")) frame.removeAttribute("data-morph-depth")
	})
	const card = await photoCard(page)
	await card.heading.click()
	await expectSession(page, card.href, card.title)
	await expectSettled(page)
	const { overlays, draws, clouds } = await probe(page)
	expect(overlays).toBe(1)
	expect(draws).toBeGreaterThan(0)
	expect(clouds).toBe(0)
})

test("a click while the photo is in the air wins", async ({ page }) => {
	await watch(page)
	await page.goto("/")
	const second = await explorerRow(page, 3)
	const card = await photoCard(page)
	await card.heading.click()
	await expectSession(page, card.href, card.title)
	// the photo is on its way across (or the session was too slow to be given one): either way
	await page.mouse.click(second.x, second.y)
	await expectSession(page, second.href, second.title)
	await expectSettled(page)
	expect(await probe(page)).toMatchObject({ transitions: 0, overlays: 1 })
})

test("a second card clicked before the first session arrives wins, with no overlay left up", async ({
	page,
}) => {
	await watch(page)
	await page.goto("/")
	const second = await explorerRow(page, 3)
	const card = await photoCard(page)
	await card.heading.click()
	await page.mouse.click(second.x, second.y)
	await expectSession(page, second.href, second.title)
	await expectSettled(page)
	expect(await probe(page)).toMatchObject({ flights: 0, transitions: 0, landings: 0 })
})

test("without WebGL a card navigates with its title's flight alone", async ({ page }) => {
	await page.addInitScript(() => {
		const getContext = HTMLCanvasElement.prototype.getContext
		HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
			return /webgl/.test(type) ? null : (getContext as (...args: unknown[]) => unknown).call(this, type, ...rest)
		} as typeof getContext
	})
	await watch(page)
	await page.goto("/")
	const card = await photoCard(page, { warm: false })
	await page.waitForTimeout(400)
	await card.heading.click()
	await expectSession(page, card.href, card.title)
	await expectSettled(page)
	await expect(page.locator("canvas[data-session-image-morph]")).toHaveCount(0)
	expect(await probe(page)).toMatchObject({ overlays: 0, draws: 0, landings: 0, transitions: 0 })
	await expectFlights(page)
})

test("a WebGL context lost in mid-air ends the photo's morph cleanly", async ({ page }) => {
	await page.addInitScript(() => {
		// lose the context a moment after the overlay comes up
		const timer = setInterval(() => {
			const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-session-image-morph]")
			if (!canvas || canvas.dataset.sessionImageMorph !== "up") return
			clearInterval(timer)
			setTimeout(() => {
				const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl")
				gl?.getExtension("WEBGL_lose_context")?.loseContext()
			}, 60)
		}, 4)
	})
	await watch(page)
	await page.goto("/")
	const card = await photoCard(page)
	await card.heading.click()
	await expectSession(page, card.href, card.title)
	await expectSettled(page)
	// the canvas went with its context; the next morph would start again from nothing
	await expect(page.locator("canvas[data-session-image-morph]")).toHaveCount(0)
	expect(await probe(page)).toMatchObject({ overlays: 1, transitions: 0 })
})

test("reduced motion: no overlay is made or drawn", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" })
	await watch(page)
	await page.goto("/")
	const card = await photoCard(page, { warm: false })
	await page.waitForTimeout(400)
	await card.heading.click()
	await expectSession(page, card.href, card.title)
	await expectSettled(page)
	await expect(page.locator("canvas[data-session-image-morph]")).toHaveCount(0)
	expect(await probe(page)).toMatchObject({ flights: 0, overlays: 0, draws: 0, landings: 0, transitions: 0 })
})

test("a face that never decodes: the photo waits briefly at the cube, then the cube arrives plainly", async ({
	page,
}) => {
	await page.addInitScript(() => {
		const decode = HTMLImageElement.prototype.decode
		HTMLImageElement.prototype.decode = function () {
			return this.closest("[data-photo-cube]") ? new Promise<void>(() => {}) : decode.call(this)
		}
	})
	await watch(page)
	await page.goto("/")
	const card = await photoCard(page)
	await card.heading.click()
	await expectSession(page, card.href, card.title)
	await expectSettled(page)
	expect(await probe(page)).toMatchObject({ overlays: 1, landings: 0, transitions: 0 })
})

test("a card without a photo keeps its title's flight, and no overlay", async ({ page }) => {
	await watch(page)
	await page.goto("/")
	const link = page.locator('main a[href^="/sessions/"]:not(:has([data-morph-photo] img))').first()
	test.skip((await link.count()) === 0, "every card in the log has a photo")
	const heading = link.locator("[data-morph-title]")
	await hydrated(link)
	await heading.scrollIntoViewIfNeeded()
	const href = (await link.getAttribute("href"))!
	await heading.hover()
	await page.waitForTimeout(300)
	await heading.click()
	await expect(page).toHaveURL((url) => url.pathname === href, { timeout: 30_000 })
	await expectSettled(page)
	expect(await probe(page)).toMatchObject({ overlays: 0, draws: 0, landings: 0, transitions: 0 })
	await expectFlights(page)
})

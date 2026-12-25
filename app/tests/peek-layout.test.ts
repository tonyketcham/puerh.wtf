import { expect, test } from "@playwright/test"

for (const height of [540, 1000]) {
	for (const reducedMotion of ["reduce", "no-preference"] as const) {
		test(`peek layout stays fixed through entry at ${height}px, ${reducedMotion}`, async ({
			page,
		}) => {
			await page.setViewportSize({ width: 1600, height })
			await page.emulateMedia({ reducedMotion })
			await page.goto("/styles/blended-sheng/")
			// a style's page opens the Styles sheet by itself (pressing an open one leaves for its page)
			await expect(page.locator("#explorer-spine-styles")).toHaveAttribute("aria-expanded", "true")
			// Observe before opening: catching only the settled card would miss the regression.
			const samples = page.evaluate(async () => {
				const frames: number[][] = []
				// long enough for a slow machine to load the card's fonts and show it: the 1.2 s
				// of samples is counted from the first frame the card is visible, and goes on until
				// there are enough of them
				const deadline = performance.now() + 15000
				let first = 0
				while (performance.now() < deadline) {
					await new Promise(requestAnimationFrame)
					const layer = document.querySelector<HTMLElement>("[data-entity-peek-layer]")
					const card = layer?.querySelector<HTMLElement>('[data-recording-key="entity-peek"]')
					if (!layer || !card || getComputedStyle(layer).visibility !== "visible") continue
					first ||= performance.now()
					const rect = layer.getBoundingClientRect()
					frames.push([
						rect.x,
						rect.y,
						rect.width,
						rect.height,
						card.clientWidth,
						card.scrollHeight,
					])
					if (performance.now() - first > 1200 && frames.length > 10) break
				}
				return frames
			})
			await page.locator('a[data-peek="style:blended-sheng"]').first().hover()
			const frames = await samples
			expect(frames.length).toBeGreaterThan(10)
			for (let dimension = 0; dimension < 6; dimension++) {
				const values = frames.map((frame) => frame[dimension])
				expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(1)
			}
		})
	}
}

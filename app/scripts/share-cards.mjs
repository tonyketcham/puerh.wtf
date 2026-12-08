#!/usr/bin/env node
/**
 * Share cards
 *
 * Photographs every card on /tests/share-cards/ (one 1200 × 630 Open Graph image per session,
 * plus the site's default) into public/og/<slug>.jpg and records them in
 * src/generated/share-cards.json, which the pages' metadata reads. The images are committed, so a
 * production build needs neither a browser nor a server: it only links to files that exist.
 *
 * The cards are real DOM (src/app/tests/share-cards), so this needs the app running. By default it
 * starts this checkout's dev server on its own ports and stops it afterwards.
 *
 *   pnpm cards                  draw the cards whose inputs changed
 *   pnpm cards --force          draw every card again
 *   pnpm cards --only a,b       just these slugs ("default" is the site's card)
 *   pnpm cards --check          draw nothing; exit 1 if any card is missing or out of date
 *   pnpm cards --url http://localhost:3000
 *                               use a server that is already running (Next allows one dev server
 *                               per checkout, so pass this while `pnpm dev` is up)
 *   pnpm cards --port 3400      port for the server it starts; Flatbread takes port + 2000
 *
 * The browser is Playwright's Chromium when it is installed (`pnpm exec playwright install
 * chromium`, as CI does), otherwise an installed Chrome, then Edge. PW_CHANNEL=chrome or
 * PW_CHANNEL=msedge picks one outright, as the test configs do.
 *
 * A card is drawn again only when what it is drawn from changed: its model (the page prints it on
 * each card), the photos it shows, the card's own source and fonts, or the settings below. Text
 * rasterises a little differently on each OS, so redrawing everything on another machine would
 * rewrite every file for no visible change; the hash is what stops that. Use --force after
 * changing something the hash can't see (shared CSS, the radar's geometry).
 */
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { chromium } from "@playwright/test"
import sharp from "sharp"

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const publicDir = path.join(appRoot, "public")
const outDir = path.join(publicDir, "og")
const manifestFile = path.join(appRoot, "src", "generated", "share-cards.json")
const cardSource = path.join(appRoot, "src", "app", "tests", "share-cards")
const ROUTE = "/tests/share-cards/"

/** The image every card becomes. Changing any of this redraws all of them. */
const RENDER = {
	width: 1200,
	height: 630,
	/** drawn at twice the size and reduced, so hairlines and Rock 3D's strokes are supersampled */
	deviceScaleFactor: 2,
	kernel: "lanczos3",
	/** photos and fine type together: full chroma keeps the print red from smearing */
	jpeg: { quality: 86, mozjpeg: true, chromaSubsampling: "4:4:4" },
}
const EXT = "jpg"
/** how long a card rests in view before it is photographed (see the loop in main) */
const SETTLE_MS = 250

/** Files besides the card's own folder whose bytes shape every card. */
const SHARED_INPUTS = [
	"static/fonts/Rock_3D/Rock3D-Regular.ttf",
	"static/fonts/Fira_Code/FiraCode-VF.woff2",
	"static/fonts/Hero_SC/hero-sc.woff2",
	"public/fonts/origins-sc.woff2",
	"public/textures/grain.webp",
]

const { values: args } = parseArgs({
	options: {
		force: { type: "boolean", default: false },
		check: { type: "boolean", default: false },
		only: { type: "string" },
		url: { type: "string" },
		port: { type: "string" },
		verbose: { type: "boolean", default: false },
	},
})

const sha256 = (...parts) => {
	const hash = createHash("sha256")
	for (const part of parts) hash.update(part).update("\0")
	return hash.digest("hex")
}

/** Text is hashed with LF endings: a Windows checkout may hold the same file with CRLF. */
const TEXT = /\.(tsx?|mjs|css|json)$/
async function fileHash(file) {
	const bytes = await readFile(file)
	return sha256(TEXT.test(file) ? bytes.toString("utf8").replace(/\r\n/g, "\n") : bytes)
}

/** One hash for everything all cards share: the card's source, the fonts and grain, RENDER. */
async function sharedHash() {
	const source = (await readdir(cardSource)).sort().map((name) => path.join(cardSource, name))
	const files = [...source, ...SHARED_INPUTS.map((rel) => path.join(appRoot, ...rel.split("/")))]
	const hashes = await Promise.all(files.map(fileHash))
	return sha256(JSON.stringify(RENDER), ...hashes)
}

// ---------------------------------------------------------------------------
// The app server
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function responds(url) {
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(120_000) })
		return res.ok
	} catch {
		return false
	}
}

/** Starts Flatbread and `next dev` the way playwright.config.ts does; resolves once the page answers. */
async function startServer(port) {
	const flatbreadPort = port + 2000
	const base = `http://localhost:${port}`
	if (await responds(base + ROUTE)) {
		throw new Error(
			`Something already answers on ${base}. Pass --url ${base} to use it (check it is this checkout's server), or --port for another port.`
		)
	}
	const log = []
	const child = spawn(
		process.execPath,
		[
			path.join(appRoot, "node_modules", "flatbread", "bin", "flatbread.js"),
			"start",
			"-p",
			String(flatbreadPort),
			"-X",
			"npx",
			`next dev --turbopack -p ${port}`,
		],
		{
			cwd: appRoot,
			env: { ...process.env, FLATBREAD_URL: `http://localhost:${flatbreadPort}/graphql` },
			stdio: ["ignore", "pipe", "pipe"],
			// its own process group, so stopping it takes Flatbread's children (next dev) with it
			detached: process.platform !== "win32",
			windowsHide: true,
		}
	)
	const keep = (chunk) => {
		log.push(chunk.toString())
		if (args.verbose) process.stdout.write(chunk)
	}
	child.stdout.on("data", keep)
	child.stderr.on("data", keep)
	let exited = false
	child.on("exit", () => (exited = true))

	const stop = () =>
		new Promise((resolve) => {
			if (exited || child.pid == null) return resolve()
			child.once("exit", () => resolve())
			if (process.platform === "win32") {
				// no process groups here: taskkill walks the tree
				spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on(
					"error",
					() => child.kill()
				)
			} else {
				try {
					process.kill(-child.pid, "SIGTERM")
				} catch {
					child.kill()
				}
			}
			setTimeout(resolve, 5000).unref()
		})

	const deadline = Date.now() + 240_000
	while (Date.now() < deadline) {
		if (exited) break
		if (await responds(base + ROUTE)) return { base, stop }
		await sleep(750)
	}
	await stop()
	throw new Error(
		`The dev server did not come up on ${base}.\n` +
			`If \`pnpm dev\` is already running in this checkout, pass --url with its address instead.\n` +
			log.join("").split(/\r?\n/).slice(-15).join("\n")
	)
}

// ---------------------------------------------------------------------------
// The browser
// ---------------------------------------------------------------------------

/**
 * Playwright's own Chromium when it is installed (CI, and any machine that ran
 * `playwright install chromium`), otherwise an installed Chrome, then Edge. PW_CHANNEL names one
 * outright and is not second-guessed.
 */
/** Software rasterisation in sRGB with unhinted greyscale type: the same pixels run after run. */
const BROWSER_ARGS = [
	"--disable-gpu",
	"--force-color-profile=srgb",
	"--font-render-hinting=none",
	"--disable-lcd-text",
	"--hide-scrollbars",
]

async function launchBrowser() {
	if (process.env.PW_CHANNEL) return chromium.launch({ channel: process.env.PW_CHANNEL, args: BROWSER_ARGS })
	const tried = []
	for (const channel of [undefined, "chrome", "msedge"]) {
		try {
			const browser = await chromium.launch({ ...(channel ? { channel } : {}), args: BROWSER_ARGS })
			if (args.verbose) console.log(`  browser: ${channel ?? "bundled chromium"} ${browser.version()}`)
			return browser
		} catch (error) {
			tried.push(`${channel ?? "bundled chromium"}: ${String(error.message).split("\n")[0]}`)
		}
	}
	throw new Error(
		`No Chromium to draw with. Run \`pnpm exec playwright install chromium\`, or set PW_CHANNEL.\n  ${tried.join("\n  ")}`
	)
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

/** Styles for the photograph only: nothing moves, and nothing of the dev tooling is in frame. */
const FREEZE = `
	*, *::before, *::after {
		animation: none !important;
		transition: none !important;
		caret-color: transparent !important;
		scroll-behavior: auto !important;
	}
	nextjs-portal { display: none !important; }
	[data-share-cards]::-webkit-scrollbar { display: none; }
`

/**
 * Text on a card that the site's own faces could not set, so the machine's fonts stepped in: a
 * glyph Rock 3D or Fira Code lacks, hanzi outside the subsets. Such a card would look different
 * on every OS, so it is an error, not a warning. Asks Chromium which fonts it actually used.
 */
async function systemFontText(page) {
	const cdp = await page.context().newCDPSession(page)
	await cdp.send("DOM.enable")
	await cdp.send("CSS.enable")
	const { root } = await cdp.send("DOM.getDocument", { depth: 0 })
	const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
		nodeId: root.nodeId,
		selector: "[data-share-card], [data-share-card] *",
	})
	const found = []
	for (const nodeId of nodeIds) {
		const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId })
		const system = fonts.filter((font) => !font.isCustomFont)
		if (!system.length) continue
		const { object } = await cdp.send("DOM.resolveNode", { nodeId })
		const { result } = await cdp.send("Runtime.callFunctionOn", {
			objectId: object.objectId,
			returnByValue: true,
			functionDeclaration: `function () {
				const own = [...this.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim()
				return own && { card: this.closest("[data-share-card]").getAttribute("data-share-card"), text: own.slice(0, 60) }
			}`,
		})
		if (result.value) {
			found.push(`${result.value.card}: "${result.value.text}" fell back to ${system.map((font) => font.familyName).join(", ")}`)
		}
	}
	await cdp.detach()
	return found
}

async function openCards(browser, base) {
	const context = await browser.newContext({
		// roomier than a card, so each one is photographed whole without resizing the viewport
		viewport: { width: RENDER.width + 80, height: RENDER.height + 90 },
		deviceScaleFactor: RENDER.deviceScaleFactor,
		reducedMotion: "reduce",
		colorScheme: "dark",
		locale: "en-US",
		timezoneId: "UTC",
	})
	const page = await context.newPage()
	const failed = []
	page.on("requestfailed", (request) => failed.push(`${request.url()} (${request.failure()?.errorText})`))
	page.on("response", (response) => {
		if (response.status() >= 400) failed.push(`${response.url()} (HTTP ${response.status()})`)
	})

	await page.goto(base + ROUTE, { waitUntil: "load", timeout: 240_000 })
	await page.addStyleTag({ content: FREEZE })
	await page.waitForSelector("[data-share-card]", { timeout: 60_000 })

	// fonts in, every title fitted (FitTitle), every photo decoded
	await page.waitForFunction(() => !document.querySelector('[data-share-card] [data-fit="pending"]'), null, {
		timeout: 120_000,
	})
	const problems = await page.evaluate(async () => {
		const issues = []
		await document.fonts.ready
		for (const face of document.fonts) if (face.status === "error") issues.push(`font failed to load: ${face.family}`)
		const images = [...document.querySelectorAll("[data-share-card] img")]
		await Promise.all(
			images.map(async (img) => {
				try {
					await img.decode()
				} catch {}
				if (!img.complete || img.naturalWidth === 0) issues.push(`image failed to load: ${img.getAttribute("src")}`)
			})
		)
		// two frames, so the last layout (fitted titles) has been painted
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
		await document.fonts.ready
		return issues
	})
	const fontFailures = failed.filter((entry) => /\.(woff2?|ttf|otf)\b/.test(entry))
	const fallbacks = await systemFontText(page)
	if (problems.length || fontFailures.length || fallbacks.length) {
		throw new Error(["The cards are not ready to photograph:", ...problems, ...fontFailures, ...fallbacks].join("\n  "))
	}

	const cards = await page.evaluate(() =>
		[...document.querySelectorAll("[data-share-card]")].map((card) => {
			const box = card.getBoundingClientRect()
			const title = card.querySelector("[data-fit]")
			return {
				slug: card.getAttribute("data-share-card"),
				inputs: card.getAttribute("data-card-inputs") ?? "",
				images: [...card.querySelectorAll("img")].map((img) => img.getAttribute("src") ?? ""),
				width: box.width,
				height: box.height,
				// what FitTitle settled on: the title's size, its floor, and how far the sheet yielded
				titleSize: Number(title?.getAttribute("data-fit-size")),
				titleFloor: Number(title?.getAttribute("data-fit-floor")),
				yielded: Number(card.getAttribute("data-yield") ?? 0),
			}
		})
	)
	// The tea's name is the point of the card. FitTitle gives up everything else first; a title
	// still under its floor after that means the layout needs attention, not a quieter card.
	const small = cards.filter((card) => card.titleSize < card.titleFloor)
	if (small.length) {
		throw new Error(
			["A title would be set under its floor:", ...small.map((c) => `${c.slug}: ${c.titleSize} px, floor ${c.titleFloor} px`)].join("\n  ")
		)
	}
	return { page, cards }
}

// ---------------------------------------------------------------------------

async function readManifest() {
	try {
		return JSON.parse(await readFile(manifestFile, "utf8"))
	} catch {
		return { cards: {} }
	}
}

const exists = (file) =>
	stat(file).then(
		(s) => s.isFile(),
		() => false
	)

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`

async function main() {
	const only = args.only ? new Set(args.only.split(",").map((slug) => slug.trim()).filter(Boolean)) : null
	const shared = await sharedHash()
	const previous = await readManifest()

	// the browser first: finding there is none should not cost a server start
	const browser = await launchBrowser()
	let server = { stop: async () => {} }
	let stale = 0
	try {
		server = args.url
			? { base: args.url.replace(/\/+$/, ""), stop: async () => {} }
			: await startServer(Number(args.port || process.env.CARDS_PORT || 3400))
		const { page, cards } = await openCards(browser, server.base)
		if (!cards.length) throw new Error(`${ROUTE} has no cards. Is this a dev server (or a PUERH_TEST_FIXTURES=1 build)?`)
		const slugs = cards.map((card) => card.slug)
		const bad = slugs.filter((slug) => !/^[a-z0-9][a-z0-9-]*$/.test(slug))
		if (bad.length) throw new Error(`Card slugs must be plain file names: ${bad.join(", ")}`)
		if (new Set(slugs).size !== slugs.length) throw new Error("Two cards share a slug")
		for (const slug of only ?? []) if (!slugs.includes(slug)) throw new Error(`No card "${slug}" on the page`)

		// a photo's own bytes are part of what a card is drawn from
		const photoHashes = new Map()
		const photoHash = async (src) => {
			if (!photoHashes.has(src)) {
				const file = path.join(publicDir, ...decodeURIComponent(new URL(src, "http://x").pathname).split("/"))
				photoHashes.set(src, await fileHash(file))
			}
			return photoHashes.get(src)
		}

		const manifest = { width: RENDER.width, height: RENDER.height, cards: {} }
		const drawn = []
		await mkdir(outDir, { recursive: true })

		for (const card of [...cards].sort((a, b) => (a.slug < b.slug ? -1 : 1))) {
			if (card.width !== RENDER.width || card.height !== RENDER.height) {
				throw new Error(`${card.slug}: laid out at ${card.width} × ${card.height}, not ${RENDER.width} × ${RENDER.height}`)
			}
			const hash = sha256(shared, card.inputs, ...(await Promise.all(card.images.map(photoHash)))).slice(0, 16)
			const file = path.join(outDir, `${card.slug}.${EXT}`)
			const current = previous.cards?.[card.slug]?.hash === hash && (await exists(file))
			const wanted = only ? only.has(card.slug) : args.force || !current

			if (!wanted || args.check) {
				if (!current) {
					stale++
					if (args.check) console.log(`  stale  ${card.slug}`)
				}
				// keep what is on disk: its old hash if it has one, so a later run still sees it as stale
				const kept = current ? hash : previous.cards?.[card.slug]?.hash
				if (kept && (await exists(file))) manifest.cards[card.slug] = { hash: kept }
				continue
			}

			// Bring the card into view and let it settle before the shutter: Chromium draws photos
			// with a quick, coarse scaler while the page scrolls and redraws them properly a moment
			// later, and which of the two a screenshot caught used to vary from run to run.
			const locator = page.locator(`[data-share-card="${card.slug}"]`)
			await locator.scrollIntoViewIfNeeded()
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
			await page.waitForTimeout(SETTLE_MS)
			const png = await locator.screenshot({ type: "png", animations: "disabled", caret: "hide", scale: "device" })
			const jpeg = await sharp(png)
				.resize(RENDER.width, RENDER.height, { kernel: RENDER.kernel, fit: "fill" })
				.flatten({ background: "#121012" })
				.jpeg(RENDER.jpeg)
				.toBuffer()
			const meta = await sharp(jpeg).metadata()
			if (meta.width !== RENDER.width || meta.height !== RENDER.height) {
				throw new Error(`${card.slug}: encoded at ${meta.width} × ${meta.height}`)
			}
			await writeFile(file, jpeg)
			manifest.cards[card.slug] = { hash }
			drawn.push({ slug: card.slug, bytes: jpeg.length })
			if (args.verbose) {
				console.log(`  drew   ${card.slug}  ${kb(jpeg.length)}  title ${card.titleSize} px${card.yielded ? `, yielded ${card.yielded}` : ""}`)
			}
		}

		if (args.check) {
			console.log(stale ? `share cards: ${stale} of ${cards.length} out of date. Run \`pnpm cards\`.` : `share cards: all ${cards.length} up to date`)
			// set here: this return skips everything after the finally below
			if (stale) process.exitCode = 1
			return
		}

		// cards of sessions that no longer exist
		const removed = []
		for (const name of (await readdir(outDir)).sort()) {
			if (!name.endsWith(`.${EXT}`) || slugs.includes(name.slice(0, -EXT.length - 1))) continue
			await rm(path.join(outDir, name))
			removed.push(name)
		}

		const sorted = Object.fromEntries(Object.entries(manifest.cards).sort(([a], [b]) => (a < b ? -1 : 1)))
		const json = JSON.stringify({ ...manifest, cards: sorted }, null, "\t") + "\n"
		const before = await readFile(manifestFile, "utf8").catch(() => "")
		if (before.replace(/\r\n/g, "\n") !== json) await writeFile(manifestFile, json)

		const sizes = await Promise.all(
			Object.keys(sorted).map(async (slug) => ({ slug, bytes: (await stat(path.join(outDir, `${slug}.${EXT}`))).size }))
		)
		const total = sizes.reduce((sum, s) => sum + s.bytes, 0)
		const largest = sizes.reduce((a, b) => (b.bytes > a.bytes ? b : a), sizes[0])
		console.log(
			// `stale` here counts cards --only left out that are out of date; a full run draws them all
			`share cards: ${drawn.length} drawn, ${cards.length - drawn.length - stale} unchanged` +
				(removed.length ? `, ${removed.length} removed` : "") +
				(stale ? `, ${stale} still out of date` : "") +
				` → ${path.relative(appRoot, outDir)}${path.sep}`
		)
		console.log(
			`             ${sizes.length} files, ${kb(total)} in all, ${kb(total / sizes.length)} on average, largest ${largest.slug} at ${kb(largest.bytes)}`
		)
	} finally {
		await browser.close()
		await server.stop()
	}
}

main().catch((error) => {
	console.error(error.message || error)
	process.exit(1)
})

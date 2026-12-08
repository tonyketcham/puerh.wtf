#!/usr/bin/env node
/**
 * Depth maps
 *
 * For every tasting in content/tastings, estimate how far each part of its first photo was from
 * the camera, and write that as a small greyscale image to public/depth/. The first photo is the
 * one a log card shows and the one on the front of the session's photo cube; the morph between
 * the two (src/lib/components/session/imageMorph.ts) stands the photo up as a cloud of points
 * by this depth while it crosses the page.
 *
 * The estimate is Depth Anything 3 (DA3-SMALL, Apache-2.0), run locally through ONNX Runtime
 * from the ONNX export at huggingface.co/onnx-community/depth-anything-v3-small. Its two files
 * (about 105 MB) are fetched once, checked against the hashes below and kept in
 * node_modules/.cache/depth-anything-3: only this script needs them, and only when a photo is
 * new or has changed. A build needs neither the model nor the network: the maps are committed,
 * and src/generated/depth-maps.json says which photo each belongs to.
 *
 * A map is the photo's nearness, white nearest: the model's depth as disparity (1 / depth), so
 * the near range keeps its relief, stretched between its 1st and 99th percentiles.
 *
 * Usage: pnpm depth             (make the maps that are missing or out of date)
 *        pnpm depth --force     (make them all again)
 *        pnpm depth --only x    (only photos whose path contains x)
 *        pnpm depth --check     (make nothing; exit 1 if any map is missing or out of date)
 *        pnpm depth --verbose   (log every photo, not only the ones made)
 */
import { createHash } from "node:crypto"
import { mkdir, readdir, readFile, rm, stat, writeFile, rename } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"

const here = path.dirname(fileURLToPath(import.meta.url))
const appRoot = path.resolve(here, "..")
const tastingsDir = path.join(appRoot, "content", "tastings")
const outDir = path.join(appRoot, "public", "depth")
const manifestFile = path.join(appRoot, "src", "generated", "depth-maps.json")
const cacheDir = path.join(appRoot, "node_modules", ".cache", "depth-anything-3")
/** Static image roots, in lookup order. Frontmatter paths look like /images/uploads/x.jpeg */
const imageRoots = [path.join(appRoot, "public"), path.join(appRoot, "static")]

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null
const check = flag("--check")
const force = flag("--force")
const verbose = flag("--verbose")

/** The model, pinned: a revision of the export, and each file's size and SHA-256. */
const MODEL = {
	name: "depth-anything-v3-small",
	base: "https://huggingface.co/onnx-community/depth-anything-v3-small/resolve/0b6a7f3bf5595f9950b91389e0da3a0de130324c/onnx/",
	files: [
		{ name: "model.onnx", bytes: 640691, sha256: "396008798244a074297fd88e450433b1357fc687f534939375c804ded86e7b2a" },
		{ name: "model.onnx_data", bytes: 104702464, sha256: "802bb24741e67f5bb2b369fc64d40afe11439cc895d676d658d65cfb75c9860f" },
	],
}
/** The photo's longer side as the model sees it (px; each side is then a multiple of its 14px patch). */
const MODEL_SIDE = 504
const PATCH = 14
/** ImageNet's mean and deviation, which the model's input is normalised by */
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]
/** The map's longer side (px), and its WebP quality: it is smooth, and read as a displacement, not looked at */
const MAP_SIDE = 256
const MAP_QUALITY = 80
/** Any change to how a map is made (the constants above, the encoding) must change this, so every map is made again. */
const RECIPE = `${MODEL.name}@${MODEL_SIDE}/disparity-p1-p99/webp${MAP_SIDE}q${MAP_QUALITY}/1`

// ---------------------------------------------------------------------------
// Frontmatter (tiny purpose-built parser: we only need the first of `images`)
// ---------------------------------------------------------------------------

function unquote(value) {
	const v = value.trim()
	if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1)
	return v
}

function firstImage(markdown) {
	const fm = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/)
	if (!fm) return null
	const lines = fm[1].split(/\r?\n/)
	const start = lines.findIndex((l) => /^images:\s*$/.test(l))
	if (start === -1) return null
	let seen = false
	for (let i = start + 1; i < lines.length; i++) {
		const line = lines[i]
		if (/^\S/.test(line)) break // next top-level key
		const item = line.match(/^\s*-\s+(\w+):\s*(.*)$/)
		if (item && seen) break // the second image
		if (item) seen = true
		const pair = item ?? line.match(/^\s+(\w+):\s*(.*)$/)
		if (pair && pair[1] === "image") return unquote(pair[2]) || null
	}
	return null
}

async function exists(file) {
	try {
		await stat(file)
		return true
	} catch {
		return false
	}
}

async function resolveImage(imagePath) {
	if (/^https?:\/\//i.test(imagePath)) return null
	for (const root of imageRoots) {
		const file = path.join(root, ...imagePath.split("/").filter(Boolean))
		if (await exists(file)) return file
	}
	return null
}

/** The map's file name: the photo's own, and a few characters of its path's hash (two folders may hold one name). */
function mapName(imagePath) {
	const base = path.posix.basename(imagePath).replace(/\.[^.]+$/, "")
	const safe = base.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 60)
	return `${safe}.${createHash("sha256").update(imagePath).digest("hex").slice(0, 6)}.webp`
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

async function sha256Of(file) {
	return createHash("sha256").update(await readFile(file)).digest("hex")
}

/** The model's files in the cache, fetched if they are not there (or not what they should be). */
async function modelFile() {
	await mkdir(cacheDir, { recursive: true })
	for (const part of MODEL.files) {
		const file = path.join(cacheDir, part.name)
		if ((await exists(file)) && (await stat(file)).size === part.bytes && (await sha256Of(file)) === part.sha256) continue
		console.log(`depth maps: fetching ${part.name} (${(part.bytes / 1e6).toFixed(1)} MB) from ${new URL(MODEL.base).host}`)
		const response = await fetch(MODEL.base + part.name)
		if (!response.ok) throw new Error(`could not fetch ${part.name}: ${response.status} ${response.statusText}`)
		const bytes = Buffer.from(await response.arrayBuffer())
		const hash = createHash("sha256").update(bytes).digest("hex")
		if (bytes.length !== part.bytes || hash !== part.sha256)
			throw new Error(`${part.name} is not the file this script was written for (${bytes.length} bytes, sha256 ${hash})`)
		// written beside it and moved into place, so a run that is stopped leaves no half a file
		await writeFile(file + ".part", bytes)
		await rename(file + ".part", file)
	}
	return path.join(cacheDir, MODEL.files[0].name)
}

let session = null
async function loadModel() {
	if (session) return session
	let ort
	try {
		ort = await import("onnxruntime-node")
	} catch {
		throw new Error("onnxruntime-node is not installed: run `pnpm install` in app/ (it is a dev dependency)")
	}
	session = { ort, run: await ort.InferenceSession.create(await modelFile()) }
	return session
}

/** The photo's nearness, 0..255 (white nearest), at the model's own size. */
async function estimate(file) {
	const { ort, run } = await loadModel()
	// as it is shown: turned upright by its EXIF orientation
	const upright = sharp(file).rotate()
	const meta = await sharp(file).metadata()
	const turned = (meta.orientation ?? 1) >= 5
	const width = turned ? meta.height : meta.width
	const height = turned ? meta.width : meta.height
	const scale = MODEL_SIDE / Math.max(width, height)
	const w = Math.max(PATCH, Math.round((width * scale) / PATCH) * PATCH)
	const h = Math.max(PATCH, Math.round((height * scale) / PATCH) * PATCH)
	const rgb = await upright.resize(w, h, { fit: "fill", kernel: "lanczos3" }).removeAlpha().toColourspace("srgb").raw().toBuffer()
	const input = new Float32Array(3 * w * h)
	for (let i = 0; i < w * h; i++)
		for (let c = 0; c < 3; c++) input[c * w * h + i] = (rgb[i * 3 + c] / 255 - MEAN[c]) / STD[c]
	const out = await run.run({ pixel_values: new ort.Tensor("float32", input, [1, 1, 3, h, w]) })
	const depth = out.predicted_depth
	const [, , dh, dw] = depth.dims
	const disparity = Float32Array.from(depth.data, (d) => 1 / Math.max(d, 1e-6))
	const sorted = Float32Array.from(disparity).sort()
	const far = sorted[Math.floor(sorted.length * 0.01)]
	const near = sorted[Math.floor(sorted.length * 0.99)]
	const grey = Buffer.alloc(dw * dh)
	for (let i = 0; i < dw * dh; i++)
		grey[i] = Math.round(255 * Math.min(1, Math.max(0, (disparity[i] - far) / Math.max(near - far, 1e-9))))
	return { grey, dw, dh, width, height }
}

// ---------------------------------------------------------------------------

async function main() {
	const files = (await readdir(tastingsDir)).filter((f) => f.endsWith(".md")).sort()
	/** photo path (as the content writes it) → the file it is */
	const photos = new Map()
	let remote = 0
	let missing = 0
	for (const name of files) {
		const image = firstImage(await readFile(path.join(tastingsDir, name), "utf8"))
		if (!image || photos.has(image)) continue
		if (only && !image.includes(only)) continue
		const file = await resolveImage(image)
		if (!file) {
			if (/^https?:\/\//i.test(image)) remote++
			else {
				missing++
				console.warn(`depth maps: ${name}: ${image} is not in public/ or static/`)
			}
			continue
		}
		photos.set(image, file)
	}

	let manifest = { recipe: RECIPE, maps: {} }
	try {
		const read = JSON.parse(await readFile(manifestFile, "utf8"))
		if (read && typeof read.maps === "object") manifest = { recipe: read.recipe, maps: read.maps }
	} catch {
		// no manifest yet
	}
	const stale = manifest.recipe !== RECIPE

	const next = {}
	let made = 0
	let kept = 0
	const wanting = []
	for (const [image, file] of photos) {
		const hash = createHash("sha256").update(await readFile(file)).digest("hex").slice(0, 16)
		const had = manifest.maps[image]
		const target = `/depth/${mapName(image)}`
		const current =
			!force && !stale && had && had.hash === hash && had.file === target && (await exists(path.join(appRoot, "public", ...target.split("/").filter(Boolean))))
		if (current) {
			next[image] = had
			kept++
			if (verbose) console.log(`  kept  ${image}`)
			continue
		}
		if (check) {
			wanting.push(image)
			continue
		}
		const started = performance.now()
		const { grey, dw, dh, width, height } = await estimate(file)
		const mw = width >= height ? MAP_SIDE : Math.max(1, Math.round((MAP_SIDE * width) / height))
		const mh = width >= height ? Math.max(1, Math.round((MAP_SIDE * height) / width)) : MAP_SIDE
		await mkdir(outDir, { recursive: true })
		await sharp(grey, { raw: { width: dw, height: dh, channels: 1 } })
			.resize(mw, mh, { fit: "fill", kernel: "cubic" })
			.webp({ quality: MAP_QUALITY, effort: 6 })
			.toFile(path.join(outDir, mapName(image)))
		next[image] = { file: target, hash, width: mw, height: mh }
		made++
		console.log(`  made  ${image} → ${target} (${mw}x${mh}, ${Math.round(performance.now() - started)}ms)`)
	}

	if (check) {
		if (wanting.length || stale) {
			console.error(
				`depth maps: ${stale ? "the recipe has changed; " : ""}${wanting.length} out of date (run \`pnpm depth\`)` +
					wanting.slice(0, 12).map((image) => `\n  ${image}`).join("")
			)
			process.exit(1)
		}
		console.log(`depth maps: all ${kept} up to date`)
		return
	}

	// (a run for some photos only leaves the others' entries, and their maps, as they were)
	const maps = only ? { ...manifest.maps, ...next } : next
	const sortedMaps = Object.fromEntries(Object.entries(maps).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
	await mkdir(path.dirname(manifestFile), { recursive: true })
	await writeFile(manifestFile, JSON.stringify({ recipe: RECIPE, maps: sortedMaps }, null, "\t") + "\n")

	// maps no photo claims any more
	let removed = 0
	if (!only && (await exists(outDir))) {
		const wanted = new Set(Object.values(sortedMaps).map((m) => path.posix.basename(m.file)))
		for (const name of await readdir(outDir))
			if (name.endsWith(".webp") && !wanted.has(name)) {
				await rm(path.join(outDir, name))
				removed++
			}
	}
	console.log(
		`depth maps: ${made} made, ${kept} kept${removed ? `, ${removed} removed` : ""}` +
			`${remote ? `, ${remote} remote photos skipped` : ""}${missing ? `, ${missing} photos not found` : ""}`
	)
}

main().catch((error) => {
	console.error(`depth maps: ${error.message}`)
	process.exit(1)
})

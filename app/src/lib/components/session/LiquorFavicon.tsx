"use client"

import { useEffect } from "react"
import { getLiquorColor } from "@/lib/liquor"

/** The inside of the mark in app/icon.png (the logo's dot, seen as a cup), in its 256px square. */
const CUP: [number, number][] = [
	[60, 98],
	[72, 70],
	[90, 62],
	[125, 64],
	[160, 76],
	[190, 92],
	[197, 118],
	[182, 152],
	[150, 166],
	[108, 156],
	[74, 130],
]

/**
 * The tab's icon is the dot of the logo. On a session whose liquor was measured from its photo,
 * the dot fills with that tea, so a row of open tabs is a row of poured cups. Unmeasured sessions
 * keep it empty. The filled icon is a second link, swapped in and out: Next owns the original.
 */
export default function LiquorFavicon({ slug }: { slug: string }) {
	useEffect(() => {
		const liquor = getLiquorColor(slug)
		const base = document.querySelector<HTMLLinkElement>("link[rel~=icon]:not([data-liquor])")
		if (!liquor.measured || !base) return
		let link: HTMLLinkElement | null = null
		let left = false
		const mark = new Image()
		mark.onload = () => {
			const canvas = document.createElement("canvas")
			canvas.width = canvas.height = 64
			const ctx = canvas.getContext("2d")
			if (left || !ctx) return
			ctx.scale(64 / 256, 64 / 256)
			ctx.fillStyle = liquor.hex
			ctx.beginPath()
			for (const [x, y] of CUP) ctx.lineTo(x, y)
			ctx.fill()
			// the mark is white on near-black: lightened over the tea, only its line covers it
			ctx.globalCompositeOperation = "lighten"
			ctx.drawImage(mark, 0, 0, 256, 256)
			link = document.createElement("link")
			link.rel = "icon"
			link.type = "image/png"
			link.dataset.liquor = ""
			link.href = canvas.toDataURL("image/png")
			document.head.append(link)
		}
		mark.src = base.href
		return () => {
			left = true
			link?.remove()
		}
	}, [slug])
	return null
}

"use client"

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react"

/** How many steps a sheet can yield, 0 included, so the title stays at or above its floor (share-card.css). */
const YIELD_LEVELS = 7

/**
 * Sets a card's title at the largest whole-pixel size at which its column still fits: titles run
 * from "Yiwu" to "Imperial Grade Laoshan Green from Shandong", and Rock 3D's widths can't be
 * guessed from a character count. The column is the nearest `[data-fit-column]`: a fixed-height
 * flex column that hides overflow, so "fits" is simply "the column doesn't scroll and no word
 * pokes out of the title".
 *
 * The title is the point of the card, so it has a `floor`. When the best size is under it, the
 * rest of the sheet yields, one step at a time, until the title clears the floor: the nearest
 * `[data-yield]` ancestor is stepped from 0 up (narrower hanzi, a smaller figure, no hanzi, a
 * shorter excerpt, no excerpt; the steps are CSS, see share-card.css). If nothing clears it, the
 * largest size found stands and scripts/share-cards.mjs refuses the card.
 *
 * Waits for the fonts, then marks itself `data-fit="done"` with the size and floor, which the
 * script waits for before it photographs anything.
 */
export default function FitTitle({
	children,
	min = 50,
	max = 150,
	floor = min,
	className,
	style,
}: {
	children: ReactNode
	min?: number
	max?: number
	/** the smallest size the title may be set at before the label starts giving things up */
	floor?: number
	className?: string
	style?: CSSProperties
}) {
	const ref = useRef<HTMLHeadingElement>(null)

	useLayoutEffect(() => {
		const el = ref.current
		const column = el?.closest<HTMLElement>("[data-fit-column]")
		if (!el || !column) return
		const label = el.closest<HTMLElement>("[data-yield]")
		let cancelled = false

		const fits = (size: number) => {
			el.style.fontSize = `${size}px`
			return column.scrollHeight <= column.clientHeight && el.scrollWidth <= el.clientWidth
		}
		// Top down, not a bisection: fitting isn't monotonic. A size too wide for two lines can be
		// too tall for three, while a larger one fits again once a line is given up elsewhere.
		const largest = () => {
			for (let size = max; size > min; size--) if (fits(size)) return size
			return min
		}

		// ask for every face the column sets, rather than trusting that layout already has
		// (a face that fails still gets a fitted title; the script reports failed faces itself)
		const faces = [column, ...column.querySelectorAll<HTMLElement>("*")].map((node) =>
			document.fonts.load(getComputedStyle(node).font, node.textContent ?? "")
		)
		Promise.allSettled(faces)
			.then(() => document.fonts.ready)
			.then(() => {
				if (cancelled) return
				let best = { size: 0, level: 0 }
				for (let level = 0; level < (label ? YIELD_LEVELS : 1); level++) {
					if (label) label.dataset.yield = String(level)
					const size = largest()
					if (size > best.size) best = { size, level }
					if (size >= floor) break
				}
				if (label) label.dataset.yield = String(best.level)
				el.style.fontSize = `${best.size}px`
				el.dataset.fitSize = String(best.size)
				el.dataset.fitFloor = String(floor)
				el.dataset.fit = "done"
			})
		return () => {
			cancelled = true
		}
	}, [children, min, max, floor])

	return (
		<h1 ref={ref} data-fit="pending" className={className} style={{ fontSize: min, ...style }}>
			{children}
		</h1>
	)
}

"use client"

import Link from "next/link"
import { useEffect, type ComponentProps, type SyntheticEvent } from "react"
import { readySessionMorph, useSessionMorphClick } from "@/lib/components/entity/page/viewTransition"
import { warmImageMorph } from "./imageMorph"

/** Marks the name inside a session link that grows into the page's title, */
const MORPH_TITLE = "[data-morph-title]"
/** and the frame of the photo that is warped into the page's cube. */
const MORPH_PHOTO = "[data-morph-photo]"

/**
 * A pointer (or focus) has shown interest in this card: have the page ready to recede and the
 * photo's texture ready to warp, so that the click itself has nothing to prepare.
 */
const warm = (e: SyntheticEvent<HTMLElement>) => {
	readySessionMorph()
	warmImageMorph(e.currentTarget.querySelector<HTMLImageElement>(`${MORPH_PHOTO} img`))
}

/**
 * A link into a session whose name ([data-morph-title] inside it, else the link itself) grows
 * into the page's Rock 3D title, and whose photo ([data-morph-photo], if it has one) is warped
 * into the page's photo cube. The link still navigates by itself, on the click (see
 * morphIntoSession); this only lets server components like SessionCard carry the handlers.
 */
export default function SessionLink({
	slug,
	href,
	onClick,
	onPointerEnter,
	onPointerDown,
	onFocus,
	...props
}: Omit<ComponentProps<typeof Link>, "href"> & { slug: string; href: string }) {
	const morph = useSessionMorphClick(slug, href, MORPH_TITLE, MORPH_PHOTO)
	// the photo's morph needs a WebGL context and a program: made once, when the page is idle
	useEffect(() => warmImageMorph(), [])
	return (
		<Link
			{...props}
			href={href}
			onPointerEnter={(e) => {
				onPointerEnter?.(e)
				warm(e)
			}}
			onPointerDown={(e) => {
				onPointerDown?.(e)
				warm(e)
			}}
			onFocus={(e) => {
				onFocus?.(e)
				warm(e)
			}}
			onClick={(e) => {
				onClick?.(e)
				morph(e)
			}}
		/>
	)
}

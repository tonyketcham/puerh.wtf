"use client"

import { useState } from "react"
import ResponsiveImage from "@/lib/components/ResponsiveImage"
import { cn } from "@/lib/utils/cn"

/** A vendor's logo on a hairline ring, or its initial when there's none (or its URL is dead). */
export default function VendorMark({
	src,
	title,
	sizes,
	className,
}: {
	src?: string | null
	title: string
	/** the drawn width, for the image request */
	sizes: string
	/** the ring's size and the initial's type size */
	className?: string
}) {
	const [failed, setFailed] = useState<string | null>(null)
	// a wide wordmark cropped to a circle loses its ends: fit it instead, on a dark mount
	const [wide, setWide] = useState<boolean | null>(null)
	const show = !!src && failed !== src
	const measure = (img: HTMLImageElement | null) => {
		if (img?.naturalWidth) setWide(img.naturalWidth / img.naturalHeight > 1.25)
	}
	return (
		<span
			aria-hidden
			className={cn(
				"grid overflow-hidden rounded-full place-items-center shrink-0 ring-1 ring-white/15 bg-white/[0.04] leading-none text-white/70",
				wide && "bg-black",
				className
			)}
		>
			{show ? (
				<ResponsiveImage
					sizes={sizes}
					src={src}
					alt=""
					loading="lazy"
					ref={measure}
					onLoad={(e) => measure(e.currentTarget)}
					onError={() => setFailed(src)}
					// unseen until it is measured, or a wordmark flashes cropped before it is fitted
					className={cn("w-full h-full", wide === null && "opacity-0", wide ? "object-contain p-[10%]" : "object-cover")}
				/>
			) : (
				title.trim()[0]?.toUpperCase()
			)}
		</span>
	)
}

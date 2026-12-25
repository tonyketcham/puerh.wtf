"use client"

import Link from "next/link"
import localFont from "next/font/local"
import type { ReactNode } from "react"
import { motion, useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils/cn"
import TeawareDrawing, { type DrawnVessel } from "../teaware-drawing/TeawareDrawing"

/** 普洱茶記 only: a 1.4 KB subset of Noto Sans SC (scripts/hero-font.mjs) */
const heroSc = localFont({
	src: "../../../../static/fonts/Hero_SC/hero-sc.woff2",
	weight: "600",
	display: "block",
})

const EASE = [0.22, 1, 0.36, 1] as const

export interface HeroStats {
	sessions: number
	/** year of the first logged session */
	since: number | null
	/** production year of the oldest leaf */
	oldest: number | null
	origins: number
	vendors: number
}

/**
 * The home page's masthead: the wrapper's title column in print red, the name stepping out past
 * it, what the log is for and what it holds in two sentences whose nouns are the way in, and a
 * turning drawing of the pots. It stays short on purpose. The latest tea is what people came
 * for, and it should be on screen before they scroll.
 */
export default function Hero({ vessels, stats }: { vessels: DrawnVessel[]; stats: HeroStats }) {
	const reduce = useReducedMotion() ?? false
	const enter = (delay: number, y = 10) =>
		reduce
			? {
					// the same start as the server drew, or the offset it left behind is never cleared
					initial: { opacity: 0, y },
					animate: { opacity: 1, y: 0 },
					transition: { duration: 0.25, y: { duration: 0 } },
			  }
			: {
					initial: { opacity: 0, y },
					animate: { opacity: 1, y: 0 },
					transition: { duration: 0.7, ease: EASE, delay },
			  }

	return (
		<section
			aria-labelledby="hero-title"
			className="grid grid-cols-1 items-center gap-x-10 gap-y-8 pt-2 pb-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] xl:pt-0 xl:pb-4"
		>
			<div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 xl:gap-x-7">
				{/* the wrapper's title column: 普洱茶記, "pu'er tea record", stacked as a wrapper sets it */}
				<p
					lang="zh-Hant"
					aria-label="普洱茶記, a pu'er tea record"
					title="普洱茶記, a pu’er tea record"
					className={cn(
						heroSc.className,
						"flex flex-col self-start pt-2 text-crimson text-[36px] xl:text-[44px] leading-[1.08]"
					)}
				>
					{Array.from("普洱茶記").map((ch, i) => (
						<motion.span
							key={ch}
							className="block"
							initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 1.25 }}
							animate={{ opacity: 1, scale: 1 }}
							transition={
								reduce
									? { duration: 0.2 }
									: { type: "spring", stiffness: 520, damping: 26, mass: 0.7, delay: 0.1 + i * 0.08 }
							}
						>
							{ch}
						</motion.span>
					))}
				</p>

				<div className="min-w-0">
					<motion.h2
						id="hero-title"
						{...enter(0.05, 14)}
						className="font-rock-3d leading-[0.9] text-[clamp(68px,6.6vw,120px)] [word-spacing:-0.6em] -ml-1"
					>
						<span className="block whitespace-nowrap">A tea</span>
						{/* the second line steps off the first, out past its column */}
						<span className="block whitespace-nowrap pl-[0.9em]">log</span>
					</motion.h2>
					<motion.div
						{...enter(0.2, 6)}
						className="mt-5 space-y-3 max-w-[44ch] text-[15px] leading-[1.6] text-white/70 text-pretty"
					>
						<p>
							…for documenting tea sessions to learn complexities like terroir in retrospect, while
							focusing more on an individual tea.
						</p>
						<p>
							<Way href="#log">{stats.sessions} sessions</Way>
							{stats.since && ` since ${stats.since}`}, from{" "}
							<Way href="/origins/">{stats.origins} places</Way> and{" "}
							<Way href="/vendors/">{stats.vendors} vendors</Way>
							{stats.oldest && `, the oldest leaf picked in ${stats.oldest}`}.
						</p>
					</motion.div>
				</div>
			</div>

			<motion.div {...enter(0.15, 0)} className="min-w-0">
				<TeawareDrawing vessels={vessels} stageClassName="xl:h-[250px]" />
			</motion.div>
		</section>
	)
}

/** A noun that goes somewhere. The underline draws itself back in from the left on hover. */
function Way({ href, children }: { href: string; children: ReactNode }) {
	return (
		<Link
			href={href}
			className={cn(
				"text-white outline-none rounded-sm focus-visible:ring-1 focus-visible:ring-white/60",
				"bg-[linear-gradient(currentColor,currentColor),linear-gradient(rgb(255_255_255/0.3),rgb(255_255_255/0.3))] bg-no-repeat pb-0.5",
				"[background-size:0%_1px,100%_1px] [background-position:0_100%,0_100%] hover:[background-size:100%_1px,100%_1px]",
				"transition-[background-size] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
			)}
		>
			{children}
		</Link>
	)
}

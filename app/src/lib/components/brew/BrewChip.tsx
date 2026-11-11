"use client"

import { useAtomValue, useSetAtom } from "jotai"
import { isUnderway, plannedSeconds } from "@/lib/brewAlong"
import { sessionAtom } from "@/lib/store/sessionAtom"
import { cn } from "@/lib/utils/cn"
import SlidingText from "../session/SlidingText"
import { brewOpenAtom, brewStateAtom, useBrewClock } from "./state"

/**
 * The brew table's door in the status bar. At rest it offers to brew along; with water on the
 * leaf it is the clock itself, so the table can be put away and the notes read while it steeps.
 */
export default function BrewChip() {
	const session = useAtomValue(sessionAtom)
	const stored = useAtomValue(brewStateAtom)
	const setOpen = useSetAtom(brewOpenAtom)
	const state = stored && stored.slug === session?._slug ? stored : null
	const planned = state
		? plannedSeconds(session?.brewing, state.rinsing ? 0 : state.steep, state.offset)
		: 0
	const clock = useBrewClock(state, planned)
	if (!session) return null

	const steeping = state?.phase === "steeping"
	const paused = !!state && !steeping && state.phase !== "done" && isUnderway(state)
	return (
		<button
			type="button"
			onClick={() => setOpen(true)}
			title="Brew along: this session's brew as a live timer  ( B )"
			data-recording-key="brew-chip"
			className={cn(
				"relative flex items-center gap-1.5 px-2.5 whitespace-nowrap cursor-pointer outline-none transition-colors duration-150",
				"hover:bg-white/[0.06] hover:text-white/85 focus-visible:bg-white/[0.08] focus-visible:text-white",
				steeping && (clock?.over ? "text-crimson" : "text-[var(--liquor-text,#edc446)]")
			)}
		>
			<svg
				aria-hidden
				viewBox="0 0 12 12"
				className="size-3 shrink-0"
				fill="none"
				stroke="currentColor"
				strokeLinecap="round"
			>
				{steeping ? (
					// water on the leaf: a dial with its hand
					<path d="M6 1.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 0 0 0-9M6 6V3.4" />
				) : (
					<path d="M4 2.5v7l5.5-3.5z" strokeLinejoin="round" />
				)}
			</svg>
			{steeping && clock ? (
				<span className="inline-flex items-center">
					<SlidingText value={clock.over ? clock.seconds : -clock.seconds} text={clock.text} />
					<span className="opacity-60">
						&nbsp;·&nbsp;
						{clock.over ? "pour it off" : state?.rinsing ? "rinse" : `steep ${state?.steep}`}
					</span>
				</span>
			) : (
				<span>{paused ? `brewing · steep ${state?.steep} next` : "brew along"}</span>
			)}
			{!steeping && <kbd className="hidden text-white/30 font-fira-code md:inline">B</kbd>}
		</button>
	)
}

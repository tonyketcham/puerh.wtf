/**
 * Brew-along state shared between its host (which owns the brew), the table, and the status
 * bar's chip. The brew for the session on screen lives here; BrewHost loads and saves it.
 */
import { atom } from "jotai"
import { useEffect, useReducer } from "react"
import { brewClock, elapsedSeconds, type BrewClock, type BrewState } from "@/lib/brewAlong"

/** The brew for the session on screen (null off session pages, and until it has loaded). */
export const brewStateAtom = atom<BrewState | null>(null)

/** Whether the brew table is up. */
export const brewOpenAtom = atom(false)

/**
 * The clock for a brew, re-rendering only when the second it shows changes. It asks for its next
 * wake-up at the exact moment the reading will change rather than polling, and re-reads when the
 * tab comes back, since a hidden tab's timers run late.
 */
export function useBrewClock(state: BrewState | null, planned: number): BrewClock | null {
	const [, bump] = useReducer((n: number) => n + 1, 0)
	const steeping = state?.phase === "steeping"
	const pouredAt = state?.pouredAt ?? null
	useEffect(() => {
		if (!steeping || pouredAt == null) return
		let timer = 0
		const arm = () => {
			const left = planned - (Date.now() - pouredAt) / 1000
			// the reading changes each time `left` crosses a whole second
			const frac = ((left % 1) + 1) % 1
			timer = window.setTimeout(() => {
				bump()
				arm()
			}, Math.max(16, (frac || 1) * 1000 + 4))
		}
		arm()
		const onVisible = () => document.visibilityState === "visible" && bump()
		document.addEventListener("visibilitychange", onVisible)
		return () => {
			window.clearTimeout(timer)
			document.removeEventListener("visibilitychange", onVisible)
		}
	}, [steeping, pouredAt, planned])
	if (!state || !steeping) return null
	return brewClock(elapsedSeconds(state, Date.now()), planned)
}

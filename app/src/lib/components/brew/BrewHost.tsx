"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useAtom, useAtomValue } from "jotai"
import { AnimatePresence } from "motion/react"
import {
	brewReducer,
	initialBrew,
	isUnderway,
	isUntouched,
	plannedSeconds,
	reviveBrew,
	type BrewAction,
	type BrewState,
} from "@/lib/brewAlong"
import { ordinal } from "@/lib/steeps"
import { commandBarAtom, currentLiquorAtom, sessionAtom } from "@/lib/store/sessionAtom"
import Portal from "../Portal"
import { BrewAudio, readSoundPref, writeSoundPref } from "./audio"
import BrewAlong from "./BrewAlong"
import { DRAIN_SECONDS, pourSeconds } from "./BrewStage"
import { brewOpenAtom, brewStateAtom, useBrewClock } from "./state"
import { tableVessel } from "./vessel"

const storageKey = (slug: string) => `puerh:brew:${slug}`

function isTypingTarget(target: EventTarget | null) {
	const el = target as HTMLElement | null
	return !!el?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true']")
}

type WakeLock = { release: () => Promise<void> }

/**
 * Owns the brew for the session on screen: loads and saves it, runs everything a brew does
 * besides draw (sound, the screen's wake lock, the tab's title, a buzz when it's time), takes the
 * keyboard while the table is up, and puts the table on screen. Mounted once, in the session
 * layout; the status bar's chip opens it.
 */
export default function BrewHost() {
	const session = useAtomValue(sessionAtom)
	const liquor = useAtomValue(currentLiquorAtom)
	const commandBar = useAtomValue(commandBarAtom)
	const [open, setOpen] = useAtom(brewOpenAtom)
	const [stored, setStored] = useAtom(brewStateAtom)
	const [sound, setSound] = useState(true)
	const slug = session?._slug ?? null

	// the brew belongs to a slug: a state left over from the last page is never this one's
	const state = stored && stored.slug === slug ? stored : null

	useEffect(() => {
		setSound(readSoundPref())
	}, [])

	// pick the session's brew back up (a reload mid-steep lands on the right second)
	useEffect(() => {
		if (!slug) {
			setStored(null)
			setOpen(false)
			return
		}
		let revived: BrewState | null = null
		try {
			const raw = window.localStorage.getItem(storageKey(slug))
			revived = raw ? reviveBrew(JSON.parse(raw), slug, Date.now()) : null
		} catch {}
		setStored(revived ?? initialBrew(slug))
		setOpen(false)
	}, [slug, setStored, setOpen])

	useEffect(() => {
		if (!state) return
		try {
			if (isUnderway(state))
				window.localStorage.setItem(storageKey(state.slug), JSON.stringify(state))
			else window.localStorage.removeItem(storageKey(state.slug))
		} catch {}
	}, [state])

	const brewing = session?.brewing ?? null
	const planned = state ? plannedSeconds(brewing, state.rinsing ? 0 : state.steep, state.offset) : 0
	const vessel = useMemo(
		() =>
			session
				? tableVessel(session.vessel?.find((v) => !!v?._slug) ?? null, session.brewing)
				: null,
		[session]
	)
	const clock = useBrewClock(state, planned)

	// the loop and the handlers read the latest without re-subscribing
	const stateRef = useRef<BrewState>(state ?? initialBrew(""))
	const plannedRef = useRef(planned)
	useEffect(() => {
		if (state) stateRef.current = state
		plannedRef.current = planned
	}, [state, planned])

	const dispatch = useCallback(
		(action: BrewAction) => {
			const next = brewReducer(stateRef.current, action)
			stateRef.current = next
			setStored(next)
		},
		[setStored]
	)

	/* ------------------------------------------------------------- sound */

	const audio = useRef<BrewAudio | null>(null)
	const cancels = useRef<{ water?: () => void; lid?: () => void; chime?: () => void }>({})
	const [audible, setAudible] = useState(0)
	const wake = useCallback(() => {
		audio.current ??= new BrewAudio()
		audio.current.setEnabled(sound)
		audio.current.wake()
		setAudible((n) => n || 1)
	}, [sound])
	useEffect(() => {
		audio.current?.setEnabled(sound)
	}, [sound])
	useEffect(
		() => () => {
			audio.current?.dispose()
			audio.current = null
		},
		[]
	)

	// the chime rides the audio clock from the moment the time is known: it lands on the second
	// even in a tab whose timers have been throttled
	const steeping = state?.phase === "steeping"
	const pouredAt = state?.pouredAt ?? null
	// a brew picked up after a reload is steeping with nothing to play it: a browser starts audio
	// only from a gesture, so the first one on the page (the chip, B, any key) starts it, and the
	// effect below then puts this steep's chime on the audio clock
	useEffect(() => {
		if (!steeping || !sound || audible) return
		window.addEventListener("pointerdown", wake, true)
		window.addEventListener("keydown", wake, true)
		return () => {
			window.removeEventListener("pointerdown", wake, true)
			window.removeEventListener("keydown", wake, true)
		}
	}, [steeping, sound, audible, wake])
	useEffect(() => {
		if (!steeping || pouredAt == null || !audible || !sound) return
		const left = planned - (Date.now() - pouredAt) / 1000
		if (left <= 0) return
		const cancel = audio.current?.chime(left)
		cancels.current.chime = cancel
		return () => cancel?.()
	}, [steeping, pouredAt, planned, audible, sound])

	// and a buzz in the hand, where there is one: only at the moment a steep comes due (a brew
	// picked up already over time says nothing), and only on a page that has been touched, which
	// is the one place browsers let a page buzz
	const over = !!clock?.over
	const wasOver = useRef(over)
	useEffect(() => {
		const due = over && !wasOver.current
		wasOver.current = over
		const touched = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } })
			.userActivation?.hasBeenActive
		if (due && touched) navigator.vibrate?.([70, 50, 70])
	}, [over])

	/* ----------------------------------------------------------- actions */

	const pourOn = useCallback(
		(rinse: boolean) => {
			const s = stateRef.current
			if (s.phase !== "ready" || (rinse && !isUntouched(s))) return
			wake()
			const seconds = pourSeconds(vessel?.fillMl ?? 100)
			cancels.current.water?.()
			cancels.current.water = audio.current?.pour(seconds)
			cancels.current.lid = audio.current?.clink(seconds + 0.3)
			dispatch({ type: rinse ? "rinse" : "pour", now: Date.now() })
		},
		[dispatch, vessel, wake]
	)
	const pourOff = useCallback(() => {
		const s = stateRef.current
		if (s.phase !== "steeping") return
		wake()
		cancels.current.water?.()
		cancels.current.lid?.()
		cancels.current.chime?.()
		cancels.current.water = audio.current?.drain(DRAIN_SECONDS)
		dispatch({ type: "decant", now: Date.now(), planned: plannedRef.current })
	}, [dispatch, wake])
	const onPrimary = useCallback(() => {
		if (stateRef.current.phase === "steeping") pourOff()
		else pourOn(false)
	}, [pourOff, pourOn])
	const onFinish = useCallback(() => {
		cancels.current.water?.()
		cancels.current.lid?.()
		dispatch({ type: "finish", now: Date.now(), planned: plannedRef.current })
	}, [dispatch])
	const onSound = useCallback(() => {
		const on = !sound
		writeSoundPref(on)
		setSound(on)
		if (!on) return
		// a brew begun silent (or picked up after a reload) has no audio context yet, and this
		// click is the gesture a browser will start one from. The new count puts the chime of a
		// steep already under way back on the audio clock.
		audio.current ??= new BrewAudio()
		audio.current.setEnabled(true)
		audio.current.wake()
		setAudible((n) => n + 1)
	}, [sound])
	const close = useCallback(() => setOpen(false), [setOpen])

	/* ---------------------------------------------------------- keyboard */

	const commandOpen = commandBar.open
	useEffect(() => {
		if (!slug) return
		const onKey = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
			if (commandOpen || isTypingTarget(e.target)) return
			const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
			if (!open) {
				if (key === "b" && !e.repeat) {
					e.preventDefault()
					setOpen(true)
				}
				return
			}
			const onButton = !!(e.target as HTMLElement | null)?.closest?.("button, a")
			if (key === "Escape" || key === "b") {
				e.preventDefault()
				setOpen(false)
			} else if (key === " " || (key === "Enter" && !onButton)) {
				// a focused button takes its own Enter; Space is always the big key
				if (e.repeat) return e.preventDefault()
				e.preventDefault()
				if (stateRef.current.phase === "done") dispatch({ type: "reset" })
				else onPrimary()
			} else if (key === "r" && !e.repeat) pourOn(true)
			else if (key === "ArrowLeft" || key === "ArrowRight") {
				e.preventDefault()
				dispatch({ type: "nudge", seconds: (key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 1 : 5) })
			} else if (key === "m" && !e.repeat) onSound()
			else if (key === "e" && !e.repeat) onFinish()
		}
		window.addEventListener("keydown", onKey)
		return () => window.removeEventListener("keydown", onKey)
	}, [slug, open, commandOpen, setOpen, dispatch, onPrimary, pourOn, onSound, onFinish])

	/* ------------------------------------------------- the world outside */

	// keep the screen awake while there is water on the leaf
	useEffect(() => {
		if (!steeping) return
		let lock: WakeLock | null = null
		let gone = false
		const request = () => {
			if (document.visibilityState !== "visible") return
			const wakeLock = (
				navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLock> } }
			).wakeLock
			wakeLock?.request("screen").then(
				(l) => {
					if (gone) void l.release()
					else lock = l
				},
				() => {}
			)
		}
		request()
		document.addEventListener("visibilitychange", request)
		return () => {
			gone = true
			document.removeEventListener("visibilitychange", request)
			void lock?.release()
		}
	}, [steeping])

	// the tab's title is the clock, so it can be read from another tab
	const title = session?.title
	const clockText = clock?.text
	const steepNo = state?.steep
	const rinsing = state?.rinsing
	useEffect(() => {
		if (!steeping || !clockText) return
		const before = document.title
		document.title = `${clockText} · ${rinsing ? "rinse" : `${ordinal(steepNo ?? 1)} steep`} · ${
			title ?? ""
		}`
		return () => {
			document.title = before
		}
	}, [steeping, clockText, steepNo, rinsing, title])

	if (!session || !state || !vessel) return null
	return (
		<Portal>
			<AnimatePresence>
				{open && (
					<BrewAlong
						key={session._slug}
						session={session}
						liquor={liquor}
						vessel={vessel}
						state={state}
						planned={planned}
						clock={clock}
						sound={sound}
						stateRef={stateRef}
						plannedRef={plannedRef}
						onPrimary={onPrimary}
						onRinse={() => pourOn(true)}
						onNudge={(seconds) => dispatch({ type: "nudge", seconds })}
						onFinish={onFinish}
						onReset={() => dispatch({ type: "reset" })}
						onSound={onSound}
						onClose={close}
					/>
				)}
			</AnimatePresence>
		</Portal>
	)
}

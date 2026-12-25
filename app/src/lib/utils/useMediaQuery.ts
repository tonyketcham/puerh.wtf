import { useSyncExternalStore } from "react"

/** Where the properties panel leaves the side of the page (Tailwind's lg, 64rem). */
export const ONE_COLUMN = "(width < 64rem)"

/** Whether a media query matches; false on the server and during hydration. */
export function useMediaQuery(query: string): boolean {
	return useSyncExternalStore(
		(onChange) => {
			const list = window.matchMedia(query)
			list.addEventListener("change", onChange)
			return () => list.removeEventListener("change", onChange)
		},
		() => window.matchMedia(query).matches,
		() => false
	)
}

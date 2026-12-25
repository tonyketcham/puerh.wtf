"use client"

import MapLayerToggles from "./MapLayerToggles"

/** What the big map on /origins draws, docked under it where the hand already is. */
export default function OriginsMapBar() {
	return (
		<footer
			aria-label="Map layers"
			className="fixed inset-x-0 bottom-0 z-30 flex items-stretch h-[var(--statusbar-h)] px-3 surface-bar text-xs leading-none text-white/65 max-sm:pr-0 xl:pl-[calc(var(--explorer-w)+1.5rem)]"
		>
			{/* on a phone the switches run past the edge: they fade out there, and scroll clear of it */}
			<MapLayerToggles className="min-w-0 overflow-x-auto [scrollbar-width:none] max-sm:pr-10 max-sm:[mask-image:linear-gradient(to_right,black_calc(100%-3rem),transparent)]" />
		</footer>
	)
}

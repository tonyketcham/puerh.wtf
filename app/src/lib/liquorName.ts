/**
 * What you'd call a tea's color out loud. The measured liquor (lib/liquor.ts) is an OKLCH point;
 * this names it the way a tasting note would, so the interface never has to show a hex code.
 * Pure module.
 */
import { hexToOklch } from "@/lib/liquor"

export function liquorName(hex: string): string {
	const [l, c, h] = hexToOklch(hex)
	if (c < 0.055) return l > 0.6 ? "pale olive" : "olive grey"
	if (h > 97) return l > 0.6 ? "pale olive" : "olive"
	if (l >= 0.72) return h >= 85 ? "bright gold" : h >= 66 ? "apricot" : "peach amber"
	if (l >= 0.61) return h >= 82 ? "old gold" : "honey"
	if (l >= 0.48) {
		if (h >= 82) return "bronze"
		if (h >= 58) return "caramel"
		if (c < 0.09) return "rosewood"
		return h >= 48 ? "copper" : "rust"
	}
	if (h >= 82) return "dark olive"
	return h >= 48 ? "chestnut" : "mahogany"
}

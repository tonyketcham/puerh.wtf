/** `a`, `a and b`, `a, b and c`: a list the way it is said. */
export function sentence(items: string[]): string {
	if (items.length < 2) return items[0] ?? ""
	return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`
}

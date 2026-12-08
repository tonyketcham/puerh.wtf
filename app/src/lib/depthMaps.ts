/**
 * Depth maps: how near the camera each part of a session's first photo was, as a small
 * greyscale image (white nearest).
 *
 * Made by `pnpm depth` (scripts/depth-maps.mjs, which runs Depth Anything 3 locally) into
 * public/depth, with src/generated/depth-maps.json saying which photo each belongs to. A photo
 * without one (a remote photo, or one added since the script last ran) simply has none: what
 * uses the depth (the morph into a session, components/session/imageMorph.ts) does without.
 */
import depthData from "@/generated/depth-maps.json"

const maps: Record<string, { file: string } | undefined> = depthData.maps

/** The depth map of a photo, by the path the content gives the photo, as a URL: or undefined. */
export function depthMapOf(image: string | null | undefined): string | undefined {
	return image ? maps[image]?.file : undefined
}

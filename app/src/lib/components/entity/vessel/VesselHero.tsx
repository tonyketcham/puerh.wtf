"use client"

import { useMemo, type ReactNode } from "react"
import { useAtomValue } from "jotai"
import { motion, useReducedMotion } from "motion/react"
import { relationIndexAtom } from "@/lib/store/sessionAtom"
import type { EntityPageData } from "@/lib/content/entities"
import type { EntityModel } from "../page/model"
import { brewFacts, brewProfile, rotationLabel, timeDomain } from "./brew"
import UseStrip from "./UseStrip"
import VesselPhoto from "./VesselPhoto"

const EASE = [0.22, 1, 0.36, 1] as const

/**
 * A vessel page's hero (plan §3.2 template, §3.5): the vessel in use (a session photo, else its
 * line silhouette) beside what it's like, the mean brew of
 * every session poured from it; and when it was in rotation, on the whole log's timeline.
 */
export default function VesselHero({
	data,
	model,
	lead,
}: {
	data: EntityPageData
	model: EntityModel
	lead?: ReactNode
}) {
	const reduce = useReducedMotion() ?? false
	const index = useAtomValue(relationIndexAtom)
	const spec = data.vessel
	const profile = useMemo(() => brewProfile(model.sessions), [model.sessions])
	const facts = brewFacts(profile)
	const domain = useMemo(() => timeDomain(index.sessions), [index.sessions])
	const rotation = rotationLabel(model.sessions)

	const row = (i: number) =>
		reduce
			? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.2 } }
			: {
					initial: { opacity: 0, y: 6 },
					animate: { opacity: 1, y: 0 },
					transition: { duration: 0.45, ease: EASE, delay: 0.12 + i * 0.06 },
			  }

	return (
		// a container query: the editor column is narrow beside the Explorer and Properties
		<div className="@container" data-recording-key="vessel-hero">
			<div className="grid grid-cols-1 overflow-hidden rounded-lg ring-1 ring-inset ring-white/[0.07] @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
				<VesselPhoto
					src={data.image}
					kind={spec?.kind}
					title={data.title}
					color={model.accentText}
					className="aspect-[16/10] @2xl:aspect-auto @2xl:min-h-full ring-0"
				/>

				<div className="flex flex-col gap-7 p-6 border-t @2xl:border-t-0 @2xl:border-l border-white/[0.06]">
					{lead && (
						<motion.div {...row(0)} className="text-[17px] leading-[1.55] text-white/85 max-w-[38ch] text-pretty">
							{lead}
						</motion.div>
					)}

					{facts.length > 0 && (
						<motion.dl {...row(1)} className="grid grid-cols-2 gap-x-6 gap-y-4 @md:grid-cols-4 @2xl:grid-cols-2">
							{facts.map((f) => (
								<div key={f.k} title={f.title}>
									<dd className="text-[22px] leading-none tabular-nums text-white">{f.v}</dd>
									<dt className="mt-1.5 text-xs text-white/60">{BREW_WORD[f.k] ?? f.k}</dt>
								</div>
							))}
						</motion.dl>
					)}

					{domain && model.sessions.length > 0 && (
						<motion.div {...row(2)} className="pt-2 mt-auto space-y-2">
							<p className="flex items-baseline justify-between gap-3 text-xs text-white/60">
								<span>On the table</span>
								{rotation && <span className="tabular-nums text-white/65">{rotation}</span>}
							</p>
							<UseStrip
								sessions={model.sessions}
								domain={domain}
								axis
								recordingKey="vessel-use-strip"
							/>
						</motion.div>
					)}
				</div>
			</div>
		</div>
	)
}

/** What each mean-brew figure is, in words. */
const BREW_WORD: Record<string, string> = {
	fill: "poured each steep",
	ratio: "leaf to water",
	water: "water",
	first: "first steep",
}

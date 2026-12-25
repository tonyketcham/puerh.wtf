import { Suspense, type ReactNode } from "react"
import EntityRef from "@/lib/components/entity/EntityRef"
import { vintageAgeAtSession } from "@/lib/age"
import { isRated } from "@/lib/sessionScores"
import type { SessionFull } from "@/lib/types/session"

const day = new Intl.DateTimeFormat("en-US", {
	day: "numeric",
	month: "long",
	year: "numeric",
	timeZone: "UTC",
})

/**
 * What this tea is, before anything about how it tasted: the one-line verdict, then a sentence
 * with the vintage, style, vendor, date and score. All of it is in the panel too, spread over
 * three sections and, on a phone, under the whole write-up.
 */
export default function SessionLede({ session }: { session: SessionFull }) {
	const style = session.style?.[0]
	const vendor = session.vendor?.[0]
	const age = vintageAgeAtSession(session.production_year, session.date)
	const years = age != null ? Math.round(age) : null
	return (
		<div className="space-y-2 max-w-[68ch]">
			{session.excerpt && (
				<p className="text-[19px] leading-snug text-white/90 text-pretty">
					{sentenceCase(session.excerpt)}
				</p>
			)}
			<p className="text-[15px] leading-relaxed text-white/65">
				{session.production_year && <>{session.production_year} </>}
				{style ? (
					<Ref label={style.title}>
						<EntityRef kind="style" slug={style._slug} label={style.title} variant="crumb" mark={false} className="text-white/85 align-baseline" />
					</Ref>
				) : (
					"Tea"
				)}
				{vendor && (
					<>
						{" from "}
						<Ref label={vendor.title}>
							<EntityRef kind="vendor" slug={vendor._slug} label={vendor.title} variant="crumb" className="text-white/85 align-baseline" />
						</Ref>
					</>
				)}
				{session.date && `, tasted ${day.format(new Date(session.date))}`}
				{years != null && years >= 1 && `, at ${years === 1 ? "one year" : `${years} years`} old`}.
				{isRated(session.rating) && (
					<>
						{" "}
						<span className="whitespace-nowrap">
							<span className="text-white/85">{Math.round(session.rating)}</span> out of 100.
						</span>
					</>
				)}
			</p>
		</div>
	)
}

const Ref = ({ label, children }: { label: string; children: ReactNode }) => (
	<Suspense fallback={<span className="text-white/85">{label}</span>}>{children}</Suspense>
)

const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

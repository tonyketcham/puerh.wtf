import {
	CENTER,
	RADIUS,
	axisAngle,
	formatAxisLabel,
	polar,
	polygonPoints,
	seriesFor,
	type RadarAxisData,
} from "@/lib/components/dataviz/radar/geometry"
import { hasFinishProfile } from "@/lib/sessionScores"
import { FLAVOR_AXES, type SessionFlavorAxes } from "@/lib/types/session"

const AXES = [...FLAVOR_AXES]
const RINGS = [2.5, 5, 7.5, 10]
/** room the axis names need beyond the rim, in px: the widest sit low on the sides */
const LABEL_ROOM = { x: 84, y: 34 }

/**
 * The flavor radar at print size. Same geometry and the same reading as the site's MiniRadar (the
 * start of the session filled, the finish a dashed outline), but drawn for a 1200 px sheet that
 * gets shown at 500: MiniRadar's 1.25 px hairlines and unlabelled axes are right for a thumbnail
 * on screen and vanish here. `labels` adds the ten axis names around the rim. A session logged
 * with one profile (no finish) draws the filled shape alone.
 */

export default function CardRadar({
	data,
	color,
	radius,
	labels = false,
}: {
	data: SessionFlavorAxes
	/** radarAccent of the liquor */
	color: string
	/** rendered radius of the outer ring in px */
	radius: number
	labels?: boolean
}) {
	const { s, f } = seriesFor(AXES, data as unknown as RadarAxisData)
	const hasFinish = hasFinishProfile(data)
	/** user units per rendered px, so strokes and type can be given in px */
	const u = RADIUS / radius
	const room = labels ? LABEL_ROOM : { x: 4, y: 4 }
	const width = (radius + room.x) * 2
	const height = (radius + room.y) * 2
	const ink = (alpha: number) => `rgb(246 239 224 / ${alpha})`

	return (
		<svg
			aria-hidden
			width={width}
			height={height}
			viewBox={`${CENTER - (width * u) / 2} ${CENTER - (height * u) / 2} ${width * u} ${height * u}`}
			className="block overflow-visible"
			style={{ color }}
		>
			{RINGS.map((value) => (
				<polygon
					key={value}
					points={polygonPoints(AXES.map(() => value))}
					fill="none"
					stroke={ink(value === 10 ? 0.3 : 0.11)}
					strokeWidth={(value === 10 ? 1.5 : 1) * u}
				/>
			))}
			{AXES.map((axis, i) => {
				const rim = polar(i, AXES.length, 10)
				return (
					<line
						key={axis}
						x1={CENTER}
						y1={CENTER}
						x2={rim.x}
						y2={rim.y}
						stroke={ink(0.11)}
						strokeWidth={1 * u}
					/>
				)
			})}

			{hasFinish && (
				<polygon
					points={polygonPoints(f)}
					fill="none"
					stroke="currentColor"
					strokeOpacity={0.75}
					strokeWidth={(labels ? 2 : 1.75) * u}
					strokeLinejoin="round"
					strokeDasharray={`${5 * u} ${4 * u}`}
				/>
			)}
			<polygon
				points={polygonPoints(s)}
				fill="currentColor"
				fillOpacity={0.3}
				stroke="currentColor"
				strokeWidth={(labels ? 3 : 2.25) * u}
				strokeLinejoin="round"
			/>
			{labels &&
				s.map((value, i) => {
					const p = polar(i, AXES.length, value)
					return <circle key={i} cx={p.x} cy={p.y} r={4 * u} fill="currentColor" />
				})}

			{labels &&
				AXES.map((axis, i) => {
					const angle = axisAngle(i, AXES.length)
					const cos = Math.cos(angle)
					const sin = Math.sin(angle)
					const r = RADIUS + 14 * u
					return (
						<text
							key={axis}
							x={CENTER + r * cos}
							y={CENTER + r * sin}
							// hang each label off its spoke: centred at the poles, outward at the sides
							textAnchor={Math.abs(cos) < 0.2 ? "middle" : cos > 0 ? "start" : "end"}
							dominantBaseline={Math.abs(sin) < 0.2 ? "central" : sin > 0 ? "hanging" : "auto"}
							fontSize={17 * u}
							letterSpacing={0.06 * 17 * u}
							fill={ink(0.62)}
						>
							{formatAxisLabel(axis)}
						</text>
					)
				})}
		</svg>
	)
}

/**
 * The brew table's sounds, synthesised (no samples to ship): water going in, the lid seating, the
 * liquor coming off, and a struck-bowl chime when a steep is done.
 *
 * Everything with a known time is scheduled on the audio clock when the water goes on, not fired
 * from a timer: a background tab throttles its timers to a crawl, and the chime is the one thing
 * that has to land on time when the brewer has wandered off to another tab.
 */

type Cancel = () => void

const SOUND_KEY = "puerh:brew-sound"

export function readSoundPref(): boolean {
	try {
		return window.localStorage.getItem(SOUND_KEY) !== "off"
	} catch {
		return true
	}
}

export function writeSoundPref(on: boolean) {
	try {
		window.localStorage.setItem(SOUND_KEY, on ? "on" : "off")
	} catch {}
}

export class BrewAudio {
	private ctx: AudioContext | null = null
	private out: GainNode | null = null
	private noise: AudioBuffer | null = null
	private on = true

	/** Call from a user gesture: browsers only start audio from one. */
	wake() {
		if (!this.on) return
		if (!this.ctx) {
			const Ctor =
				window.AudioContext ??
				(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
			if (!Ctor) return
			const ctx = new Ctor()
			const out = ctx.createGain()
			out.gain.value = 0.9
			// a soft ceiling, so stacked partials never clip
			const limit = ctx.createDynamicsCompressor()
			limit.threshold.value = -14
			limit.ratio.value = 6
			out.connect(limit).connect(ctx.destination)
			// two seconds of white noise, looped under every pour
			const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
			const data = noise.getChannelData(0)
			for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
			this.ctx = ctx
			this.out = out
			this.noise = noise
		}
		if (this.ctx.state === "suspended") void this.ctx.resume()
	}

	setEnabled(on: boolean) {
		this.on = on
		if (!this.ctx || !this.out) return
		const t = this.ctx.currentTime
		this.out.gain.cancelScheduledValues(t)
		this.out.gain.setTargetAtTime(on ? 0.9 : 0, t, 0.03)
	}

	dispose() {
		void this.ctx?.close()
		this.ctx = null
		this.out = null
		this.noise = null
	}

	private get live() {
		return this.on && this.ctx && this.out && this.noise
			? { ctx: this.ctx, out: this.out, noise: this.noise }
			: null
	}

	/**
	 * Water into the vessel. A vessel filling up is a shortening air column, so its ring climbs as
	 * the level does: the band the noise is heard through sweeps upward over the pour.
	 */
	pour(seconds: number): Cancel {
		const a = this.live
		if (!a) return () => {}
		const { ctx, out, noise } = a
		const t = ctx.currentTime + 0.02
		const end = t + seconds
		const src = ctx.createBufferSource()
		src.buffer = noise
		src.loop = true

		// the column's ring, rising
		const ring = ctx.createBiquadFilter()
		ring.type = "bandpass"
		ring.Q.value = 2.2
		ring.frequency.setValueAtTime(420, t)
		ring.frequency.exponentialRampToValueAtTime(1500, end)
		// the splash itself: broad, bright, steady
		const splash = ctx.createBiquadFilter()
		splash.type = "highpass"
		splash.frequency.value = 2600
		const splashGain = ctx.createGain()
		splashGain.gain.value = 0.16

		// the stream breaks up: a slow wobble on the level
		const lfo = ctx.createOscillator()
		lfo.frequency.value = 11
		const lfoDepth = ctx.createGain()
		lfoDepth.gain.value = 0.05

		const env = ctx.createGain()
		env.gain.setValueAtTime(0, t)
		env.gain.linearRampToValueAtTime(0.2, t + 0.12)
		env.gain.setValueAtTime(0.2, Math.max(t + 0.12, end - 0.25))
		env.gain.linearRampToValueAtTime(0, end + 0.08)
		lfo.connect(lfoDepth).connect(env.gain)

		src.connect(ring).connect(env)
		src.connect(splash).connect(splashGain).connect(env)
		env.connect(out)
		src.start(t)
		lfo.start(t)
		src.stop(end + 0.2)
		lfo.stop(end + 0.2)
		return () => fade(ctx, env, [src, lfo])
	}

	/** The liquor coming off into the pitcher: the same water, thinner, its ring falling away. */
	drain(seconds: number): Cancel {
		const a = this.live
		if (!a) return () => {}
		const { ctx, out, noise } = a
		const t = ctx.currentTime + 0.02
		const end = t + seconds
		const src = ctx.createBufferSource()
		src.buffer = noise
		src.loop = true
		const ring = ctx.createBiquadFilter()
		ring.type = "bandpass"
		ring.Q.value = 1.6
		ring.frequency.setValueAtTime(1700, t)
		ring.frequency.exponentialRampToValueAtTime(700, end)
		const env = ctx.createGain()
		env.gain.setValueAtTime(0, t)
		env.gain.linearRampToValueAtTime(0.11, t + 0.1)
		env.gain.exponentialRampToValueAtTime(0.012, end)
		env.gain.linearRampToValueAtTime(0, end + 0.1)
		src.connect(ring).connect(env).connect(out)
		src.start(t)
		src.stop(end + 0.2)
		return () => fade(ctx, env, [src])
	}

	/** A lid set down on a rim, `delay` seconds from now: a few high, unrelated partials, gone fast. */
	clink(delay = 0): Cancel {
		const a = this.live
		if (!a) return () => {}
		const { ctx, out } = a
		const t = ctx.currentTime + 0.02 + delay
		const bus = ctx.createGain()
		bus.gain.value = 1
		bus.connect(out)
		const oscs = [
			[2140, 0.07, 0.16],
			[3390, 0.05, 0.1],
			[5120, 0.03, 0.07],
			[7340, 0.016, 0.045],
		].map(([freq, level, decay]) =>
			strike(ctx, bus, freq * (0.985 + Math.random() * 0.03), level, t, decay)
		)
		// the contact itself: a tick of noise
		oscs.push(strike(ctx, bus, 900, 0.05, t, 0.02, "triangle"))
		return () => fade(ctx, bus, oscs)
	}

	/**
	 * The steep is done: a small bowl, struck once, `delay` seconds from now. Each partial is a
	 * pair a hair apart, so it beats slowly as it rings out.
	 */
	chime(delay = 0): Cancel {
		const a = this.live
		if (!a) return () => {}
		const { ctx, out } = a
		const t = ctx.currentTime + 0.02 + Math.max(0, delay)
		const bus = ctx.createGain()
		bus.gain.value = 1
		bus.connect(out)
		const f0 = 587.33
		const oscs = [
			[1, 0.16, 3.4],
			[2.76, 0.07, 2.2],
			[5.4, 0.03, 1.2],
		].flatMap(([ratio, level, decay]) => [
			strike(ctx, bus, f0 * ratio, level, t, decay),
			strike(ctx, bus, f0 * ratio + 1.3 * ratio, level * 0.7, t, decay),
		])
		return () => fade(ctx, bus, oscs)
	}
}

/** One struck partial: instant attack, exponential ring-out. */
function strike(
	ctx: AudioContext,
	to: AudioNode,
	freq: number,
	level: number,
	t: number,
	decay: number,
	type: OscillatorType = "sine"
): OscillatorNode {
	const osc = ctx.createOscillator()
	osc.type = type
	osc.frequency.value = freq
	const gain = ctx.createGain()
	gain.gain.setValueAtTime(0, t)
	gain.gain.linearRampToValueAtTime(level, t + 0.004)
	gain.gain.exponentialRampToValueAtTime(0.0001, t + decay)
	osc.connect(gain).connect(to)
	osc.start(t)
	osc.stop(t + decay + 0.05)
	return osc
}

/** Takes a sound out quickly (or unschedules one that hasn't started). */
function fade(ctx: AudioContext, gain: GainNode, sources: AudioScheduledSourceNode[]) {
	if (ctx.state === "closed") return
	const t = ctx.currentTime
	gain.gain.cancelScheduledValues(t)
	gain.gain.setTargetAtTime(0, t, 0.02)
	for (const s of sources) {
		try {
			s.stop(t + 0.12)
		} catch {}
	}
}

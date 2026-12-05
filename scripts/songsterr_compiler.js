/**
 * OmniTune: Deterministic Songsterr JSON -> alphaTex Compiler
 *
 * Compiles multi-track Songsterr JSON into a single consolidated alphaTex (.atex)
 * document with exact rational duration math, pickup bar (anacrusis) handling,
 * high-to-low tuning verification, tied notes, multi-voice streams, bends, and
 * articulations.
 */

(function(root, factory) {
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = factory();
    } else {
        root.SongsterrCompiler = factory();
    }
})(typeof self !== 'undefined' ? self : this, function() {
    'use strict';

    const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const STANDARD_DURATIONS = [1, 2, 4, 8, 16, 32, 64];

    // Standard tuplet definitions: { n: enters, d: times } -> duration multiplier = d / n
    const KNOWN_TUPLETS = [
        { n: 3, d: 2 },
        { n: 5, d: 4 },
        { n: 6, d: 4 },
        { n: 7, d: 4 },
        { n: 9, d: 8 },
        { n: 10, d: 8 },
        { n: 11, d: 8 },
        { n: 12, d: 8 }
    ];

    function gcd(a, b) {
        a = Math.abs(Math.round(a));
        b = Math.abs(Math.round(b));
        while (b !== 0) {
            const t = b;
            b = a % b;
            a = t;
        }
        return a || 1;
    }

    function reduceFraction(num, den) {
        if (!den) return [0, 1];
        const g = gcd(num, den);
        return [num / g, den / g];
    }

    function addFractions(a, b) {
        return reduceFraction(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
    }

    function compareFractions(a, b) {
        const left = a[0] * b[1];
        const right = b[0] * a[1];
        return left < right ? -1 : (left > right ? 1 : 0);
    }

    function midiToAlphaTexNote(midi) {
        const oct = Math.floor(midi / 12) - 1;
        const pc = ((midi % 12) + 12) % 12;
        return `${PITCH_NAMES[pc]}${oct}`;
    }

    function escapeAlphaTexString(str) {
        return String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    }

    /**
     * Resolve a beat's exact rational duration [num, den] and alphaTex encoding:
     * { code: 1|2|4|8|16|32|64, dots: 0|1|2, tuplet: [n, d] | null, fraction: [num, den] }
     */
    function resolveBeatDuration(beat) {
        // Case 1: Explicit fractional duration [num, den] (e.g. [3, 8], [1, 12], [1, 4])
        if (beat && Array.isArray(beat.duration) && beat.duration.length === 2 && beat.duration[0] > 0 && beat.duration[1] > 0) {
            const [num, den] = reduceFraction(beat.duration[0], beat.duration[1]);

            // 1A: Exact undotted power-of-two duration: 1 / D
            if (num === 1 && STANDARD_DURATIONS.includes(den)) {
                return { code: den, dots: 0, tuplet: null, fraction: [num, den] };
            }

            // 1B: Single-dotted duration: (3 / 2) * (1 / D) = 3 / (2D)
            if (num === 3 && den % 2 === 0 && STANDARD_DURATIONS.includes(den / 2)) {
                return { code: den / 2, dots: 1, tuplet: null, fraction: [num, den] };
            }

            // 1C: Double-dotted duration: (7 / 4) * (1 / D) = 7 / (4D)
            if (num === 7 && den % 4 === 0 && STANDARD_DURATIONS.includes(den / 4)) {
                return { code: den / 4, dots: 2, tuplet: null, fraction: [num, den] };
            }

            // 1D: Standard tuplet of undotted duration: (1 / D) * (d / n)
            for (const tup of KNOWN_TUPLETS) {
                for (const code of STANDARD_DURATIONS) {
                    const [tNum, tDen] = reduceFraction(tup.d, code * tup.n);
                    if (tNum === num && tDen === den) {
                        return { code, dots: 0, tuplet: [tup.n, tup.d], fraction: [num, den] };
                    }
                    // Dotted tuplet: (3 / (2 * code)) * (d / n)
                    const [dtNum, dtDen] = reduceFraction(3 * tup.d, 2 * code * tup.n);
                    if (dtNum === num && dtDen === den) {
                        return { code, dots: 1, tuplet: [tup.n, tup.d], fraction: [num, den] };
                    }
                }
            }

            // Fallback: pick nearest power-of-two duration
            const val = num / den;
            let bestCode = 4;
            let bestErr = Infinity;
            for (const code of STANDARD_DURATIONS) {
                const err = Math.abs(1 / code - val);
                if (err < bestErr) {
                    bestErr = err;
                    bestCode = code;
                }
            }
            return { code: bestCode, dots: 0, tuplet: null, fraction: [num, den] };
        }

        // Case 2: Explicit type + dots + tuplet fields (e.g. { type: 8, dots: 1, tuplet: 3 })
        const rawType = (beat && typeof beat.type === 'number' && STANDARD_DURATIONS.includes(beat.type))
            ? beat.type
            : 4;
        let dots = 0;
        if (beat) {
            if (typeof beat.dots === 'number') dots = Math.max(0, Math.min(2, beat.dots));
            else if (beat.doubleDotted) dots = 2;
            else if (beat.dotted) dots = 1;
        }

        let tuplet = null;
        if (beat && beat.tuplet) {
            if (Array.isArray(beat.tuplet) && beat.tuplet.length === 2) {
                tuplet = [beat.tuplet[0], beat.tuplet[1]];
            } else if (typeof beat.tuplet === 'number' && beat.tuplet > 1) {
                const match = KNOWN_TUPLETS.find(t => t.n === beat.tuplet);
                tuplet = match ? [match.n, match.d] : [beat.tuplet, beat.tuplet - 1];
            }
        }

        // Compute exact fraction for pickup bar summation
        let frac = [1, rawType];
        if (dots === 1) frac = reduceFraction(3, rawType * 2);
        else if (dots === 2) frac = reduceFraction(7, rawType * 4);

        if (tuplet) {
            frac = reduceFraction(frac[0] * tuplet[1], frac[1] * tuplet[0]);
        }

        return { code: rawType, dots, tuplet, fraction: frac };
    }

    /**
     * Normalize a Songsterr tuning array to high-to-low order (String 1 = highest-pitched string).
     * Returns { tuningMidisHighToLow, wasReversed, alphaTexTuning }.
     */
    function normalizeTrackTuning(rawTuning) {
        if (!Array.isArray(rawTuning) || rawTuning.length === 0) {
            const defaultStd = [64, 59, 55, 50, 45, 40]; // E4 B3 G3 D3 A2 E2
            return {
                tuningMidisHighToLow: defaultStd,
                wasReversed: false,
                alphaTexTuning: defaultStd.map(midiToAlphaTexNote)
            };
        }

        const midis = rawTuning.map(v => (typeof v === 'number' ? v : 60));
        // Detect if tuning was supplied low-to-high (e.g., [40, 45, 50, 55, 59, 64])
        // Check first vs last string pitch (also safe for re-entrant ukulele since overall trend check)
        let ascendingPairs = 0;
        let descendingPairs = 0;
        for (let i = 0; i < midis.length - 1; i++) {
            if (midis[i + 1] > midis[i]) ascendingPairs++;
            else if (midis[i + 1] < midis[i]) descendingPairs++;
        }

        const wasReversed = ascendingPairs > descendingPairs;
        const normalized = wasReversed ? midis.slice().reverse() : midis.slice();

        return {
            tuningMidisHighToLow: normalized,
            wasReversed,
            alphaTexTuning: normalized.map(midiToAlphaTexNote)
        };
    }

    /**
     * Detect whether a track's note `string` properties are 0-based (0..N-1) or 1-based (1..N).
     */
    function detectZeroBasedStrings(track) {
        if (!track || !Array.isArray(track.measures)) return false;
        for (const m of track.measures) {
            if (!m || !Array.isArray(m.voices)) continue;
            for (const v of m.voices) {
                if (!v || !Array.isArray(v.beats)) continue;
                for (const b of v.beats) {
                    if (!b || !Array.isArray(b.notes)) continue;
                    for (const n of b.notes) {
                        if (n && n.string === 0) return true;
                    }
                }
            }
        }
        return false;
    }

    /**
     * Map raw Songsterr string coordinate to alphaTex 1-based high-to-low string index (1 = highest).
     */
    function mapStringIndex(rawString, stringCount, isZeroBased, tuningWasReversed) {
        let s = (typeof rawString === 'number') ? rawString : (isZeroBased ? 0 : 1);
        if (isZeroBased) s = s + 1;
        if (tuningWasReversed) {
            s = stringCount - s + 1;
        }
        return Math.max(1, Math.min(stringCount, s));
    }

    /**
     * Convert Songsterr bend points into alphaTex `{b (v1 v2 ...)}` quarter-tone values.
     * Songsterr uses 100 per whole step (50 per semitone); alphaTex uses 2 per semitone (4 per whole step).
     */
    function formatBendPoints(bendField, bendUnitPerSemitone = 50) {
        if (!bendField) return null;
        let points = [];
        if (Array.isArray(bendField)) {
            points = bendField;
        } else if (Array.isArray(bendField.points)) {
            points = bendField.points;
        } else if (typeof bendField.tone === 'number') {
            points = [
                { position: 0, value: 0 },
                { position: 30, value: bendField.tone }
            ];
        }

        if (points.length === 0) return null;

        // Sort by position and convert value to alphaTex quarter-tones
        const sorted = points.slice().sort((a, b) => (a.position || 0) - (b.position || 0));
        const scale = 2 / bendUnitPerSemitone; // e.g., 2 / 50 = 1/25 -> 100 becomes 4 quarter-tones
        const quarterToneValues = sorted.map(pt => {
            const raw = typeof pt.value === 'number' ? pt.value : 0;
            return Math.max(0, Math.round(raw * scale));
        });

        // If all zeros, no actual bend
        if (quarterToneValues.every(v => v === 0)) return null;

        return `b (${quarterToneValues.join(' ')})`;
    }

    /**
     * Compile note-level effects into alphaTex `{ ... }` block (or empty string).
     */
    function formatNoteEffects(note, beat, options) {
        const effects = [];

        const bendToken = formatBendPoints(note.bend, options.bendUnitPerSemitone);
        if (bendToken) effects.push(bendToken);

        if (note.vibrato) effects.push('v');
        if (note.hp || note.hammerOn || note.pullOff) effects.push('h');

        if (note.slide) {
            if (typeof note.slide === 'string') {
                const s = note.slide.toLowerCase();
                if (s === 'shift' || s === 'ss') effects.push('ss');
                else effects.push('sl');
            } else {
                effects.push('sl');
            }
        }

        if (note.palmMute || (beat && beat.palmMute)) effects.push('pm');
        if (note.letRing || (beat && beat.letRing)) effects.push('lr');
        if (note.ghost) effects.push('g');

        return effects.length > 0 ? `{${effects.join(' ')}}` : '';
    }

    /**
     * Compile beat-level effects (`{d}`, `{dd}`, `{tu n d}`).
     */
    function formatBeatEffects(durInfo) {
        const effects = [];
        if (durInfo.dots === 1) effects.push('d');
        else if (durInfo.dots === 2) effects.push('dd');
        if (durInfo.tuplet) {
            effects.push(`tu ${durInfo.tuplet[0]} ${durInfo.tuplet[1]}`);
        }
        return effects.length > 0 ? `{${effects.join(' ')}}` : '';
    }

    /**
     * Extract master tempo map across tracks (barIndex -> bpm) and initial tempo.
     */
    function extractTempoMap(tracks) {
        const tempoByBar = new Map();
        let initialTempo = 120;

        for (let tIdx = 0; tIdx < tracks.length; tIdx++) {
            const tr = tracks[tIdx];
            if (!tr) continue;

            // Automations tempo list (prefer primary track 0, fill missing bars from others)
            const autoTempos = tr.automations && Array.isArray(tr.automations.tempo)
                ? tr.automations.tempo
                : [];
            for (const ev of autoTempos) {
                if (!ev || typeof ev.bpm !== 'number' || ev.bpm <= 0) continue;
                const barIdx = typeof ev.measure === 'number'
                    ? ev.measure
                    : (typeof ev.bar === 'number' ? ev.bar : 0);
                if (!tempoByBar.has(barIdx)) {
                    tempoByBar.set(barIdx, Math.round(ev.bpm));
                }
            }

            // Inline measure.tempo fallback
            if (Array.isArray(tr.measures)) {
                tr.measures.forEach((m, barIdx) => {
                    if (m && typeof m.tempo === 'number' && m.tempo > 0 && !tempoByBar.has(barIdx)) {
                        tempoByBar.set(barIdx, Math.round(m.tempo));
                    }
                });
            }
        }

        if (tempoByBar.has(0)) {
            initialTempo = tempoByBar.get(0);
        }

        return { initialTempo, tempoByBar };
    }

    /**
     * Compute a valid pickup time signature [num, den] matching `sumFrac` if bar 0 is an anacrusis.
     */
    function detectPickupTimeSignature(bar0, declaredTs) {
        if (!bar0 || !Array.isArray(bar0.voices) || bar0.voices.length === 0) return null;
        const firstActiveVoice = bar0.voices.find(v => v && !v.isEmpty && Array.isArray(v.beats) && v.beats.length > 0);
        if (!firstActiveVoice) return null;

        let sum = [0, 1];
        for (const beat of firstActiveVoice.beats) {
            const dur = resolveBeatDuration(beat);
            sum = addFractions(sum, dur.fraction);
        }

        const fullMeasure = reduceFraction(declaredTs[0], declaredTs[1]);
        if (sum[0] > 0 && compareFractions(sum, fullMeasure) < 0) {
            // Normalize pickup denominator to a standard musical power-of-two denominator (4, 8, 16, 32)
            let [pNum, pDen] = sum;
            if (pDen === 1) { pNum *= 4; pDen = 4; }
            else if (pDen === 2) { pNum *= 2; pDen = 4; }
            return [pNum, pDen];
        }
        return null;
    }

    /**
     * Format a single beat in alphaTex notation.
     * Uses `:duration` codes (`:1`, `:2`, `:4`, `:8`, `:16`, `:32`, `:64`) for notes,
     * `r.<duration>` for explicit rests, and separates note-level vs beat-level effects cleanly.
     */
    function compileBeat(beat, context, barState) {
        const dur = resolveBeatDuration(beat);
        const beatFx = formatBeatEffects(dur);
        const notes = Array.isArray(beat.notes)
            ? beat.notes.filter(n => n && !n.rest)
            : [];

        const isRest = Boolean(beat.rest) || notes.length === 0;
        if (isRest) {
            barState.activeDuration = null;
            return `r.${dur.code}${beatFx}`;
        }

        const durPrefix = (barState.activeDuration !== dur.code) ? `:${dur.code} ` : '';
        barState.activeDuration = dur.code;

        const formattedNotes = notes.map(note => {
            const strIdx = mapStringIndex(
                note.string,
                context.stringCount,
                context.isZeroBased,
                context.tuningWasReversed
            );
            const noteFx = formatNoteEffects(note, beat, context.options);

            let base;
            if (note.tie) {
                base = `-.${strIdx}`;
            } else if (note.dead) {
                base = `x.${strIdx}`;
            } else {
                const fret = typeof note.fret === 'number' ? Math.max(0, note.fret) : 0;
                base = `${fret}.${strIdx}`;
            }
            return { base, noteFx };
        });

        if (formattedNotes.length === 1) {
            const { base, noteFx } = formattedNotes[0];
            if (noteFx && beatFx) {
                return `${durPrefix}(${base}${noteFx})${beatFx}`;
            }
            return `${durPrefix}${base}${noteFx}${beatFx}`;
        }

        const chordBody = formattedNotes.map(n => `${n.base}${n.noteFx}`).join(' ');
        return `${durPrefix}(${chordBody})${beatFx}`;
    }

    /**
     * Compile a single bar for a specific voice index.
     */
    function compileBar(measure, voiceIdx, barIdx, state, context) {
        const tokens = [];
        const barState = { activeDuration: null };

        // Bar-level structural metadata is only emitted on voice 0
        if (voiceIdx === 0) {
            // Tempo changes (bar 0 tempo is emitted in score header; mid-song changes emitted here)
            if (context.isPrimaryTrack && barIdx > 0 && context.tempoByBar.has(barIdx)) {
                tokens.push(`\\tempo ${context.tempoByBar.get(barIdx)}`);
            }

            // Time signature handling (including pickup bar on bar 0 -> restore main ts on bar 1)
            const declaredTs = (measure && Array.isArray(measure.signature) && measure.signature.length === 2)
                ? measure.signature
                : null;

            if (barIdx === 0) {
                const mainTs = declaredTs || [4, 4];
                state.mainTs = mainTs;
                if (context.pickupTs) {
                    tokens.push(`\\ts ${context.pickupTs[0]} ${context.pickupTs[1]}`);
                    state.currentTs = context.pickupTs;
                } else {
                    tokens.push(`\\ts ${mainTs[0]} ${mainTs[1]}`);
                    state.currentTs = mainTs;
                }
            } else if (barIdx === 1 && context.pickupTs) {
                const targetTs = declaredTs || state.mainTs || [4, 4];
                tokens.push(`\\ts ${targetTs[0]} ${targetTs[1]}`);
                state.currentTs = targetTs;
            } else if (declaredTs && (declaredTs[0] !== state.currentTs[0] || declaredTs[1] !== state.currentTs[1])) {
                tokens.push(`\\ts ${declaredTs[0]} ${declaredTs[1]}`);
                state.currentTs = declaredTs;
            }

            // Repeat markers & volta endings
            if (measure && measure.repeatStart) {
                tokens.push('\\ro');
            }
            if (measure && Array.isArray(measure.alternateEnding) && measure.alternateEnding.length > 0) {
                tokens.push(`\\ae (${measure.alternateEnding.join(' ')})`);
            }
        }

        const voice = (measure && Array.isArray(measure.voices)) ? measure.voices[voiceIdx] : null;
        const isVoiceEmpty = !voice || voice.isEmpty || !Array.isArray(voice.beats) || voice.beats.length === 0;

        if (isVoiceEmpty) {
            tokens.push('r.1');
        } else {
            for (const beat of voice.beats) {
                tokens.push(compileBeat(beat, context, barState));
            }
        }

        if (voiceIdx === 0 && measure && typeof measure.repeat === 'number' && measure.repeat > 0) {
            // Songsterr `repeat: 2` means play twice -> alphaTex `\rc 2`
            const repeatCount = Math.max(2, Math.round(measure.repeat));
            tokens.push(`\\rc ${repeatCount}`);
        }

        return tokens.join(' ');
    }

    /**
     * Map Songsterr instrument ID / name to General MIDI program number (0..127).
     */
    function resolveMidiProgram(track) {
        if (typeof track.instrumentId === 'number' && track.instrumentId >= 0 && track.instrumentId <= 127) {
            return track.instrumentId;
        }
        const name = String(track.instrument || track.name || '').toLowerCase();
        if (name.includes('bass')) return 33; // Electric Bass (finger)
        if (name.includes('piano') || name.includes('key')) return 0; // Acoustic Grand Piano
        if (name.includes('harmonica')) return 22; // Harmonica
        if (name.includes('overdrive')) return 29;
        if (name.includes('distortion')) return 30;
        if (name.includes('clean')) return 27;
        if (name.includes('nylon')) return 24;
        if (name.includes('acoustic')) return 25;
        return 25; // Acoustic Guitar (steel) default
    }

    /**
     * Main compiler entry point:
     * compileSongsterrToAlphaTex(tracksOrSong, options?) -> string
     */
    function compileSongsterrToAlphaTex(input, options = {}) {
        const opts = Object.assign({
            title: '',
            artist: '',
            bendUnitPerSemitone: 50
        }, options || {});

        let tracks = [];
        let title = opts.title;
        let artist = opts.artist;

        if (Array.isArray(input)) {
            tracks = input;
        } else if (input && Array.isArray(input.tracks)) {
            tracks = input.tracks;
            if (!title && input.title) title = input.title;
            if (!artist && input.artist) artist = input.artist;
        } else if (input && Array.isArray(input.measures)) {
            tracks = [input];
            if (!title && input.name) title = input.name;
        }

        if (tracks.length === 0) {
            throw new Error('compileSongsterrToAlphaTex requires at least one track with measures.');
        }

        const { initialTempo, tempoByBar } = extractTempoMap(tracks);

        // Determine shared pickup bar (anacrusis) from primary track bar 0
        const primaryTrack = tracks[0];
        const primaryBar0 = Array.isArray(primaryTrack.measures) ? primaryTrack.measures[0] : null;
        const primaryMainTs = (primaryBar0 && Array.isArray(primaryBar0.signature) && primaryBar0.signature.length === 2)
            ? primaryBar0.signature
            : [4, 4];
        const pickupTs = detectPickupTimeSignature(primaryBar0, primaryMainTs);

        const lines = [];
        if (title) lines.push(`\\title "${escapeAlphaTexString(title)}"`);
        if (artist) lines.push(`\\artist "${escapeAlphaTexString(artist)}"`);
        lines.push(`\\tempo ${initialTempo}`);
        lines.push('.');

        tracks.forEach((track, trackIdx) => {
            const measures = Array.isArray(track.measures) ? track.measures : [];
            const trackName = track.name || track.instrument || `Track ${trackIdx + 1}`;
            const isPercussion = Boolean(track.isPercussion || track.instrumentId === 1024);

            lines.push(`\\track "${escapeAlphaTexString(trackName)}"`);

            if (isPercussion) {
                lines.push('\\instrument percussion');
            } else {
                const program = resolveMidiProgram(track);
                lines.push(`\\instrument ${program}`);
                const tuningInfo = normalizeTrackTuning(track.tuning);
                lines.push(`\\tuning ${tuningInfo.alphaTexTuning.join(' ')}`);
                if (typeof track.capo === 'number' && track.capo > 0) {
                    lines.push(`\\capo ${track.capo}`);
                }
            }

            const tuningInfo = normalizeTrackTuning(track.tuning);
            const isZeroBased = detectZeroBasedStrings(track);

            // Identify which voice slots (0..3) actually contain non-empty musical content across this track
            const activeVoiceIndices = new Set([0]);
            for (const m of measures) {
                if (!m || !Array.isArray(m.voices)) continue;
                m.voices.forEach((v, vIdx) => {
                    if (v && !v.isEmpty && Array.isArray(v.beats) && v.beats.length > 0) {
                        activeVoiceIndices.add(vIdx);
                    }
                });
            }
            const sortedVoiceIndices = Array.from(activeVoiceIndices).sort((a, b) => a - b);

            const context = {
                stringCount: tuningInfo.tuningMidisHighToLow.length,
                isZeroBased,
                tuningWasReversed: tuningInfo.wasReversed,
                isPrimaryTrack: trackIdx === 0,
                tempoByBar,
                pickupTs,
                options: opts
            };

            sortedVoiceIndices.forEach((voiceIdx, slotIdx) => {
                if (slotIdx > 0) {
                    lines.push('\\voice');
                }
                const state = {
                    mainTs: primaryMainTs,
                    currentTs: pickupTs || primaryMainTs
                };
                const barStrings = measures.map((measure, barIdx) =>
                    compileBar(measure, voiceIdx, barIdx, state, context)
                );
                lines.push(barStrings.join(' |\n'));
            });
        });

        return lines.join('\n');
    }

    return {
        compileSongsterrToAlphaTex,
        resolveBeatDuration,
        normalizeTrackTuning,
        detectPickupTimeSignature,
        formatBendPoints,
        midiToAlphaTexNote
    };
});

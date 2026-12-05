/**
 * OmniTune: Cross-Instrument Projection Engine & Instrument Profiles
 *
 * Decouples alphaTab master score playback from target instrument visualization.
 * Projects concert MIDI pitches, bends, chords, and articulations onto any active
 * OmniTune instrument bank (Guitars, Ukuleles, 10-Hole Diatonic Harmonicas,
 * 12/16-Hole Chromatic Harmonicas, and 7-Octave Piano).
 */

(function(root, factory) {
    if (typeof module !== 'undefined' && module.exports) {
        const defs = require('./tuning_definitions.js');
        const engineMod = require('./tuning_engine.js');
        module.exports = factory(defs, engineMod.TuningEngine);
    } else {
        root.OmniTuneMapper = factory(
            {
                HARMONICA_KEY_OFFSETS: typeof HARMONICA_KEY_OFFSETS !== 'undefined' ? HARMONICA_KEY_OFFSETS : {},
                HARMONICA_MINOR_KEY_OFFSETS: typeof HARMONICA_MINOR_KEY_OFFSETS !== 'undefined' ? HARMONICA_MINOR_KEY_OFFSETS : {},
                HARMONICA_TUNINGS: typeof HARMONICA_TUNINGS !== 'undefined' ? HARMONICA_TUNINGS : {},
                GUITAR_TUNINGS: typeof GUITAR_TUNINGS !== 'undefined' ? GUITAR_TUNINGS : {},
                UKULELE_TUNINGS: typeof UKULELE_TUNINGS !== 'undefined' ? UKULELE_TUNINGS : {},
                CHROMATIC_TUNINGS: typeof CHROMATIC_TUNINGS !== 'undefined' ? CHROMATIC_TUNINGS : {}
            },
            typeof TuningEngine !== 'undefined' ? TuningEngine : null
        );
    }
})(typeof self !== 'undefined' ? self : this, function(defs, tuningEngine) {
    'use strict';

    const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const FLAT_NAMES  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

    function midiToPitchName(midi, useFlats = false) {
        if (typeof midi !== 'number' || !Number.isFinite(midi)) return '?';
        const oct = Math.floor(midi / 12) - 1;
        const pc = ((midi % 12) + 12) % 12;
        const names = useFlats ? FLAT_NAMES : SHARP_NAMES;
        return `${names[pc]}${oct}`;
    }

    function midiToOmniNoteId(midi) {
        if (tuningEngine && typeof tuningEngine.midiToNoteId === 'function') {
            return tuningEngine.midiToNoteId(midi);
        }
        const oct = Math.floor((midi - 12) / 12);
        const pc = ((midi - 12) % 12 + 12) % 12;
        const base = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'][pc];
        const isSharp = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0][pc] === 1;
        return isSharp ? `${base}${oct}s` : `${base}${oct}`;
    }

    function noteToMidiSafe(noteStr) {
        if (tuningEngine && typeof tuningEngine.noteToMidi === 'function') {
            return tuningEngine.noteToMidi(noteStr);
        }
        if (!noteStr || typeof noteStr !== 'string') return null;
        const m = noteStr.trim().match(/^([A-Ga-g])([#b]?)([0-8])([s]?)$/i);
        if (!m) return null;
        const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
        let semi = base;
        if (m[2] === '#' || m[4].toLowerCase() === 's') semi += 1;
        else if (m[2] === 'b') semi -= 1;
        return 12 + parseInt(m[3], 10) * 12 + semi;
    }

    function clonePosition(pos, overrides) {
        return Object.assign({}, pos, overrides || {});
    }

    /**
     * Build a Fretted InstrumentProfile (Guitar 6-string or Ukulele/Bass 4-string).
     */
    function createFrettedProfile(kind, tuningKey, fretsOverride) {
        const isGuitar = kind === 'guitar';
        const catalog = isGuitar ? defs.GUITAR_TUNINGS : defs.UKULELE_TUNINGS;
        const fallbackKey = isGuitar ? 'standard' : 'sopranogcea';
        const key = (tuningKey && catalog[tuningKey]) ? tuningKey : fallbackKey;
        const tuningDef = catalog[key];
        const maxFrets = typeof fretsOverride === 'number' ? fretsOverride : (isGuitar ? 24 : 15);

        // tuningDef.strings is ordered String 1 (highest/top row 0) to String N (lowest/bottom row N-1)
        const openMidis = tuningDef.strings.map(noteToMidiSafe);
        const byMidi = new Map();
        let minMidi = Infinity;
        let maxMidi = -Infinity;

        openMidis.forEach((openMidi, rowIdx) => {
            const stringNum = rowIdx + 1; // 1 = highest pitch string (alphaTex convention)
            for (let fret = 0; fret <= maxFrets; fret++) {
                const midi = openMidi + fret;
                if (midi < minMidi) minMidi = midi;
                if (midi > maxMidi) maxMidi = midi;

                const pos = {
                    id: `str${stringNum}-fret${fret}`,
                    midi,
                    label: `S${stringNum} F${fret}`,
                    action: 'fret',
                    bendSemitones: 0,
                    row: rowIdx,
                    col: fret,
                    string: stringNum,
                    fret,
                    noteId: midiToOmniNoteId(midi)
                };
                if (!byMidi.has(midi)) byMidi.set(midi, []);
                byMidi.get(midi).push(pos);
            }
        });

        return {
            id: `${kind}:${key}`,
            name: `${isGuitar ? 'Guitar' : 'Ukulele'} — ${tuningDef.name}`,
            minMidi,
            maxMidi,
            maxPolyphony: openMidis.length,
            bendCapability: 'up',
            supportsVibrato: true,
            supportsLegatoSlide: true,
            resolvePitch(targetMidi) {
                const list = byMidi.get(targetMidi);
                return list ? list.map(p => clonePosition(p)) : [];
            },
            canPlaySimultaneously(positions) {
                if (!Array.isArray(positions) || positions.length <= 1) return true;
                if (positions.length > openMidis.length) return false;
                const usedStrings = new Set();
                let minFret = Infinity;
                let maxFret = -Infinity;
                for (const p of positions) {
                    if (usedStrings.has(p.string)) return false;
                    usedStrings.add(p.string);
                    if (typeof p.fret === 'number' && p.fret > 0) {
                        if (p.fret < minFret) minFret = p.fret;
                        if (p.fret > maxFret) maxFret = p.fret;
                    }
                }
                // Practical hand-stretch limit across non-open fretted notes
                if (minFret !== Infinity && (maxFret - minFret) > 5) return false;
                return true;
            }
        };
    }

    /**
     * Build a 10-Hole Diatonic Harmonica InstrumentProfile from OmniTune's tuning engine.
     */
    function createDiatonicHarmonicaProfile(type, key, isHalfValved = false) {
        const tuningType = (type && defs.HARMONICA_TUNINGS[type]) ? type : 'diatonicrichter';
        const tuningDef = defs.HARMONICA_TUNINGS[tuningType];
        const effectiveValved = Boolean(isHalfValved);

        const normalizedKey = (key || (tuningDef.isMinor ? (tuningDef.baseKey || 'cm') : 'c')).toLowerCase();
        let offset = 0;
        if (tuningDef.isMinor) {
            const baseKey = (tuningDef.baseKey || 'cm').toLowerCase();
            const baseOffset = (defs.HARMONICA_MINOR_KEY_OFFSETS[baseKey] !== undefined)
                ? defs.HARMONICA_MINOR_KEY_OFFSETS[baseKey]
                : (defs.HARMONICA_KEY_OFFSETS[baseKey] ?? 0);
            const targetOffset = (defs.HARMONICA_MINOR_KEY_OFFSETS[normalizedKey] !== undefined)
                ? defs.HARMONICA_MINOR_KEY_OFFSETS[normalizedKey]
                : (defs.HARMONICA_KEY_OFFSETS[normalizedKey] ?? 0);
            offset = targetOffset - baseOffset;
        } else {
            offset = (defs.HARMONICA_KEY_OFFSETS[normalizedKey] !== undefined)
                ? defs.HARMONICA_KEY_OFFSETS[normalizedKey]
                : (defs.HARMONICA_MINOR_KEY_OFFSETS[normalizedKey] ?? 0);
        }

        const blowMidi = tuningDef.blow.map(n => noteToMidiSafe(n) + offset);
        const drawMidi = tuningDef.draw.map(n => noteToMidiSafe(n) + offset);
        const matrix = tuningEngine.computeHarmonicaMatrix(blowMidi, drawMidi, effectiveValved);

        const byMidi = new Map();
        let minMidi = Infinity;
        let maxMidi = -Infinity;

        for (let r = 0; r < matrix.length; r++) {
            for (let c = 0; c < matrix[r].length; c++) {
                const cell = matrix[r][c];
                if (!cell) continue;

                const hole = c + 1;
                const midi = cell.midi;
                if (midi < minMidi) minMidi = midi;
                if (midi > maxMidi) maxMidi = midi;

                let action = 'blow';
                let bendSemitones = 0;
                let suffix = '';
                let idSuffix = '';
                let isValveBend = false;

                if (cell.type === 'blow') {
                    action = 'blow';
                    suffix = 'B';
                    idSuffix = 'blow';
                } else if (cell.type === 'draw') {
                    action = 'draw';
                    suffix = 'D';
                    idSuffix = 'draw';
                } else if (cell.type === 'draw-bend') {
                    action = 'draw';
                    const depth = r - 3; // row 4 => -1, row 5 => -2, row 6 => -3
                    bendSemitones = -depth;
                    suffix = 'D' + "'".repeat(depth);
                    idSuffix = `draw-bend${depth}`;
                } else if (cell.type === 'blow-bend') {
                    action = 'blow';
                    const depth = 2 - r; // row 1 => -1, row 0 => -2
                    bendSemitones = -depth;
                    suffix = 'B' + "'".repeat(depth);
                    idSuffix = `blow-bend${depth}`;
                } else if (cell.type === 'overblow') {
                    action = 'overblow';
                    bendSemitones = 0;
                    suffix = 'OB';
                    idSuffix = 'overblow';
                } else if (cell.type === 'overdraw') {
                    action = 'overdraw';
                    bendSemitones = 0;
                    suffix = 'OD';
                    idSuffix = 'overdraw';
                } else if (cell.type === 'valve-bend') {
                    // Row 1 = blow valve bend, Row 4 = draw valve bend
                    action = (r < 2) ? 'blow' : 'draw';
                    bendSemitones = -1;
                    isValveBend = true;
                    suffix = (r < 2 ? 'B' : 'D') + 'v';
                    idSuffix = `${action}-vb1`;
                }

                const pos = {
                    id: `hole${hole}-${idSuffix}`,
                    midi,
                    label: `${hole}${suffix}`,
                    action,
                    bendSemitones,
                    isValveBend,
                    row: r,
                    col: c,
                    hole,
                    noteId: cell.name
                };
                if (!byMidi.has(midi)) byMidi.set(midi, []);
                byMidi.get(midi).push(pos);
            }
        }

        // Order each pitch's candidates: natural draw > natural blow > dual-reed bends > valve bends > overblows/overdraws
        const priorityRank = (p) => {
            if (p.action === 'draw' && !p.bendSemitones) return 0;
            if (p.action === 'blow' && !p.bendSemitones) return 0.5;
            if (!p.isValveBend && (p.action === 'blow' || p.action === 'draw')) return 1 + Math.abs(p.bendSemitones || 0);
            if (p.isValveBend) return 5;
            return 8; // overblow / overdraw
        };
        for (const list of byMidi.values()) {
            list.sort((a, b) => priorityRank(a) - priorityRank(b) || a.hole - b.hole);
        }

        return {
            id: `${tuningType}:${normalizedKey}${effectiveValved ? ':valved' : ''}`,
            name: `${tuningDef.name} (${normalizedKey.toUpperCase()})${effectiveValved ? ' [Half-Valved]' : ''}`,
            minMidi,
            maxMidi,
            maxPolyphony: 3, // Adjacent chords (2-3 holes) or 2-hole tongue-block split
            bendCapability: 'down-only',
            supportsVibrato: true,
            supportsLegatoSlide: false,
            resolvePitch(targetMidi) {
                const list = byMidi.get(targetMidi);
                return list ? list.map(p => clonePosition(p)) : [];
            },
            canPlaySimultaneously(positions) {
                if (!Array.isArray(positions) || positions.length <= 1) return true;
                if (positions.length > 3) return false;

                // Must share identical breath direction ('blow' OR 'draw'), unbent reeds only
                const breath = positions[0].action;
                if (breath !== 'blow' && breath !== 'draw') return false;

                const holes = [];
                const seen = new Set();
                for (const p of positions) {
                    if (p.action !== breath) return false; // Rejects simultaneous blow + draw or overblow
                    if (p.bendSemitones && p.bendSemitones !== 0) return false;
                    if (seen.has(p.hole)) return false;
                    seen.add(p.hole);
                    holes.push(p.hole);
                }
                holes.sort((a, b) => a - b);

                // Case A: Contiguous adjacent holes (e.g., 2-3 or 1-2-3 chord)
                const span = holes[holes.length - 1] - holes[0];
                if (span === holes.length - 1) return true;

                // Case B: Valid 2-note tongue-block split (e.g., 1+4 octave, 1+3, 2+5, 1+5 split)
                if (holes.length === 2 && span >= 2 && span <= 4) return true;

                return false;
            }
        };
    }

    /**
     * Build a 12- or 16-Hole Chromatic Harmonica InstrumentProfile.
     */
    function createChromaticHarmonicaProfile(type = 'chromatic12solo', tuningKey = 'c') {
        const typeStr = (type || 'chromatic12solo').toLowerCase();
        const is16 = typeStr.includes('16');
        let family = 'solo';
        if (typeStr.includes('bebop')) family = 'bebop';
        else if (typeStr.includes('c6')) family = 'c6';
        else if (typeStr.includes('power')) family = 'power';

        const def = (defs.CHROMATIC_TUNINGS && defs.CHROMATIC_TUNINGS[family]) || defs.CHROMATIC_TUNINGS.solo;
        const blowBase = is16 ? def.blow16 : def.blow12;
        const drawBase = is16 ? def.draw16 : def.draw12;

        const normKey = (tuningKey || 'c').toLowerCase();
        let offset = 0;
        if (is16) {
            if (normKey === 'c4') offset = 12;
            else if (normKey === 'c3' || normKey === 'c') offset = 0;
            else offset = defs.HARMONICA_KEY_OFFSETS[normKey] ?? 0;
        } else {
            if (normKey === 'c3' || normKey === 'lowc') offset = -12;
            else if (normKey === 'c4' || normKey === 'c') offset = 0;
            else offset = defs.HARMONICA_KEY_OFFSETS[normKey] ?? 0;
        }

        const blowMidi = blowBase.map(n => noteToMidiSafe(n) + offset);
        const drawMidi = drawBase.map(n => noteToMidiSafe(n) + offset);

        // Matches TuningEngine.generateChromaticHtml row layout:
        // Row 0: Blow Slide In (+1), Row 1: Blow Slide Out, Row 2: Draw Slide Out, Row 3: Draw Slide In (+1)
        const rows = [
            { r: 0, midis: blowMidi.map(m => m + 1), action: 'blow', slideIn: true,  suffix: 'B<' },
            { r: 1, midis: blowMidi,                 action: 'blow', slideIn: false, suffix: 'B'  },
            { r: 2, midis: drawMidi,                 action: 'draw', slideIn: false, suffix: 'D'  },
            { r: 3, midis: drawMidi.map(m => m + 1), action: 'draw', slideIn: true,  suffix: 'D<' }
        ];

        const byMidi = new Map();
        let minMidi = Infinity;
        let maxMidi = -Infinity;

        for (const rowDef of rows) {
            rowDef.midis.forEach((midi, c) => {
                const hole = c + 1;
                if (midi < minMidi) minMidi = midi;
                if (midi > maxMidi) maxMidi = midi;
                const pos = {
                    id: `chrom-hole${hole}-${rowDef.action}-${rowDef.slideIn ? 'in' : 'out'}`,
                    midi,
                    label: `${hole}${rowDef.suffix}`,
                    action: rowDef.action,
                    bendSemitones: 0,
                    slideIn: rowDef.slideIn,
                    row: rowDef.r,
                    col: c,
                    hole,
                    noteId: midiToOmniNoteId(midi)
                };
                if (!byMidi.has(midi)) byMidi.set(midi, []);
                byMidi.get(midi).push(pos);
            });
        }

        // Prefer slide-out over slide-in when same pitch exists on both
        for (const list of byMidi.values()) {
            list.sort((a, b) => Number(a.slideIn) - Number(b.slideIn) || a.hole - b.hole);
        }

        return {
            id: `${typeStr}:${normKey}`,
            name: `Chromatic ${is16 ? '16' : '12'} (${def.name}) — ${normKey.toUpperCase()}`,
            minMidi,
            maxMidi,
            maxPolyphony: 3,
            bendCapability: 'both',
            supportsVibrato: true,
            supportsLegatoSlide: false,
            resolvePitch(targetMidi) {
                const list = byMidi.get(targetMidi);
                return list ? list.map(p => clonePosition(p)) : [];
            },
            canPlaySimultaneously(positions) {
                if (!Array.isArray(positions) || positions.length <= 1) return true;
                if (positions.length > 3) return false;
                const breath = positions[0].action;
                const slide = Boolean(positions[0].slideIn);
                const holes = [];
                const seen = new Set();
                for (const p of positions) {
                    if (p.action !== breath) return false;
                    if (Boolean(p.slideIn) !== slide) return false; // Cannot press & release slide simultaneously
                    if (seen.has(p.hole)) return false;
                    seen.add(p.hole);
                    holes.push(p.hole);
                }
                holes.sort((a, b) => a - b);
                const span = holes[holes.length - 1] - holes[0];
                if (span === holes.length - 1) return true;
                if (holes.length === 2 && span >= 2 && span <= 4) return true;
                return false;
            }
        };
    }

    /**
     * Build a Piano / Keyboard InstrumentProfile.
     * Supports:
     *   - 'piano88': Full 88-key grand piano (A0=21..C8=108)
     *   - 'piano61': 61-key horizontal studio keyboard (C2=36..C7=96)
     *   - default ('standard'): 7-octave Compare Instruments grid (C1=24..B7=107)
     */
    function createPianoProfile(options = {}) {
        const variant = typeof options === 'string' ? options : (options && options.variant) || 'standard';
        const is88 = variant === 'piano88';
        const is61 = variant === 'piano61';
        const minMidi = typeof options.minMidi === 'number' ? options.minMidi : (is88 ? 21 : (is61 ? 36 : 24));
        const maxMidi = typeof options.maxMidi === 'number' ? options.maxMidi : (is88 ? 108 : (is61 ? 96 : 107));
        const byMidi = new Map();

        for (let midi = minMidi; midi <= maxMidi; midi++) {
            const noteId = midiToOmniNoteId(midi);
            const oct = Math.floor(midi / 12) - 1;
            const semi = ((midi % 12) + 12) % 12;
            const pos = {
                id: `key-${noteId}`,
                midi,
                label: midiToPitchName(midi),
                action: 'key',
                bendSemitones: 0,
                row: Math.max(0, oct - 1),
                col: semi,
                noteId
            };
            byMidi.set(midi, [pos]);
        }

        const profileName = is88
            ? 'Piano Keyboard (88-Key A0–C8)'
            : (is61 ? 'Piano Keyboard (61-Key C2–C7)' : 'Piano (7 Octaves C1–B7)');

        return {
            id: is88 ? 'piano:piano88' : (is61 ? 'piano:piano61' : 'piano:standard'),
            name: profileName,
            minMidi,
            maxMidi,
            maxPolyphony: 10,
            bendCapability: 'none',
            supportsVibrato: false,
            supportsLegatoSlide: false,
            resolvePitch(targetMidi) {
                const list = byMidi.get(targetMidi);
                return list ? list.map(p => clonePosition(p)) : [];
            },
            canPlaySimultaneously(positions) {
                return !Array.isArray(positions) || positions.length <= 10;
            }
        };
    }

    /**
     * Factory: Build an InstrumentProfile matching any OmniTune bank dropdown configuration.
     */
    function createInstrumentProfileFromBank(type, tuning, isHalfValved = false) {
        const instType = type || 'diatonicrichter';
        if (instType === 'piano88' || ((instType === 'piano' || instType === 'piano61') && tuning === 'piano88')) {
            return createPianoProfile({ variant: 'piano88' });
        }
        if (instType === 'piano61' || (instType === 'piano' && tuning === 'piano61')) {
            return createPianoProfile({ variant: 'piano61' });
        }
        if (instType === 'piano') return createPianoProfile();
        if (instType === 'guitar') return createFrettedProfile('guitar', tuning || 'standard');
        if (instType === 'ukulele') return createFrettedProfile('ukulele', tuning || 'sopranogcea');
        if (instType.startsWith('chromatic12') || instType.startsWith('chromatic16')) {
            return createChromaticHarmonicaProfile(instType, tuning || 'c');
        }
        return createDiatonicHarmonicaProfile(instType, tuning || 'c', Boolean(isHalfValved));
    }

    /**
     * Pre-calculate optimal track-level octave offset (±12n) maximizing in-range
     * playability while strongly preferring the smallest necessary octave shift
     * (e.g. ±1 octave instead of jumping ±2 octaves for marginal edge notes).
     */
    function computeOptimalTrackTranspose(midiPitches, profile) {
        if (!Array.isArray(midiPitches) || midiPitches.length === 0 || !profile) return 0;

        const validPitches = midiPitches.filter(m => typeof m === 'number' && Number.isFinite(m));
        if (validPitches.length === 0) return 0;

        const sorted = validPitches.slice().sort((a, b) => a - b);
        const medianMidi = sorted[Math.floor(sorted.length / 2)];
        const centerMidi = (profile.minMidi + profile.maxMidi) / 2;
        const candidateOctaves = [0, -1, 1, -2, 2, -3, 3, -4, 4];

        let bestShift = 0;
        let bestScore = -Infinity;

        for (const oct of candidateOctaves) {
            const shift = oct * 12;
            let resolvableCount = 0;
            let inRangeCount = 0;
            let distSum = 0;

            for (const m of validPitches) {
                const shifted = m + shift;
                if (shifted >= profile.minMidi && shifted <= profile.maxMidi) {
                    inRangeCount++;
                }
                const positions = profile.resolvePitch(shifted);
                if (positions && positions.length > 0) {
                    resolvableCount++;
                }
                distSum += Math.abs(shifted - centerMidi);
            }

            const resolvableRatio = resolvableCount / validPitches.length;
            const inRangeRatio = inRangeCount / validPitches.length;
            const avgDist = distSum / validPitches.length;
            const shiftedMedian = medianMidi + shift;
            const medianInRangeBonus = (shiftedMedian >= profile.minMidi && shiftedMedian <= profile.maxMidi) ? 1200 : 0;

            // Strongly prefer minimal octave shifts: only take an additional ±12st shift
            // if it materially improves in-range coverage (at least ~18% more playable notes).
            const octavePenalty = Math.abs(oct) * 1800;
            const score = (resolvableRatio * 10000) + (inRangeRatio * 1500) + medianInRangeBonus - octavePenalty - (avgDist * 2);

            if (score > bestScore) {
                bestScore = score;
                bestShift = shift;
            }
        }

        return bestShift;
    }

    /**
     * Extract normalized note data from either an alphaTab Beat/Note object or a plain test fixture.
     */
    function extractBeatNotes(beat) {
        if (!beat || beat.isRest || !Array.isArray(beat.notes) || beat.notes.length === 0) {
            return [];
        }

        const extracted = [];
        for (const note of beat.notes) {
            if (!note || note.isDead) continue;
            // Skip tied continuation notes? No — in beat-by-beat visualization, tied notes continue sounding!
            // Concert MIDI pitch: alphaTab provides note.realValue (integer MIDI)
            const midi = (typeof note.realValue === 'number')
                ? note.realValue
                : (typeof note.midi === 'number' ? note.midi : null);
            if (midi === null || !Number.isFinite(midi)) continue;

            // Compute peak bend delta in semitones:
            // alphaTab note.bendPoints use quarter-tone units (value 2 = 1 semitone, 4 = 2 semitones)
            let bendSemitones = 0;
            if (typeof note.bendSemitones === 'number') {
                bendSemitones = note.bendSemitones;
            } else if (Array.isArray(note.bendPoints) && note.bendPoints.length > 0) {
                let maxVal = 0;
                for (const pt of note.bendPoints) {
                    if (pt && typeof pt.value === 'number' && pt.value > maxVal) {
                        maxVal = pt.value;
                    }
                }
                bendSemitones = maxVal / 2;
            } else if (typeof note.maxBendPoint?.value === 'number') {
                bendSemitones = note.maxBendPoint.value / 2;
            }

            const hasVibrato = Boolean(
                note.hasVibrato ||
                (typeof note.vibrato === 'number' && note.vibrato > 0) ||
                note.vibrato === true ||
                (beat.vibrato && beat.vibrato > 0)
            );

            const hasLegatoSlide = Boolean(
                note.hasLegatoSlide ||
                note.hasSlide ||
                (typeof note.slideOutType === 'number' && note.slideOutType > 0) ||
                (typeof note.slideInType === 'number' && note.slideInType > 0) ||
                (typeof note.slide === 'string' && note.slide.length > 0) ||
                note.slide === true
            );

            extracted.push({
                originalMidi: midi,
                bendSemitones,
                hasVibrato,
                hasLegatoSlide,
                isTieDestination: Boolean(note.isTieDestination || note.tie)
            });
        }
        return extracted;
    }

    /**
     * Distance heuristic between two PlayablePositions for legato/proximity continuity.
     */
    function positionDistance(a, b) {
        if (!a || !b) return 0;
        if (typeof a.hole === 'number' && typeof b.hole === 'number') {
            const holeDist = Math.abs(a.hole - b.hole) * 2.0;
            const breathPenalty = (a.action !== b.action) ? 0.5 : 0;
            return holeDist + breathPenalty;
        }
        if (typeof a.fret === 'number' && typeof b.fret === 'number') {
            const fretDist = Math.abs(a.fret - b.fret);
            const strDist = Math.abs((a.string || 0) - (b.string || 0)) * 1.2;
            return fretDist + strDist;
        }
        return Math.abs((a.midi || 0) - (b.midi || 0)) * 0.25;
    }

    /**
     * Intrinsic playability cost of a single position (lower is better).
     */
    function positionEaseCost(pos) {
        if (!pos) return 100;
        if (pos.action === 'overblow' || pos.action === 'overdraw') return 14;
        if (pos.isValveBend) return 8;
        if ((pos.action === 'blow' || pos.action === 'draw') && pos.bendSemitones) {
            return 2 + Math.abs(pos.bendSemitones) * 1.5;
        }
        // On harmonicas, give natural draw reeds a slight expressivity preference (0 vs 0.75)
        // while keeping it small enough that blow still wins whenever legato/proximity favors it.
        if (typeof pos.hole === 'number' && pos.action === 'blow' && !pos.bendSemitones) {
            return (pos.slideIn ? 2 : 0) + 0.75;
        }
        if (pos.slideIn) return 2;
        if (typeof pos.fret === 'number') {
            // Gently prefer first-to-12th position over extreme high frets when no previous context
            return pos.fret * 0.25;
        }
        return 0;
    }

    /**
     * Score a candidate single position given previous beat positions.
     */
    function scorePosition(pos, prevPositions) {
        let cost = positionEaseCost(pos);
        if (Array.isArray(prevPositions) && prevPositions.length > 0) {
            let minDist = Infinity;
            for (const prev of prevPositions) {
                const d = positionDistance(pos, prev);
                if (d < minDist) minDist = d;
            }
            cost += minDist;
        }
        return cost;
    }

    /**
     * Choose the best single position from a list of candidates.
     */
    function pickBestPosition(candidates, prevPositions) {
        if (!candidates || candidates.length === 0) return null;
        let best = candidates[0];
        let bestCost = scorePosition(best, prevPositions);
        for (let i = 1; i < candidates.length; i++) {
            const c = scorePosition(candidates[i], prevPositions);
            if (c < bestCost) {
                bestCost = c;
                best = candidates[i];
            }
        }
        return best;
    }

    /**
     * Search for the best valid simultaneous voicing across candidate arrays for N notes.
     * Uses bounded backtracking (fast since N <= maxPolyphony <= 10 and candidates per pitch <= 6).
     */
    function findBestSimultaneousVoicing(candidateLists, profile, prevPositions) {
        const n = candidateLists.length;
        if (n === 0) return [];
        if (n > profile.maxPolyphony) return null;

        const validator = typeof profile.canPlaySimultaneously === 'function'
            ? profile.canPlaySimultaneously
            : () => true;

        // Pre-sort each note's candidates by single-note score and cap to top 6
        const trimmed = candidateLists.map(list =>
            list.slice().sort((a, b) => scorePosition(a, prevPositions) - scorePosition(b, prevPositions)).slice(0, 6)
        );

        let bestCombo = null;
        let bestTotalCost = Infinity;
        const current = [];

        function dfs(idx, runningCost) {
            if (runningCost >= bestTotalCost) return;
            if (idx === n) {
                if (validator(current)) {
                    // Add compactness bonus/penalty for chords
                    let spreadCost = 0;
                    if (n > 1 && typeof current[0].fret === 'number') {
                        const frets = current.filter(p => p.fret > 0).map(p => p.fret);
                        if (frets.length > 1) {
                            spreadCost = (Math.max(...frets) - Math.min(...frets)) * 0.5;
                        }
                    } else if (n > 1 && typeof current[0].hole === 'number') {
                        const holes = current.map(p => p.hole);
                        spreadCost = (Math.max(...holes) - Math.min(...holes)) * 0.5;
                    }
                    const total = runningCost + spreadCost;
                    if (total < bestTotalCost) {
                        bestTotalCost = total;
                        bestCombo = current.slice();
                    }
                }
                return;
            }

            for (const cand of trimmed[idx]) {
                current.push(cand);
                // Early pruning for partial compatibility on string conflicts / breath conflicts
                let partialOk = true;
                if (current.length > 1) {
                    const prev = current[current.length - 2];
                    if (typeof cand.string === 'number' && current.slice(0, -1).some(p => p.string === cand.string)) {
                        partialOk = false;
                    } else if (typeof cand.hole === 'number') {
                        if (current.slice(0, -1).some(p => p.hole === cand.hole)) partialOk = false;
                        if (prev.action !== cand.action) partialOk = false;
                    }
                }
                if (partialOk) {
                    dfs(idx + 1, runningCost + scorePosition(cand, prevPositions));
                }
                current.pop();
            }
        }

        dfs(0, 0);
        return bestCombo;
    }

    /**
     * InstrumentMapper: Stateful beat-by-beat cross-instrument projector.
     * Implements the 4-step pipeline from Section 3 of the Omnitune spec.
     */
    class InstrumentMapper {
        constructor(options = {}) {
            this.outOfRangeStrategy = options.outOfRangeStrategy || 'octave-fold';
            this.polyphonyPriority = options.polyphonyPriority || 'top-note';
            this.globalTransposeSemitones = typeof options.globalTransposeSemitones === 'number'
                ? options.globalTransposeSemitones
                : 0;
            this.previousPositions = [];
        }

        reset() {
            this.previousPositions = [];
        }

        setOptions(options = {}) {
            if (options.outOfRangeStrategy) this.outOfRangeStrategy = options.outOfRangeStrategy;
            if (options.polyphonyPriority) this.polyphonyPriority = options.polyphonyPriority;
            if (typeof options.globalTransposeSemitones === 'number') {
                this.globalTransposeSemitones = options.globalTransposeSemitones;
            }
        }

        /**
         * Map a single beat (alphaTab Beat or plain Beat-like object) onto `profile`.
         */
        mapBeat(beat, profile, overrideOptions = {}) {
            const tick = (beat && typeof beat.absolutePlaybackStart === 'number')
                ? beat.absolutePlaybackStart
                : (beat && typeof beat.tick === 'number' ? beat.tick : 0);

            const strategy = overrideOptions.outOfRangeStrategy || this.outOfRangeStrategy;
            const priority = overrideOptions.polyphonyPriority || this.polyphonyPriority;
            const globalOffset = (typeof overrideOptions.globalTransposeSemitones === 'number')
                ? overrideOptions.globalTransposeSemitones
                : this.globalTransposeSemitones;

            const rawNotes = extractBeatNotes(beat);
            if (!profile || rawNotes.length === 0) {
                return {
                    tick,
                    isRest: true,
                    activePositions: [],
                    ghostPositions: [],
                    warnings: []
                };
            }

            const warnings = [];
            const resolvedItems = []; // { originalMidi, resolvedMidi, candidates, attachedBend, hasVibrato, hasLegatoSlide, octaveShift }

            for (const note of rawNotes) {
                let targetMidi = note.originalMidi;
                let attachedBend = 0;

                // -----------------------------------------------------------------
                // STEP 1: Pitch Resolution & Bend Remapping
                // -----------------------------------------------------------------
                if (note.bendSemitones && note.bendSemitones > 0) {
                    if (profile.bendCapability === 'up' || profile.bendCapability === 'both') {
                        attachedBend = note.bendSemitones;
                    } else if (profile.bendCapability === 'down-only') {
                        const bendTargetMidi = Math.round(note.originalMidi + note.bendSemitones);
                        targetMidi = bendTargetMidi;
                        warnings.push({
                            type: 'bend-remapped',
                            originalMidi: note.originalMidi,
                            resolvedMidi: bendTargetMidi,
                            detail: `Upward bend ${midiToPitchName(note.originalMidi)} (+${note.bendSemitones}st) remapped to target pitch ${midiToPitchName(bendTargetMidi)} for downward-only bends`
                        });
                    } else if (profile.bendCapability === 'none') {
                        attachedBend = 0;
                        warnings.push({
                            type: 'articulation-unsupported',
                            originalMidi: note.originalMidi,
                            resolvedMidi: note.originalMidi,
                            detail: `Continuous pitch bend (+${note.bendSemitones}st) ignored on fixed-pitch instrument`
                        });
                    }
                }

                // -----------------------------------------------------------------
                // STEP 2: Out-of-Range Handling (minMidi / maxMidi)
                // -----------------------------------------------------------------
                const preRangeMidi = targetMidi;
                let octaveShift = 0;

                if (strategy === 'global-transpose') {
                    if (globalOffset !== 0) {
                        targetMidi += globalOffset;
                        octaveShift = globalOffset;
                        warnings.push({
                            type: 'octave-shifted',
                            originalMidi: preRangeMidi,
                            resolvedMidi: targetMidi,
                            detail: `Global track transpose applied (${globalOffset > 0 ? '+' : ''}${globalOffset} semitones)`
                        });
                    }
                } else if (strategy === 'octave-fold') {
                    while (targetMidi < profile.minMidi) {
                        targetMidi += 12;
                        octaveShift += 12;
                    }
                    while (targetMidi > profile.maxMidi) {
                        targetMidi -= 12;
                        octaveShift -= 12;
                    }
                    if (octaveShift !== 0) {
                        warnings.push({
                            type: 'octave-shifted',
                            originalMidi: preRangeMidi,
                            resolvedMidi: targetMidi,
                            detail: `Octave-folded ${midiToPitchName(preRangeMidi)} → ${midiToPitchName(targetMidi)} (${octaveShift > 0 ? '+' : ''}${octaveShift}st)`
                        });
                    }
                }
                // strategy === 'clamp-warn': keep targetMidi as-is and warn if unplayable

                let candidates = [];
                if (targetMidi >= profile.minMidi && targetMidi <= profile.maxMidi) {
                    candidates = profile.resolvePitch(targetMidi) || [];
                }

                if (candidates.length === 0) {
                    warnings.push({
                        type: 'out-of-range',
                        originalMidi: note.originalMidi,
                        resolvedMidi: targetMidi,
                        detail: `${midiToPitchName(targetMidi)} is not playable on ${profile.name}`
                    });
                    continue;
                }

                // -----------------------------------------------------------------
                // STEP 4 (per-note metadata prep): Unsupported Articulations
                // -----------------------------------------------------------------
                let visualVibrato = false;
                if (note.hasVibrato) {
                    if (profile.supportsVibrato) {
                        visualVibrato = true;
                    } else {
                        warnings.push({
                            type: 'articulation-unsupported',
                            originalMidi: note.originalMidi,
                            resolvedMidi: targetMidi,
                            detail: `Vibrato badge omitted (unsupported on ${profile.name})`
                        });
                    }
                }

                let visualSlide = false;
                if (note.hasLegatoSlide) {
                    if (profile.supportsLegatoSlide) {
                        visualSlide = true;
                    } else {
                        warnings.push({
                            type: 'articulation-unsupported',
                            originalMidi: note.originalMidi,
                            resolvedMidi: targetMidi,
                            detail: `Legato slide badge omitted (unsupported on ${profile.name})`
                        });
                    }
                }

                // Attach resolved visual metadata onto each candidate copy
                const enriched = candidates.map(c => clonePosition(c, {
                    bendSemitones: attachedBend > 0 ? attachedBend : (c.bendSemitones || 0),
                    octaveShift,
                    hasVibrato: visualVibrato,
                    hasLegatoSlide: visualSlide
                }));

                resolvedItems.push({
                    originalMidi: note.originalMidi,
                    resolvedMidi: targetMidi,
                    candidates: enriched
                });
            }

            if (resolvedItems.length === 0) {
                return {
                    tick,
                    isRest: false,
                    activePositions: [],
                    ghostPositions: [],
                    warnings
                };
            }

            // Deduplicate identical resolved MIDI pitches in the same beat (keep first/highest-priority entry)
            const uniqueByMidi = [];
            const seenMidi = new Set();
            for (const item of resolvedItems) {
                if (!seenMidi.has(item.resolvedMidi)) {
                    seenMidi.add(item.resolvedMidi);
                    uniqueByMidi.push(item);
                }
            }

            // -----------------------------------------------------------------
            // STEP 3: Polyphony & Impossible Chord Reduction
            // -----------------------------------------------------------------
            let activePositions = [];
            let ghostPositions = [];

            if (uniqueByMidi.length === 1) {
                const best = pickBestPosition(uniqueByMidi[0].candidates, this.previousPositions);
                if (best) {
                    activePositions.push(clonePosition(best, { isPrimary: true }));
                }
            } else {
                const simultaneous = findBestSimultaneousVoicing(
                    uniqueByMidi.map(it => it.candidates),
                    profile,
                    this.previousPositions
                );

                if (simultaneous && simultaneous.length === uniqueByMidi.length) {
                    activePositions = simultaneous.map(pos => clonePosition(pos, { isPrimary: true }));
                } else {
                    // Impossible chord or exceeds maxPolyphony -> select 1 primary note based on priority
                    let primaryIdx = 0;
                    for (let i = 1; i < uniqueByMidi.length; i++) {
                        if (priority === 'root-note') {
                            if (uniqueByMidi[i].resolvedMidi < uniqueByMidi[primaryIdx].resolvedMidi) {
                                primaryIdx = i;
                            }
                        } else {
                            // default: 'top-note'
                            if (uniqueByMidi[i].resolvedMidi > uniqueByMidi[primaryIdx].resolvedMidi) {
                                primaryIdx = i;
                            }
                        }
                    }

                    const primaryItem = uniqueByMidi[primaryIdx];
                    const primaryPos = pickBestPosition(primaryItem.candidates, this.previousPositions);
                    if (primaryPos) {
                        activePositions.push(clonePosition(primaryPos, { isPrimary: true }));
                    }

                    for (let i = 0; i < uniqueByMidi.length; i++) {
                        if (i === primaryIdx) continue;
                        const ghostPos = pickBestPosition(uniqueByMidi[i].candidates, this.previousPositions);
                        if (ghostPos) {
                            ghostPositions.push(clonePosition(ghostPos, { isPrimary: false }));
                        }
                    }

                    warnings.push({
                        type: 'polyphony-reduced',
                        originalMidi: primaryItem.originalMidi,
                        resolvedMidi: primaryItem.resolvedMidi,
                        detail: `Reduced ${uniqueByMidi.length}-note chord to ${priority === 'root-note' ? 'root' : 'top'} note (${midiToPitchName(primaryItem.resolvedMidi)}); ${ghostPositions.length} harmony tone(s) shown as ghost markers`
                    });
                }
            }

            if (activePositions.length > 0) {
                this.previousPositions = activePositions;
            }

            return {
                tick,
                isRest: false,
                activePositions,
                ghostPositions,
                warnings
            };
        }
    }

    return {
        InstrumentMapper,
        createInstrumentProfileFromBank,
        createFrettedProfile,
        createDiatonicHarmonicaProfile,
        createChromaticHarmonicaProfile,
        createPianoProfile,
        computeOptimalTrackTranspose,
        midiToPitchName,
        midiToOmniNoteId
    };
});

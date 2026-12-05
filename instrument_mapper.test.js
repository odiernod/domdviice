/**
 * Unit Tests for OmniTune InstrumentProfile & InstrumentMapper (Milestone 1)
 */

const {
    InstrumentMapper,
    createInstrumentProfileFromBank,
    computeOptimalTrackTranspose
} = require('./scripts/instrument_mapper.js');

let failures = 0;
function assert(cond, msg) {
    if (!cond) {
        console.error('FAIL: ' + msg);
        failures++;
    } else {
        console.log('PASS: ' + msg);
    }
}

console.log('--- TEST 1: Instrument Profile Construction (All Key OmniTune Instruments) ---');
const stdGuitar = createInstrumentProfileFromBank('guitar', 'standard');
const allFourthsGuitar = createInstrumentProfileFromBank('guitar', 'allfourth');
const symGuitar = createInstrumentProfileFromBank('guitar', 'bebebe'); // B1-E2-B2-E3-B3-E4
const richterC = createInstrumentProfileFromBank('diatonicrichter', 'c', false);
const wildeC = createInstrumentProfileFromBank('diatonicwildetuned', 'c', false);
const wildeMinorAm = createInstrumentProfileFromBank('diatonicwildeminor', 'am', false);
const dorianShredC = createInstrumentProfileFromBank('dorianwildealtered', 'c', false);
const shredMinorAm = createInstrumentProfileFromBank('domshredwildeminor', 'am', false);
const paddyWildeC = createInstrumentProfileFromBank('paddywildetuned', 'c', false);
const chrom12C = createInstrumentProfileFromBank('chromatic12solo', 'c', false);
const piano = createInstrumentProfileFromBank('piano', 'standard');
const piano61 = createInstrumentProfileFromBank('piano', 'piano61');
const piano88 = createInstrumentProfileFromBank('piano', 'piano88');

assert(stdGuitar.minMidi === 40 && stdGuitar.maxMidi === 88, 'Standard Guitar range E2(40)..E6(88)');
assert(stdGuitar.bendCapability === 'up' && stdGuitar.maxPolyphony === 6, 'Standard Guitar upward bend & 6-voice polyphony');
assert(allFourthsGuitar.resolvePitch(65).some(p => p.string === 1 && p.fret === 0), 'All-Fourths Guitar open string 1 is F4(65)');
assert(symGuitar.minMidi === 35 && symGuitar.resolvePitch(35).some(p => p.string === 6 && p.fret === 0), 'Symmetrical Guitar BEBEBE low string 6 is B1(35)');
assert(richterC.bendCapability === 'down-only' && richterC.minMidi === 60, 'Richter C is down-only bend with minMidi C4(60)');
assert(wildeC.resolvePitch(81).length > 0 && wildeMinorAm.resolvePitch(62).length > 0, 'Wilde and Wilde Minor profiles resolve pitches');
assert(dorianShredC.resolvePitch(70).some(p => p.hole === 3 && p.action === 'draw'), 'Dorian Shred C has Bb4(70) on hole 3 draw');
assert(shredMinorAm.resolvePitch(69).length > 0 && paddyWildeC.resolvePitch(69).some(p => p.hole === 3 && p.action === 'blow'), 'Shred Minor & Paddy Wilde resolve expected notes');
assert(chrom12C.bendCapability === 'both' && chrom12C.resolvePitch(61).some(p => p.slideIn === true), 'Chromatic 12 Solo resolves C#4(61) with slideIn');
assert(piano.bendCapability === 'none' && !piano.supportsVibrato && !piano.supportsLegatoSlide, 'Piano is fixed-pitch without vibrato or legato slide');
assert(piano61.minMidi === 36 && piano61.maxMidi === 96 && piano61.resolvePitch(36).length === 1 && piano61.resolvePitch(96).length === 1 && piano61.resolvePitch(97).length === 0, '61-Key Studio Piano covers exact range C2(36)..C7(96)');
assert(piano88.minMidi === 21 && piano88.maxMidi === 108 && piano88.resolvePitch(21).length === 1 && piano88.resolvePitch(108).length === 1 && piano88.resolvePitch(20).length === 0 && piano88.resolvePitch(109).length === 0, '88-Key Grand Piano covers exact range A0(21)..C8(108)');

console.log('\n--- TEST 2: Step 1 — Upward Bend vs. Downward-Only Bend Remapping ---');
{
    const mapper = new InstrumentMapper();
    // Guitar beat: G4 (MIDI 67) bent UP 2 semitones (quarter-tone value = 4 -> target A4 = MIDI 69)
    const bendBeat = {
        absolutePlaybackStart: 480,
        notes: [{ realValue: 67, bendPoints: [{ position: 0, value: 0 }, { position: 30, value: 4 }] }]
    };

    const guitarMapped = mapper.mapBeat(bendBeat, stdGuitar);
    assert(guitarMapped.activePositions.length === 1, 'Guitar maps single bent note');
    assert(guitarMapped.activePositions[0].midi === 67, 'Guitar keeps base pitch G4(67) for upward bend');
    assert(guitarMapped.activePositions[0].bendSemitones === 2, 'Guitar attaches +2 semitone bend indicator');
    assert(guitarMapped.warnings.length === 0, 'Guitar emits no warnings for upward bend');

    // Same guitar bend projected onto C Richter Diatonic Harmonica (bendCapability: 'down-only')
    // G4 (67) + 2st = A4 (69). On C Richter, A4 is Hole 3 Draw bent DOWN 2 semitones (from B4=71)!
    mapper.reset();
    const harpMapped = mapper.mapBeat(bendBeat, richterC);
    assert(harpMapped.activePositions.length === 1, 'Richter harmonica resolves remapped bend target');
    assert(harpMapped.activePositions[0].midi === 69, 'Downward-only harmonica resolves to target A4(69) instead of base G4(67)');
    assert(harpMapped.activePositions[0].hole === 3 && harpMapped.activePositions[0].bendSemitones === -2, 'Richter C resolves A4(69) as Hole 3 Draw double bend (-2st)');
    assert(harpMapped.warnings.some(w => w.type === 'bend-remapped' && w.originalMidi === 67 && w.resolvedMidi === 69), 'Emits bend-remapped warning');

    // Same bend projected onto Paddy Wilde C (where A4=69 is a natural blow reed on Hole 3!)
    mapper.reset();
    const paddyMapped = mapper.mapBeat(bendBeat, paddyWildeC);
    assert(paddyMapped.activePositions[0].midi === 69 && paddyMapped.activePositions[0].action === 'blow' && paddyMapped.activePositions[0].bendSemitones === 0, 'Paddy Wilde resolves bend target A4(69) to natural Hole 3 Blow');
    assert(paddyMapped.warnings.some(w => w.type === 'bend-remapped'), 'Paddy Wilde flags bend-remapped');

    // Same bend on Piano (bendCapability: 'none')
    mapper.reset();
    const pianoMapped = mapper.mapBeat(bendBeat, piano);
    assert(pianoMapped.activePositions[0].midi === 67 && pianoMapped.activePositions[0].bendSemitones === 0, 'Piano ignores continuous bend curve');
    assert(pianoMapped.warnings.some(w => w.type === 'articulation-unsupported'), 'Piano warns bend articulation unsupported');
}

console.log('\n--- TEST 3: Step 2 — Out-of-Range Strategies (Octave Fold, Global Transpose, Clamp Warn) ---');
{
    const lowRiffBeat = { tick: 0, notes: [{ realValue: 40 }] }; // Low E2 (MIDI 40), below C Richter minMidi (60)
    const highBeat = { tick: 960, notes: [{ realValue: 108 }] }; // C8 (MIDI 108), above C Richter maxMidi (96)

    // 3A: octave-fold
    const mapperFold = new InstrumentMapper({ outOfRangeStrategy: 'octave-fold' });
    const foldedLow = mapperFold.mapBeat(lowRiffBeat, richterC);
    assert(foldedLow.activePositions[0].midi === 64, 'Octave-fold shifts E2(40) up +24st to E4(64) on C Richter');
    assert(foldedLow.activePositions[0].octaveShift === 24, 'Octave-fold records octaveShift = +24');
    assert(foldedLow.warnings.some(w => w.type === 'octave-shifted' && w.originalMidi === 40 && w.resolvedMidi === 64), 'Emits octave-shifted warning for low note');

    const foldedHigh = mapperFold.mapBeat(highBeat, richterC);
    assert(foldedHigh.activePositions[0].midi === 96, 'Octave-fold shifts C8(108) down -12st to C7(96)');
    assert(foldedHigh.warnings.some(w => w.type === 'octave-shifted'), 'Emits octave-shifted warning for high note');

    // 3B: global-transpose
    // Track melody in guitar low register: E3(52), G3(55), A3(57), B3(59), D4(62)
    const guitarTrackPitches = [52, 55, 57, 59, 62];
    const optimalOffset = computeOptimalTrackTranspose(guitarTrackPitches, richterC);
    assert(optimalOffset === 12, `Optimal track transpose for E3..D4 onto C Richter is +12st (got ${optimalOffset})`);

    // High melody slightly above C Richter top (C7=96): should transpose down ONLY 1 octave (-12st), NOT -24st!
    const highTrackPitches = [76, 79, 81, 84, 88, 91, 96, 100, 103];
    const highOffset = computeOptimalTrackTranspose(highTrackPitches, richterC);
    assert(highOffset === -12, `High melody transposes down only 1 octave (-12st) onto C Richter (got ${highOffset})`);

    // Wide guitar chord/arpeggio E2..E5: should prefer +12st (1 octave) rather than over-shifting +24st!
    const wideGuitarPitches = [40, 47, 52, 55, 59, 64, 67, 71, 76];
    const wideOffset = computeOptimalTrackTranspose(wideGuitarPitches, richterC);
    assert(wideOffset === 12, `Wide guitar arpeggio prefers +12st (1 octave) onto C Richter rather than +24st (got ${wideOffset})`);

    const mapperTranspose = new InstrumentMapper({
        outOfRangeStrategy: 'global-transpose',
        globalTransposeSemitones: optimalOffset
    });
    const transposedE3 = mapperTranspose.mapBeat({ tick: 0, notes: [{ realValue: 52 }] }, richterC);
    assert(transposedE3.activePositions[0].midi === 64, 'Global transpose shifts E3(52) -> E4(64)');
    assert(transposedE3.warnings.some(w => w.type === 'octave-shifted'), 'Global transpose emits octave-shifted warning');

    // 3C: clamp-warn
    const mapperClamp = new InstrumentMapper({ outOfRangeStrategy: 'clamp-warn' });
    const clampedLow = mapperClamp.mapBeat(lowRiffBeat, richterC);
    assert(clampedLow.activePositions.length === 0, 'Clamp-warn leaves activePositions empty for unplayable E2(40) on C Richter');
    assert(clampedLow.warnings.some(w => w.type === 'out-of-range' && w.originalMidi === 40), 'Clamp-warn emits out-of-range warning');
}

console.log('\n--- TEST 4: Step 3 — Polyphony, Valid Harmonica Splits & Impossible Chord Reduction ---');
{
    const mapper = new InstrumentMapper({ polyphonyPriority: 'top-note' });

    // 4A: Valid adjacent C Major triad on C Richter: C4(60) + E4(64) + G4(67) -> Holes 1, 2, 3 Blow!
    const cMajorBlowBeat = { tick: 0, notes: [{ realValue: 60 }, { realValue: 64 }, { realValue: 67 }] };
    const blowMapped = mapper.mapBeat(cMajorBlowBeat, richterC);
    assert(blowMapped.activePositions.length === 3, 'C Richter plays C4+E4+G4 simultaneously as 3-hole blow chord');
    assert(blowMapped.activePositions.every(p => p.action === 'blow'), 'All 3 active positions are blow reeds');
    assert(blowMapped.ghostPositions.length === 0, 'No ghost notes for playable blow chord');

    // 4B: Valid tongue-block octave split on C Richter: C4(60) + C5(72) -> Hole 1 Blow + Hole 4 Blow (span 3)
    mapper.reset();
    const octaveSplitBeat = { tick: 480, notes: [{ realValue: 60 }, { realValue: 72 }] };
    const splitMapped = mapper.mapBeat(octaveSplitBeat, richterC);
    assert(splitMapped.activePositions.length === 2, 'C Richter plays C4+C5 as valid 1+4 tongue-block octave split');
    assert(splitMapped.ghostPositions.length === 0, 'Valid tongue-block split has no ghost positions');

    // 4C: Impossible mixed blow+draw dyad on C Richter: C4(60, blow only) + D4(62, draw only)
    mapper.reset();
    const mixedBreathBeat = { tick: 960, notes: [{ realValue: 60 }, { realValue: 62 }] };
    const mixedTop = mapper.mapBeat(mixedBreathBeat, richterC);
    assert(mixedTop.activePositions.length === 1 && mixedTop.activePositions[0].midi === 62, 'Mixed blow+draw reduces to top-note D4(62)');
    assert(mixedTop.ghostPositions.length === 1 && mixedTop.ghostPositions[0].midi === 60, 'Dropped C4(60) placed in ghostPositions');
    assert(mixedTop.warnings.some(w => w.type === 'polyphony-reduced'), 'Emits polyphony-reduced warning for mixed breath');

    // 4D: 6-string guitar E major chord on C Richter -> reduced with root-note vs top-note priority
    const sixStringChord = {
        tick: 1440,
        notes: [
            { realValue: 40 }, // E2 -> folds to E4(64)
            { realValue: 47 }, // B2 -> folds to B4(71)
            { realValue: 52 }, // E3 -> folds to E4(64)
            { realValue: 56 }, // G#3 -> folds to G#4(68)
            { realValue: 59 }, // B3 -> folds to B4(71)
            { realValue: 64 }  // E4(64)
        ]
    };
    const rootMapper = new InstrumentMapper({ polyphonyPriority: 'root-note' });
    const reducedRoot = rootMapper.mapBeat(sixStringChord, richterC);
    assert(reducedRoot.activePositions.length === 1 && reducedRoot.activePositions[0].midi === 64, '6-string chord with root-note selects lowest resolved pitch E4(64)');
    assert(reducedRoot.ghostPositions.length === 2, 'Remaining unique pitches G#4(68) & B4(71) placed in ghostPositions');
    assert(reducedRoot.warnings.some(w => w.type === 'polyphony-reduced'), 'Emits polyphony-reduced warning for 6-string chord on harmonica');

    // Same 6-string guitar chord on Standard Guitar -> playable simultaneously!
    const guitarChordMapper = new InstrumentMapper();
    const guitarChordMapped = guitarChordMapper.mapBeat(sixStringChord, stdGuitar);
    assert(guitarChordMapped.activePositions.length === 6, 'Standard Guitar plays all 6 notes of E major chord simultaneously');
    assert(guitarChordMapped.ghostPositions.length === 0, 'Standard Guitar drops zero chord tones');
}

console.log('\n--- TEST 5: Step 4 — Unsupported Articulations & Rest Handling ---');
{
    const mapper = new InstrumentMapper();
    const expressiveBeat = {
        tick: 1920,
        notes: [{ realValue: 64, vibrato: 1, slideOutType: 1 }]
    };

    const onGuitar = mapper.mapBeat(expressiveBeat, stdGuitar);
    assert(onGuitar.activePositions[0].hasVibrato === true && onGuitar.activePositions[0].hasLegatoSlide === true, 'Guitar preserves both vibrato and legato slide badges');

    mapper.reset();
    const onHarp = mapper.mapBeat(expressiveBeat, richterC);
    assert(onHarp.activePositions[0].hasVibrato === true && onHarp.activePositions[0].hasLegatoSlide === false, 'Diatonic harmonica keeps vibrato, omits legato slide');
    assert(onHarp.warnings.some(w => w.type === 'articulation-unsupported'), 'Diatonic harmonica emits articulation-unsupported for legato slide');

    mapper.reset();
    const onPiano = mapper.mapBeat(expressiveBeat, piano);
    assert(onPiano.activePositions[0].hasVibrato === false && onPiano.activePositions[0].hasLegatoSlide === false, 'Piano omits both vibrato and legato slide');
    assert(onPiano.warnings.filter(w => w.type === 'articulation-unsupported').length === 2, 'Piano emits 2 articulation-unsupported warnings');

    const restMapped = mapper.mapBeat({ tick: 2400, isRest: true, notes: [] }, richterC);
    assert(restMapped.isRest === true && restMapped.activePositions.length === 0 && restMapped.warnings.length === 0, 'Rest beat maps cleanly with isRest=true');
}

console.log('\n--- TEST 6: Legato / Proximity Continuity Across Consecutive Beats ---');
{
    const mapper = new InstrumentMapper();
    // On Standard Guitar, A4 (MIDI 69) exists on string 1 fret 5, string 2 fret 10, string 3 fret 14, etc.
    // First play E5 (MIDI 76 -> string 1 fret 12) or C5 (MIDI 72 -> string 1 fret 8 or string 2 fret 13).
    // Play D4(62) on string 2 fret 3 or string 3 fret 7 -> then E4(64): should stay near previous fret position!
    const b1 = mapper.mapBeat({ tick: 0, notes: [{ realValue: 76 }] }, stdGuitar); // E5: S1 F12 (only ~F12..F17)
    const prevFret = b1.activePositions[0].fret;
    const b2 = mapper.mapBeat({ tick: 480, notes: [{ realValue: 71 }] }, stdGuitar); // B4: S1 F7, S2 F12, S3 F16
    assert(Math.abs(b2.activePositions[0].fret - prevFret) <= 5, `Legato proximity keeps B4 near previous fret ${prevFret} (picked S${b2.activePositions[0].string} F${b2.activePositions[0].fret})`);

    // Harmonica slight draw preference vs legato/proximity blow preference:
    // On C Richter, G4 (MIDI 67) is both Hole 2 Draw (2D) and Hole 3 Blow (3B).
    // 1) Starting cold -> Draw (2D) wins for expressivity.
    const harpCold = new InstrumentMapper();
    const g4Cold = harpCold.mapBeat({ tick: 0, notes: [{ realValue: 67 }] }, richterC);
    assert(g4Cold.activePositions[0].hole === 2 && g4Cold.activePositions[0].action === 'draw', 'Harmonica prefers Draw (2D) for G4 when starting cold');

    // 2) Coming from Hole 4 Blow (C5 = MIDI 72) -> Blow (3B) wins for legato & proximity!
    const harpLegato = new InstrumentMapper();
    harpLegato.mapBeat({ tick: 0, notes: [{ realValue: 72 }] }, richterC); // 4B
    const g4After4B = harpLegato.mapBeat({ tick: 480, notes: [{ realValue: 67 }] }, richterC);
    assert(g4After4B.activePositions[0].hole === 3 && g4After4B.activePositions[0].action === 'blow', 'Harmonica chooses Blow (3B) for G4 after 4B when legato/proximity favors blow');

    // 3) Even when Draw is on a HIGHER hole than Blow (e.g. PowerChromatic 10: D5=74 is 1D and 2B; let's check PowerBender D5=74 is 4D and 5B;
    //    or custom profile where hole 3 blow & hole 4 draw share MIDI 67), Draw still wins cold!
    const customHarp = {
        id: 'test-harp', name: 'Test Harp', minMidi: 60, maxMidi: 84, maxPolyphony: 1,
        bendCapability: 'down-only', supportsVibrato: true, supportsLegatoSlide: false,
        resolvePitch: (m) => m === 67 ? [
            { id: 'hole3-blow', midi: 67, label: '3B', action: 'blow', bendSemitones: 0, hole: 3 },
            { id: 'hole4-draw', midi: 67, label: '4D', action: 'draw', bendSemitones: 0, hole: 4 }
        ] : []
    };
    const customMapper = new InstrumentMapper();
    const customG4 = customMapper.mapBeat({ tick: 0, notes: [{ realValue: 67 }] }, customHarp);
    assert(customG4.activePositions[0].action === 'draw' && customG4.activePositions[0].hole === 4, 'Draw wins over Blow on cold start even when Draw is on a higher hole');
}

console.log('\n================================');
if (failures === 0) {
    console.log('ALL INSTRUMENT MAPPER TESTS PASSED!');
} else {
    console.error(`TOTAL FAILURES: ${failures}`);
    process.exit(1);
}

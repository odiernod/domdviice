/**
 * Unit Tests for Songsterr JSON -> alphaTex Compiler (Milestone 2)
 */

const {
    compileSongsterrToAlphaTex,
    resolveBeatDuration,
    normalizeTrackTuning,
    detectPickupTimeSignature,
    formatBendPoints
} = require('./scripts/songsterr_compiler.js');

let failures = 0;
function assert(cond, msg) {
    if (!cond) {
        console.error('FAIL: ' + msg);
        failures++;
    } else {
        console.log('PASS: ' + msg);
    }
}

console.log('--- TEST 1: Fractional Durations, Dots & Tuplets ---');
{
    const q = resolveBeatDuration({ duration: [1, 4] });
    assert(q.code === 4 && q.dots === 0 && q.tuplet === null, '[1,4] -> quarter note');

    const dq = resolveBeatDuration({ duration: [3, 8] });
    assert(dq.code === 4 && dq.dots === 1 && dq.tuplet === null, '[3,8] -> dotted quarter');

    const ddq = resolveBeatDuration({ duration: [7, 16] });
    assert(ddq.code === 4 && ddq.dots === 2 && ddq.tuplet === null, '[7,16] -> double-dotted quarter');

    const eighthTrip = resolveBeatDuration({ duration: [1, 12] });
    assert(eighthTrip.code === 8 && eighthTrip.tuplet[0] === 3 && eighthTrip.tuplet[1] === 2, '[1,12] -> eighth triplet {tu 3 2}');

    const quarterTrip = resolveBeatDuration({ duration: [1, 6] });
    assert(quarterTrip.code === 4 && quarterTrip.tuplet[0] === 3 && quarterTrip.tuplet[1] === 2, '[1,6] -> quarter triplet {tu 3 2}');

    const sixteenthTrip = resolveBeatDuration({ duration: [1, 24] });
    assert(sixteenthTrip.code === 16 && sixteenthTrip.tuplet[0] === 3 && sixteenthTrip.tuplet[1] === 2, '[1,24] -> sixteenth triplet {tu 3 2}');

    const quintuplet = resolveBeatDuration({ duration: [1, 20] });
    assert(quintuplet.code === 16 && quintuplet.tuplet[0] === 5 && quintuplet.tuplet[1] === 4, '[1,20] -> sixteenth quintuplet {tu 5 4}');

    const byType = resolveBeatDuration({ type: 8, dots: 1 });
    assert(byType.code === 8 && byType.dots === 1 && byType.fraction[0] === 3 && byType.fraction[1] === 16, 'type:8 dots:1 -> 3/16');
}

console.log('\n--- TEST 2: String Indexing & High-to-Low Tuning Verification ---');
{
    // Standard tuning already high-to-low: E4(64), B3(59), G3(55), D3(50), A2(45), E2(40)
    const std = normalizeTrackTuning([64, 59, 55, 50, 45, 40]);
    assert(std.wasReversed === false, 'Standard high-to-low tuning not reversed');
    assert(std.alphaTexTuning.join(' ') === 'E4 B3 G3 D3 A2 E2', 'Standard alphaTex tuning string');

    // Symmetrical B1-E2-B2-E3-B3-E4 supplied low-to-high -> must reverse to E4 B3 E3 B2 E2 B1!
    const symLowToHigh = normalizeTrackTuning([35, 40, 47, 52, 59, 64]);
    assert(symLowToHigh.wasReversed === true, 'Low-to-high BEBEBE tuning detected and reversed');
    assert(symLowToHigh.alphaTexTuning.join(' ') === 'E4 B3 E3 B2 E2 B1', 'BEBEBE alphaTex tuning emitted high-to-low');
}

console.log('\n--- TEST 3: Bend Scaling (Songsterr 50/semitone -> alphaTex Quarter-Tones) ---');
{
    const fullBend = formatBendPoints([{ position: 0, value: 0 }, { position: 30, value: 100 }, { position: 60, value: 0 }]);
    assert(fullBend === 'b (0 4 0)', `100-unit whole-step bend & release -> b (0 4 0) (got ${fullBend})`);

    const halfBend = formatBendPoints({ points: [{ position: 0, value: 0 }, { position: 60, value: 50 }] });
    assert(halfBend === 'b (0 2)', `50-unit half-step bend -> b (0 2) (got ${halfBend})`);
}

console.log('\n--- TEST 4: Full Multi-Track Fixture (Pickup Bar, Tempo Map, Ties, Tuplets, Voices, Bends, Articulations) ---');
{
    const multiTrackFixture = {
        title: 'Blues Pickup & Multi-Voice Fixture',
        artist: 'OmniTune Suite',
        tracks: [
            {
                name: 'Lead Guitar',
                instrument: 'Overdrive Guitar',
                instrumentId: 29,
                tuning: [64, 59, 55, 50, 45, 40], // High-to-low E4..E2
                automations: {
                    tempo: [
                        { measure: 0, bpm: 112 },
                        { measure: 2, bpm: 128 }
                    ]
                },
                measures: [
                    // Bar 0: Pickup bar (anacrusis) = two eighth notes (1/4 total) in declared 4/4!
                    {
                        signature: [4, 4],
                        voices: [
                            {
                                beats: [
                                    { duration: [1, 8], notes: [{ fret: 5, string: 0, hp: true }] },
                                    { duration: [1, 8], notes: [{ fret: 7, string: 0 }] }
                                ]
                            },
                            { isEmpty: true, beats: [] }
                        ]
                    },
                    // Bar 1: Main 4/4 bar with dotted quarter, bend + vibrato, tied continuation, and eighth triplet + multi-voice bass
                    {
                        signature: [4, 4],
                        voices: [
                            {
                                beats: [
                                    {
                                        duration: [3, 8],
                                        notes: [{
                                            fret: 8,
                                            string: 1,
                                            vibrato: true,
                                            bend: { points: [{ position: 0, value: 0 }, { position: 30, value: 100 }] }
                                        }]
                                    },
                                    {
                                        duration: [1, 8],
                                        notes: [{ fret: 8, string: 1, tie: true }]
                                    },
                                    {
                                        duration: [1, 4],
                                        rest: true,
                                        notes: []
                                    },
                                    // Three eighth triplets = 1/4 beat
                                    { duration: [1, 12], notes: [{ fret: 5, string: 0, slide: 'legato' }] },
                                    { duration: [1, 12], notes: [{ fret: 7, string: 0 }] },
                                    { duration: [1, 12], notes: [{ fret: 8, string: 0 }] }
                                ]
                            },
                            // Voice 2: Independent half-note low E drone
                            {
                                isEmpty: false,
                                beats: [
                                    { duration: [1, 2], palmMute: true, notes: [{ fret: 0, string: 5 }] },
                                    { duration: [1, 2], notes: [{ fret: 0, string: 5 }] }
                                ]
                            },
                            // Voice 3: Empty (should be filtered out)
                            { isEmpty: true, beats: [] }
                        ]
                    },
                    // Bar 2: Tempo change to 128 BPM + chord + shift slide
                    {
                        signature: [4, 4],
                        voices: [
                            {
                                beats: [
                                    {
                                        duration: [1, 2],
                                        notes: [
                                            { fret: 0, string: 5 },
                                            { fret: 2, string: 4 },
                                            { fret: 2, string: 3 },
                                            { fret: 1, string: 2 }
                                        ]
                                    },
                                    { duration: [1, 2], notes: [{ fret: 12, string: 0, slide: 'shift' }] }
                                ]
                            }
                        ]
                    }
                ]
            },
            // Track 2: 4-string Bass supplied with LOW-to-HIGH tuning [28, 33, 38, 43] (E1..G2)
            {
                name: 'Bass',
                instrument: 'Electric Bass',
                instrumentId: 33,
                tuning: [28, 33, 38, 43],
                measures: [
                    {
                        signature: [4, 4],
                        voices: [{ beats: [{ duration: [1, 4], rest: true }] }]
                    },
                    {
                        signature: [4, 4],
                        voices: [{
                            beats: [
                                { duration: [1, 2], notes: [{ fret: 0, string: 1 }] }, // raw string 1 in low-to-high -> string 4 (lowest E1)!
                                { duration: [1, 2], notes: [{ fret: 3, string: 1 }] }
                            ]
                        }]
                    },
                    {
                        signature: [4, 4],
                        voices: [{ beats: [{ duration: [1, 1], notes: [{ fret: 5, string: 1 }] }] }]
                    }
                ]
            }
        ]
    };

    const atex = compileSongsterrToAlphaTex(multiTrackFixture);
    console.log('\n--- Compiled alphaTex Preview ---\n' + atex + '\n---------------------------------\n');

    // Verify Rule 1: Multi-track consolidation & tempo map
    assert(atex.includes('\\title "Blues Pickup & Multi-Voice Fixture"'), 'Emits title metadata');
    assert(atex.includes('\\tempo 112'), 'Emits initial master tempo 112');
    assert(atex.includes('\\tempo 128'), 'Emits mid-song tempo change 128 at bar 2');
    assert(atex.includes('\\track "Lead Guitar"') && atex.includes('\\track "Bass"'), 'Consolidates both tracks into one .atex file');

    // Verify Rule 2: Pickup bar (1/4) on bar 0, main 4/4 restored on bar 1
    const leadSection = atex.split('\\track "Bass"')[0];
    assert(leadSection.includes('\\ts 1 4'), 'Emits temporary \\ts 1 4 for 2-eighth pickup bar');
    assert(leadSection.includes('\\ts 4 4'), 'Restores main \\ts 4 4 on bar 1');
    assert(leadSection.indexOf('\\ts 1 4') < leadSection.indexOf('\\ts 4 4'), 'Pickup \\ts appears before main \\ts');

    // Verify Rule 3: High-to-low tuning & reversed Bass string remapping
    assert(atex.includes('\\tuning E4 B3 G3 D3 A2 E2'), 'Emits standard high-to-low guitar tuning');
    assert(atex.includes('\\tuning G2 D2 A1 E1'), 'Reverses low-to-high bass tuning to high-to-low G2 D2 A1 E1');
    const bassSection = atex.split('\\track "Bass"')[1];
    assert(bassSection.includes('0.4') && bassSection.includes('3.4'), 'Remaps reversed bass string 1 -> string 4 (E1)');

    // Verify Rule 4: Power-of-two duration codes, dots & tuplets
    assert(leadSection.includes(':8 5.1{h} 7.1'), 'Uses :8 duration code and hammer-on {h}');
    assert(leadSection.includes('{d}'), 'Emits dotted modifier {d} for [3,8]');
    assert(leadSection.includes('{tu 3 2}'), 'Emits explicit triplet tuplet {tu 3 2} for [1,12]');

    // Verify Rule 5: Tied notes
    assert(leadSection.includes('-.2'), 'Emits tied continuation -.2 on string 2');

    // Verify Rule 6: Multi-voice bars & explicit rests (and filters empty voice 3!)
    const voiceCount = (leadSection.match(/\\voice/g) || []).length;
    assert(voiceCount === 1, `Emits exactly 1 \\voice separator for 2 active voices, ignoring empty voice 3 (got ${voiceCount})`);
    assert(leadSection.includes('r.4'), 'Emits explicit quarter rest r.4');

    // Verify Rule 7: Bends & articulations
    assert(leadSection.includes('b (0 4)'), 'Emits scaled quarter-tone bend b (0 4)');
    assert(leadSection.includes('v'), 'Emits vibrato {v}');
    assert(leadSection.includes('{sl}'), 'Emits legato slide {sl}');
    assert(leadSection.includes('{ss}'), 'Emits shift slide {ss}');
    assert(leadSection.includes('{pm}'), 'Emits palm mute {pm}');
    assert(leadSection.includes('(0.6 2.5 2.4 1.3)'), 'Emits multi-note guitar chord with 1-based string indices');
}

console.log('\n================================');
if (failures === 0) {
    console.log('ALL SONGSTERR COMPILER TESTS PASSED!');
} else {
    console.error(`TOTAL FAILURES: ${failures}`);
    process.exit(1);
}

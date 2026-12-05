/**
 * Unit Tests for OmniTune alphaTab Player Wrapper & Note-for-Note Stepper (Milestone 3)
 */

const {
    OmniTuneScorePlayer,
    expandPlaybackBarIndices,
    flattenTrackBeats,
    collectTrackMidiPitches,
    DEMO_SCORES
} = require('./scripts/alphatab_player.js');

let failures = 0;
function assert(cond, msg) {
    if (!cond) {
        console.error('FAIL: ' + msg);
        failures++;
    } else {
        console.log('PASS: ' + msg);
    }
}

function createEventSlot() {
    const handlers = [];
    return {
        on(fn) { handlers.push(fn); },
        fire(payload) { handlers.forEach(fn => fn(payload)); }
    };
}

function createMockAlphaTabApi() {
    const calls = {
        tex: [],
        pause: 0,
        play: 0,
        stop: 0,
        renderTracks: [],
        mute: [],
        solo: [],
        volume: [],
        playBeat: []
    };
    const api = {
        calls,
        playerState: 0,
        tickPosition: 0,
        playbackSpeed: 1,
        isLooping: false,
        scoreLoaded: createEventSlot(),
        playerReady: createEventSlot(),
        playerStateChanged: createEventSlot(),
        playedBeatChanged: createEventSlot(),
        beatMouseDown: createEventSlot(),
        error: createEventSlot(),
        tex(str) { calls.tex.push(str); },
        pause() { calls.pause++; api.playerState = 0; },
        play() { calls.play++; api.playerState = 1; },
        playPause() { if (api.playerState === 1) api.pause(); else api.play(); },
        stop() { calls.stop++; api.playerState = 0; api.tickPosition = 0; },
        renderTracks(tracks) { calls.renderTracks.push(tracks); },
        changeTrackMute(tracks, mute) { calls.mute.push({ tracks, mute }); },
        changeTrackSolo(tracks, solo) { calls.solo.push({ tracks, solo }); },
        changeTrackVolume(tracks, vol) { calls.volume.push({ tracks, vol }); },
        playBeat(beat) { calls.playBeat.push(beat); }
    };
    return api;
}

console.log('--- TEST 1: Repeat & Volta Ending Playback Bar Expansion ---');
{
    // Bars: 0 (repeat start), 1 (1st ending + repeat close x2), 2 (2nd ending), 3 (outro)
    const masterBars = [
        { isRepeatStart: true, repeatCount: 0, alternateEndings: 0 },
        { isRepeatStart: false, repeatCount: 2, alternateEndings: 1 }, // bit 0 = 1st pass
        { isRepeatStart: false, repeatCount: 0, alternateEndings: 2 }, // bit 1 = 2nd pass
        { isRepeatStart: false, repeatCount: 0, alternateEndings: 0 }
    ];
    const seq = expandPlaybackBarIndices(masterBars);
    assert(JSON.stringify(seq) === JSON.stringify([0, 1, 0, 2, 3]), `Volta repeat expands to [0,1,0,2,3] (got ${JSON.stringify(seq)})`);
}

console.log('\n--- TEST 2: Beat Flattening (Skips Rests & Merges Simultaneous Multi-Voice Beats) ---');
{
    const beatA = { absolutePlaybackStart: 0, playbackDuration: 480, isRest: false, notes: [{ realValue: 64 }] };
    const beatRest = { absolutePlaybackStart: 480, playbackDuration: 480, isRest: true, notes: [] };
    const beatB = { absolutePlaybackStart: 960, playbackDuration: 480, isRest: false, notes: [{ realValue: 67 }] };
    const beatVoice2SameTick = { absolutePlaybackStart: 0, playbackDuration: 960, isRest: false, notes: [{ realValue: 40 }] };

    const mockScore = {
        masterBars: [{ isRepeatStart: false, repeatCount: 0, alternateEndings: 0 }],
        tracks: [{
            name: 'Guitar',
            staves: [{
                bars: [{
                    voices: [
                        { isEmpty: false, beats: [beatA, beatRest, beatB] },
                        { isEmpty: false, beats: [beatVoice2SameTick] }
                    ]
                }]
            }]
        }]
    };

    const flat = flattenTrackBeats(mockScore, 0);
    assert(flat.length === 2, `Flattens 3 voice-1 beats (1 rest) + 1 simultaneous voice-2 beat into 2 stepping events (got ${flat.length})`);
    assert(flat[0].notes.length === 2, 'Simultaneous multi-voice notes at tick 0 merged into single beat');
    assert(flat[1].absolutePlaybackStart === 960 && flat[1].notes[0].realValue === 67, 'Second stepping beat skips rest and lands at tick 960');
    const pitches = collectTrackMidiPitches(flat);
    assert(JSON.stringify(pitches) === JSON.stringify([64, 40, 67]), 'Collects all concert MIDI pitches for track transpose');
}

console.log('\n--- TEST 3: alphaTab Initialization Config Verification ---');
{
    let capturedSettings = null;
    const mockScrollContainer = { id: 'mock-scroll-shell' };
    const fakeAlphaTab = {
        PlayerMode: { Disabled: 0, EnabledSynthesizer: 2 },
        ScrollMode: { Off: 0, Continuous: 1, OffScreen: 2 },
        AlphaTabApi: function(container, settings) {
            capturedSettings = settings;
            return createMockAlphaTabApi();
        }
    };

    const player = new OmniTuneScorePlayer({
        container: { id: 'mock-container', parentElement: mockScrollContainer },
        scrollElement: mockScrollContainer,
        alphaTab: fakeAlphaTab,
        soundFontUrl: '/custom/grand.sf2'
    });

    assert(capturedSettings.core.includeNoteBounds === true, 'Enables core.includeNoteBounds: true');
    assert(capturedSettings.player.playerMode === 2, 'Enables player.playerMode: EnabledSynthesizer');
    assert(capturedSettings.player.soundFont === '/custom/grand.sf2', 'Passes configurable SoundFont path');
    assert(capturedSettings.player.enableCursor === true, 'Enables player.enableCursor: true');
    assert(capturedSettings.player.enableSeekToClick === true, 'Enables player.enableSeekToClick: true');
    assert(capturedSettings.player.scrollElement === mockScrollContainer, 'Scopes player.scrollElement to the internal score viewport container');
    assert(capturedSettings.player.scrollMode === 1, 'Enables ScrollMode.Continuous inside score viewport');
    assert(player.api !== null, 'Player initializes api instance');
}

console.log('\n--- TEST 4: Sync During Playback, StepNote Pause/Clamp/Tick/Audition & Track Mixer ---');
{
    const mockApi = createMockAlphaTabApi();
    const auditioned = [];
    const beatEvents = [];

    const player = new OmniTuneScorePlayer({
        apiInstance: mockApi,
        onAuditionBeat: beat => auditioned.push(beat)
    });
    player.on('beatChanged', ev => beatEvents.push(ev));

    const b0 = { absolutePlaybackStart: 0, playbackDuration: 480, isRest: false, notes: [{ realValue: 60 }] };
    const b1 = { absolutePlaybackStart: 480, playbackDuration: 480, isRest: false, notes: [{ realValue: 64 }] };
    const b2 = { absolutePlaybackStart: 960, playbackDuration: 480, isRest: false, notes: [{ realValue: 67 }] };

    const track0 = {
        name: 'Lead',
        playbackInfo: { isMute: false, isSolo: false, volume: 16 },
        staves: [{ bars: [{ voices: [{ isEmpty: false, beats: [b0, b1, b2] }] }] }]
    };
    const track1 = {
        name: 'Bass',
        playbackInfo: { isMute: false, isSolo: false, volume: 12 },
        staves: [{ bars: [{ voices: [{ isEmpty: false, beats: [b0] }] }] }]
    };

    mockApi.scoreLoaded.fire({ masterBars: [{}], tracks: [track0, track1] });
    assert(player.flatBeats.length === 3 && player.currentBeatIndex === 0, 'scoreLoaded flattens 3 beats and initializes index to 0');

    // Simulate playback advancing to b1 (index 1)
    mockApi.playerState = 1;
    mockApi.playerStateChanged.fire({ state: 1 });
    mockApi.playedBeatChanged.fire(b1);
    assert(player.currentBeatIndex === 1, 'playedBeatChanged syncs currentBeatIndex to 1 during playback');

    // Step forward (+1) while playing -> must pause, advance to index 2, set tickPosition=960, and audition!
    const stepped = player.stepNote(1);
    assert(mockApi.calls.pause === 1, 'stepNote pauses playback when currently playing');
    assert(player.currentBeatIndex === 2 && stepped.absolutePlaybackStart === 960, 'stepNote(+1) steps cleanly from playback beat 1 to beat 2');
    assert(mockApi.tickPosition === 960, 'stepNote updates api.tickPosition to targetBeat.absolutePlaybackStart');
    assert(auditioned.length === 1 && auditioned[0].absolutePlaybackStart === 960, 'stepNote triggers single-beat audio audition while paused');

    // Clamp upper bound
    player.stepNote(1);
    assert(player.currentBeatIndex === 2, 'stepNote(+1) clamps at last beat');

    // Step backward (-1) twice and clamp lower bound
    player.stepNote(-1);
    assert(player.currentBeatIndex === 1 && mockApi.tickPosition === 480, 'stepNote(-1) steps back to beat 1');
    player.stepNote(-1);
    player.stepNote(-1);
    assert(player.currentBeatIndex === 0 && mockApi.tickPosition === 0, 'stepNote(-1) clamps at beat 0');

    // Track mixer controls
    player.setTrackMute(1, true);
    player.setTrackSolo(0, true);
    player.setTrackVolume(1, 0.5);
    player.selectRenderTrack(1);
    assert(mockApi.calls.mute[0].mute === true && mockApi.calls.mute[0].tracks[0] === track1, 'setTrackMute delegates to api.changeTrackMute');
    assert(mockApi.calls.solo[0].solo === true && mockApi.calls.solo[0].tracks[0] === track0, 'setTrackSolo delegates to api.changeTrackSolo');
    assert(mockApi.calls.volume[0].vol === 0.5, 'setTrackVolume delegates to api.changeTrackVolume');
    assert(mockApi.calls.renderTracks[0][0] === track1 && player.flatBeats.length === 1, 'selectRenderTrack calls api.renderTracks and rebuilds flatBeats');

    // Load Songsterr JSON demo via compiler
    const compiled = player.loadSongsterrJson(DEMO_SCORES.songsterrPickupDemo.content);
    assert(compiled.includes('\\ts 1 4') && mockApi.calls.tex.length === 1, 'loadSongsterrJson compiles pickup bar demo and sends .atex to api.tex()');
}

console.log('\n================================');
if (failures === 0) {
    console.log('ALL ALPHATAB PLAYER TESTS PASSED!');
} else {
    console.error(`TOTAL FAILURES: ${failures}`);
    process.exit(1);
}

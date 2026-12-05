/**
 * OmniTune: alphaTab Player Wrapper, Track Mixer & Note-for-Note Stepping Engine
 *
 * Wraps `@coderline/alphatab` with SoundFont synthesis, click-to-seek, track mixer
 * controls (renderTracks, mute, solo, volume), repeat/volta-aware beat flattening,
 * and ArrowLeft/ArrowRight single-beat stepping with Web Audio / SoundFont auditioning.
 */

(function(root, factory) {
    if (typeof module !== 'undefined' && module.exports) {
        const compiler = require('./songsterr_compiler.js');
        module.exports = factory(compiler);
    } else {
        root.OmniTuneScorePlayerModule = factory(
            typeof SongsterrCompiler !== 'undefined' ? SongsterrCompiler : null
        );
    }
})(typeof self !== 'undefined' ? self : this, function(songsterrCompiler) {
    'use strict';

    const DEFAULT_SOUNDFONT_URL = 'https://cdn.jsdelivr.net/npm/@coderline/alphatab@latest/dist/soundfont/sonivox.sf2';
    const DEFAULT_FONT_DIR = 'https://cdn.jsdelivr.net/npm/@coderline/alphatab@latest/dist/font/';

    const PLAYER_STATE = {
        Paused: 0,
        Playing: 1
    };

    /**
     * Expand masterBars into linear playback bar indices, respecting repeat signs
     * (`isRepeatStart`, `repeatCount`) and volta / alternate endings (`alternateEndings` bitmask).
     */
    function expandPlaybackBarIndices(masterBars) {
        if (!Array.isArray(masterBars) || masterBars.length === 0) return [];

        const sequence = [];
        const total = masterBars.length;
        const maxSteps = Math.max(total * 8, 256); // safety guard against malformed scores
        let i = 0;
        let repeatStartIdx = 0;
        let repeatPass = 1; // 1-based pass counter inside current repeat block
        const visitedRepeats = new Map(); // closeBarIdx -> remaining repeats

        while (i < total && sequence.length < maxSteps) {
            const mb = masterBars[i] || {};

            if (mb.isRepeatStart) {
                if (repeatStartIdx !== i) {
                    repeatStartIdx = i;
                    repeatPass = 1;
                }
            }

            // Handle volta / alternate endings bitmask (bit 0 = 1st ending, bit 1 = 2nd ending, etc.)
            const altMask = typeof mb.alternateEndings === 'number' ? mb.alternateEndings : 0;
            if (altMask > 0) {
                const passBit = 1 << (repeatPass - 1);
                if ((altMask & passBit) === 0) {
                    // Skip bars belonging only to a different volta pass
                    i++;
                    continue;
                }
            }

            sequence.push(i);

            const repeatCount = typeof mb.repeatCount === 'number' ? mb.repeatCount : 0;
            if (repeatCount > 1) {
                const remaining = visitedRepeats.has(i) ? visitedRepeats.get(i) : (repeatCount - 1);
                if (remaining > 0) {
                    visitedRepeats.set(i, remaining - 1);
                    repeatPass++;
                    i = repeatStartIdx;
                    continue;
                } else {
                    visitedRepeats.delete(i);
                    repeatPass = 1;
                    repeatStartIdx = i + 1;
                }
            }

            i++;
        }

        return sequence;
    }

    /**
     * Flatten all non-rest beats of a track in playback order (including repeats & volta endings).
     * Merges simultaneous multi-voice beats at the same playback start tick into a single stepping event.
     */
    function flattenTrackBeats(score, trackIndex = 0) {
        if (!score || !Array.isArray(score.tracks) || !score.tracks[trackIndex]) {
            return [];
        }

        const track = score.tracks[trackIndex];
        const staff = (Array.isArray(track.staves) && track.staves[0]) ? track.staves[0] : null;
        if (!staff || !Array.isArray(staff.bars)) return [];

        const masterBars = Array.isArray(score.masterBars) && score.masterBars.length > 0
            ? score.masterBars
            : staff.bars.map((_, idx) => ({ index: idx }));

        const playbackOrder = expandPlaybackBarIndices(masterBars);
        const flat = [];

        // Track cumulative tick offset across repeated passes so each occurrence has a monotonic sequence
        for (let passOrderIdx = 0; passOrderIdx < playbackOrder.length; passOrderIdx++) {
            const barIdx = playbackOrder[passOrderIdx];
            const bar = staff.bars[barIdx];
            if (!bar || !Array.isArray(bar.voices)) continue;

            // Collect non-rest beats from all active voices in this bar, grouping by beat start tick
            const byTick = new Map();
            for (const voice of bar.voices) {
                if (!voice || voice.isEmpty || !Array.isArray(voice.beats)) continue;
                for (const beat of voice.beats) {
                    if (!beat || beat.isRest) continue;
                    const notes = Array.isArray(beat.notes) ? beat.notes.filter(Boolean) : [];
                    if (notes.length === 0) continue;

                    const tick = (typeof beat.absolutePlaybackStart === 'number')
                        ? beat.absolutePlaybackStart
                        : (typeof beat.playbackStart === 'number' ? beat.playbackStart : 0);

                    if (!byTick.has(tick)) {
                        byTick.set(tick, {
                            beat,
                            tick,
                            barIndex: barIdx,
                            passOrderIndex: passOrderIdx,
                            playbackDuration: typeof beat.playbackDuration === 'number' ? beat.playbackDuration : 480,
                            notes: notes.slice()
                        });
                    } else {
                        const existing = byTick.get(tick);
                        existing.notes.push(...notes);
                    }
                }
            }

            const sortedEntries = Array.from(byTick.values()).sort((a, b) => a.tick - b.tick);
            for (const entry of sortedEntries) {
                // Create a lightweight stepping view that preserves original beat reference and merged notes
                flat.push({
                    originalBeat: entry.beat,
                    absolutePlaybackStart: entry.tick,
                    playbackDuration: entry.playbackDuration,
                    barIndex: entry.barIndex,
                    isRest: false,
                    notes: entry.notes
                });
            }
        }

        return flat;
    }

    /**
     * Collect all concert MIDI pitches from a flattened beat list (for global-transpose calculation).
     */
    function collectTrackMidiPitches(flatBeats) {
        const midis = [];
        if (!Array.isArray(flatBeats)) return midis;
        for (const b of flatBeats) {
            if (!b || !Array.isArray(b.notes)) continue;
            for (const n of b.notes) {
                const m = (typeof n.realValue === 'number') ? n.realValue : (typeof n.midi === 'number' ? n.midi : null);
                if (m !== null && Number.isFinite(m)) midis.push(m);
            }
        }
        return midis;
    }

    /**
     * Built-in demonstration scores so OmniTune Score Player works out-of-the-box.
     */
    const DEMO_SCORES = {
        bluesBendDemo: {
            id: 'bluesBendDemo',
            name: 'Blues Riff & Bends (Guitar + Bass)',
            format: 'atex',
            content: [
                '\\title "OmniTune Blues Riff & Bends Demo"',
                '\\artist "OmniTune"',
                '\\tempo 96',
                '.',
                '\\track "Lead Guitar"',
                '\\instrument 29',
                '\\tuning E4 B3 G3 D3 A2 E2',
                '\\ts 4 4 :8 5.4 7.4 :4 5.3 7.3{b (0 4) v} |',
                ':8 8.2{sl} 5.1 8.2 5.2 :4 7.3{b (0 2)} 5.3 |',
                ':2 (0.6 2.5 2.4 1.3 0.2 0.1) :4 7.3{b (0 4)} 5.3{v} |',
                ':4 (3.6 2.5 0.4 0.3 0.2 3.1) :8 5.2 8.2 :4 5.1{v}',
                '\\track "Blues Bass"',
                '\\instrument 33',
                '\\tuning G2 D2 A1 E1',
                '\\ts 4 4 :4 5.4 0.3 3.3 4.3 |',
                ':4 5.3 3.3 0.3 5.4 |',
                ':4 0.4 4.4 2.3 0.3 |',
                ':4 3.4 2.3 5.3 3.4'
            ].join('\n')
        },
        songsterrPickupDemo: {
            id: 'songsterrPickupDemo',
            name: 'Pickup Bar & Triplets (Songsterr JSON)',
            format: 'songsterr',
            content: {
                title: 'Anacrusis & Triplets Study (Songsterr JSON)',
                artist: 'OmniTune Compiler Fixture',
                tracks: [
                    {
                        name: 'Clean Guitar',
                        instrument: 'Clean Guitar',
                        instrumentId: 27,
                        tuning: [64, 59, 55, 50, 45, 40],
                        automations: {
                            tempo: [
                                { measure: 0, bpm: 104 },
                                { measure: 2, bpm: 116 }
                            ]
                        },
                        measures: [
                            // Bar 0: Pickup bar (two 8th notes = 1/4 in 4/4)
                            {
                                signature: [4, 4],
                                voices: [{
                                    beats: [
                                        { duration: [1, 8], notes: [{ fret: 5, string: 0, hp: true }] },
                                        { duration: [1, 8], notes: [{ fret: 7, string: 0 }] }
                                    ]
                                }]
                            },
                            // Bar 1: Dotted quarter + tied 8th + quarter rest + 8th triplets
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
                                            { duration: [1, 8], notes: [{ fret: 8, string: 1, tie: true }] },
                                            { duration: [1, 4], rest: true, notes: [] },
                                            { duration: [1, 12], notes: [{ fret: 5, string: 0, slide: 'legato' }] },
                                            { duration: [1, 12], notes: [{ fret: 7, string: 0 }] },
                                            { duration: [1, 12], notes: [{ fret: 8, string: 0 }] }
                                        ]
                                    },
                                    {
                                        beats: [
                                            { duration: [1, 2], palmMute: true, notes: [{ fret: 5, string: 5 }] },
                                            { duration: [1, 2], notes: [{ fret: 3, string: 5 }] }
                                        ]
                                    }
                                ]
                            },
                            // Bar 2: Tempo change + full chord + resolution
                            {
                                signature: [4, 4],
                                voices: [{
                                    beats: [
                                        {
                                            duration: [1, 2],
                                            notes: [
                                                { fret: 0, string: 4 },
                                                { fret: 2, string: 3 },
                                                { fret: 2, string: 2 },
                                                { fret: 1, string: 1 },
                                                { fret: 0, string: 0 }
                                            ]
                                        },
                                        { duration: [1, 4], notes: [{ fret: 5, string: 0, vibrato: true }] },
                                        { duration: [1, 4], notes: [{ fret: 12, string: 0, slide: 'shift' }] }
                                    ]
                                }]
                            }
                        ]
                    },
                    {
                        name: 'Electric Bass',
                        instrument: 'Electric Bass',
                        instrumentId: 33,
                        tuning: [28, 33, 38, 43], // Intentionally low-to-high to verify compiler normalization!
                        measures: [
                            { signature: [4, 4], voices: [{ beats: [{ duration: [1, 4], rest: true }] }] },
                            {
                                signature: [4, 4],
                                voices: [{
                                    beats: [
                                        { duration: [1, 2], notes: [{ fret: 5, string: 1 }] },
                                        { duration: [1, 2], notes: [{ fret: 3, string: 1 }] }
                                    ]
                                }]
                            },
                            {
                                signature: [4, 4],
                                voices: [{
                                    beats: [
                                        { duration: [1, 2], notes: [{ fret: 5, string: 1 }] },
                                        { duration: [1, 2], notes: [{ fret: 0, string: 2 }] }
                                    ]
                                }]
                            }
                        ]
                    }
                ]
            }
        },
        wideRangeArpeggioDemo: {
            id: 'wideRangeArpeggioDemo',
            name: 'Wide-Range Arpeggio & Chord Study',
            format: 'atex',
            content: [
                '\\title "Wide-Range Arpeggio & Chord Study"',
                '\\artist "OmniTune"',
                '\\tempo 90',
                '.',
                '\\track "Acoustic Guitar"',
                '\\instrument 25',
                '\\tuning E4 B3 G3 D3 A2 E2',
                '\\ts 4 4 :8 0.6 2.5 2.4 0.3 0.2 0.1 3.1 7.1 |',
                ':4 (0.6 2.5 2.4 0.3 0.2 0.1) (3.6 2.5 0.4 0.3 0.2 3.1) :8 12.1 10.1 8.1 7.1 |',
                ':4 5.1 3.1 0.1 0.2 :2 (0.5 2.4 2.3 1.2 0.1)'
            ].join('\n')
        }
    };

    /**
     * OmniTuneScorePlayer: Wrapper over alphaTab.AlphaTabApi.
     */
    class OmniTuneScorePlayer {
        constructor(options = {}) {
            this.container = options.container || null;
            this.scrollElement = options.scrollElement || (this.container && this.container.parentElement) || this.container || null;
            this.scrollOffsetY = typeof options.scrollOffsetY === 'number' ? options.scrollOffsetY : -24;
            this.alphaTabLib = options.alphaTab || (typeof alphaTab !== 'undefined' ? alphaTab : null);
            this.soundFontUrl = options.soundFontUrl || DEFAULT_SOUNDFONT_URL;
            this.fontDirectory = options.fontDirectory || DEFAULT_FONT_DIR;
            this.auditionHandler = typeof options.onAuditionBeat === 'function' ? options.onAuditionBeat : null;

            this.api = options.apiInstance || null; // Supports DI for testing
            this.score = null;
            this.activeTrackIndex = 0;
            this.flatBeats = [];
            this.currentBeatIndex = -1;
            this.playerReady = false;
            this.isPlaying = false;
            this.trackStates = new Map(); // trackIndex -> { mute, solo, volume }

            this.listeners = {
                scoreLoaded: new Set(),
                beatChanged: new Set(),
                playerStateChanged: new Set(),
                playerReady: new Set(),
                playbackRangeChanged: new Set(),
                error: new Set(),
                trackChanged: new Set()
            };

            if (!this.api && this.container && this.alphaTabLib) {
                this.initApi();
            } else if (this.api) {
                this._bindApiEvents();
            }
        }

        on(eventName, fn) {
            if (this.listeners[eventName] && typeof fn === 'function') {
                this.listeners[eventName].add(fn);
                return () => this.listeners[eventName].delete(fn);
            }
            return () => {};
        }

        _emit(eventName, ...args) {
            if (!this.listeners[eventName]) return;
            for (const fn of this.listeners[eventName]) {
                try {
                    fn(...args);
                } catch (err) {
                    console.error(`[OmniTuneScorePlayer] listener error (${eventName}):`, err);
                }
            }
        }

        initApi() {
            if (!this.container || !this.alphaTabLib) {
                throw new Error('OmniTuneScorePlayer requires a DOM container and alphaTab library.');
            }

            const PlayerModeEnum = this.alphaTabLib.PlayerMode || { EnabledSynthesizer: 1 };
            const ScrollModeEnum = this.alphaTabLib.ScrollMode || { Continuous: 1 };
            const isMobileUa = (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || ''));
            const settings = {
                core: {
                    includeNoteBounds: true,
                    fontDirectory: this.fontDirectory
                },
                player: {
                    playerMode: PlayerModeEnum.EnabledSynthesizer !== undefined
                        ? PlayerModeEnum.EnabledSynthesizer
                        : 1,
                    soundFont: this.soundFontUrl,
                    enableCursor: true,
                    enableUserInteraction: true,
                    enableSeekToClick: true,
                    bufferTimeInMilliseconds: isMobileUa ? 800 : 500,
                    scrollElement: this.scrollElement || this.container,
                    scrollMode: ScrollModeEnum.Continuous !== undefined ? ScrollModeEnum.Continuous : 1,
                    scrollOffsetY: this.scrollOffsetY,
                    scrollSpeed: 300
                }
            };

            this.api = new this.alphaTabLib.AlphaTabApi(this.container, settings);
            this._bindApiEvents();
            return this.api;
        }

        _bindApiEvents() {
            if (!this.api) return;

            if (this.api.scoreLoaded && typeof this.api.scoreLoaded.on === 'function') {
                this.api.scoreLoaded.on(score => {
                    this.score = score;
                    this.activeTrackIndex = 0;
                    this.trackStates.clear();
                    if (score && Array.isArray(score.tracks)) {
                        score.tracks.forEach((tr, idx) => {
                            this.trackStates.set(idx, {
                                mute: Boolean(tr.playbackInfo && tr.playbackInfo.isMute),
                                solo: Boolean(tr.playbackInfo && tr.playbackInfo.isSolo),
                                volume: (tr.playbackInfo && typeof tr.playbackInfo.volume === 'number')
                                    ? tr.playbackInfo.volume / 16
                                    : 1.0
                            });
                        });
                    }
                    this._rebuildFlatBeats();
                    this._emit('scoreLoaded', {
                        score,
                        tracks: this.getTracks(),
                        flatBeats: this.flatBeats,
                        trackMidiPitches: collectTrackMidiPitches(this.flatBeats)
                    });
                });
            }

            if (this.api.playerReady && typeof this.api.playerReady.on === 'function') {
                this.api.playerReady.on(() => {
                    this.playerReady = true;
                    this._syncAllTrackStatesToApi();
                    this._emit('playerReady');
                });
            }

            if (this.api.midiLoaded && typeof this.api.midiLoaded.on === 'function') {
                this.api.midiLoaded.on(() => {
                    this._syncAllTrackStatesToApi();
                });
            }

            if (this.api.playerStateChanged && typeof this.api.playerStateChanged.on === 'function') {
                this.api.playerStateChanged.on(args => {
                    const state = (args && typeof args.state === 'number') ? args.state : args;
                    this.isPlaying = (state === PLAYER_STATE.Playing);
                    this._emit('playerStateChanged', { state, isPlaying: this.isPlaying });
                });
            }

            if (this.api.playedBeatChanged && typeof this.api.playedBeatChanged.on === 'function') {
                this.api.playedBeatChanged.on(beat => {
                    this._handlePlayedBeatChanged(beat);
                });
            }

            // Clicking directly on a note/beat while paused seeks & updates instrument projection
            if (this.api.beatMouseDown && typeof this.api.beatMouseDown.on === 'function') {
                this.api.beatMouseDown.on(beat => {
                    if (!beat) return;
                    const idx = this._findBeatIndex(beat);
                    if (idx !== -1) {
                        this.currentBeatIndex = idx;
                        const target = this.flatBeats[idx];
                        this._emit('beatChanged', {
                            beat: target,
                            beatIndex: idx,
                            totalBeats: this.flatBeats.length,
                            source: 'click'
                        });
                        if (!this.isPlaying) {
                            this.auditionBeat(target);
                        }
                    }
                });
            }

            if (this.api.playbackRangeChanged && typeof this.api.playbackRangeChanged.on === 'function') {
                this.api.playbackRangeChanged.on(range => {
                    this._emit('playbackRangeChanged', this._describePlaybackRange(range));
                });
            }

            if (this.api.error && typeof this.api.error.on === 'function') {
                this.api.error.on(err => {
                    this._emit('error', err);
                });
            }
        }

        _syncAllTrackStatesToApi() {
            if (!this.api || !this.score || !Array.isArray(this.score.tracks)) return;
            this.score.tracks.forEach((track, idx) => {
                const st = this.trackStates.get(idx);
                if (!st) return;
                if (typeof this.api.changeTrackVolume === 'function') {
                    this.api.changeTrackVolume([track], st.volume);
                }
                if (typeof this.api.changeTrackMute === 'function') {
                    this.api.changeTrackMute([track], st.mute);
                }
                if (typeof this.api.changeTrackSolo === 'function') {
                    this.api.changeTrackSolo([track], st.solo);
                }
            });
        }

        _rebuildFlatBeats() {
            this.flatBeats = flattenTrackBeats(this.score, this.activeTrackIndex);
            this.currentBeatIndex = this.flatBeats.length > 0 ? 0 : -1;
        }

        _findBeatIndex(beat) {
            if (!beat || this.flatBeats.length === 0) return -1;
            const targetTick = typeof beat.absolutePlaybackStart === 'number'
                ? beat.absolutePlaybackStart
                : (typeof beat.playbackStart === 'number' ? beat.playbackStart : null);

            // First try exact object reference match (around current index for repeat-safety)
            for (let i = 0; i < this.flatBeats.length; i++) {
                if (this.flatBeats[i].originalBeat === beat) {
                    return i;
                }
            }
            if (targetTick !== null) {
                let closestIdx = 0;
                let closestDist = Infinity;
                for (let i = 0; i < this.flatBeats.length; i++) {
                    const dist = Math.abs(this.flatBeats[i].absolutePlaybackStart - targetTick);
                    if (dist < closestDist) {
                        closestDist = dist;
                        closestIdx = i;
                    }
                }
                return closestIdx;
            }
            return -1;
        }

        _handlePlayedBeatChanged(beat) {
            if (!beat) return;
            const idx = this._findBeatIndex(beat);
            if (idx !== -1) {
                this.currentBeatIndex = idx;
            }
            const resolvedBeat = (idx !== -1 && this.flatBeats[idx]) ? this.flatBeats[idx] : beat;
            this._emit('beatChanged', {
                beat: resolvedBeat,
                beatIndex: this.currentBeatIndex,
                totalBeats: this.flatBeats.length,
                source: 'playback'
            });
        }

        loadAlphaTex(texString) {
            if (!this.api) throw new Error('alphaTab API not initialized.');
            if (typeof texString !== 'string' || !texString.trim()) {
                throw new Error('alphaTex input is empty.');
            }
            this.api.tex(texString);
            return texString;
        }

        loadSongsterrJson(jsonInput, options = {}) {
            if (!songsterrCompiler) {
                throw new Error('SongsterrCompiler module is not loaded.');
            }
            const parsed = (typeof jsonInput === 'string') ? JSON.parse(jsonInput) : jsonInput;
            const tex = songsterrCompiler.compileSongsterrToAlphaTex(parsed, options);
            this.loadAlphaTex(tex);
            return tex;
        }

        loadBinaryScore(uint8Array) {
            if (!this.api) throw new Error('alphaTab API not initialized.');
            this.api.load(uint8Array);
        }

        async loadFile(file) {
            if (!file) throw new Error('No file provided.');
            const name = String(file.name || '').toLowerCase();
            if (name.endsWith('.json')) {
                const text = await file.text();
                return { format: 'songsterr', compiledTex: this.loadSongsterrJson(text) };
            }
            if (name.endsWith('.atex') || name.endsWith('.tex') || name.endsWith('.txt')) {
                const text = await file.text();
                return { format: 'atex', compiledTex: this.loadAlphaTex(text) };
            }
            const buf = await file.arrayBuffer();
            this.loadBinaryScore(new Uint8Array(buf));
            return { format: 'binary' };
        }

        loadSoundFont(urlOrUint8Array) {
            if (!this.api) return;
            if (typeof this.api.loadSoundFont === 'function') {
                this.api.loadSoundFont(urlOrUint8Array, true);
            } else if (typeof urlOrUint8Array === 'string' && this.api.settings && this.api.settings.player) {
                this.api.settings.player.soundFont = urlOrUint8Array;
                if (typeof this.api.updateSettings === 'function') this.api.updateSettings();
            }
        }

        playPause() {
            if (!this.api) return;
            if (typeof this.api.playPause === 'function') {
                this.api.playPause();
            } else if (this.isPlaying && typeof this.api.pause === 'function') {
                this.api.pause();
            } else if (typeof this.api.play === 'function') {
                this.api.play();
            }
        }

        play() {
            if (this.api && typeof this.api.play === 'function') this.api.play();
        }

        pause() {
            if (this.api && typeof this.api.pause === 'function') this.api.pause();
        }

        stop() {
            if (this.api && typeof this.api.stop === 'function') {
                this.api.stop();
            }
            this.currentBeatIndex = this.flatBeats.length > 0 ? 0 : -1;
            if (this.currentBeatIndex >= 0) {
                this._emit('beatChanged', {
                    beat: this.flatBeats[0],
                    beatIndex: 0,
                    totalBeats: this.flatBeats.length,
                    source: 'stop'
                });
            }
        }

        setPlaybackSpeed(speed) {
            if (this.api) this.api.playbackSpeed = speed;
        }

        setLooping(enabled) {
            if (this.api) this.api.isLooping = Boolean(enabled);
        }

        getBarCount() {
            return (this.score && Array.isArray(this.score.masterBars)) ? this.score.masterBars.length : 0;
        }

        _describePlaybackRange(raw) {
            const range = (raw && raw.playbackRange !== undefined) ? raw.playbackRange : raw;
            if (!range || typeof range.startTick !== 'number' || typeof range.endTick !== 'number' || range.endTick <= range.startTick) {
                return { hasRange: false, startTick: 0, endTick: 0, startBar: null, endBar: null };
            }
            const bars = (this.score && Array.isArray(this.score.masterBars)) ? this.score.masterBars : [];
            let startBar = 1;
            let endBar = bars.length || 1;
            if (bars.length > 0) {
                for (let i = 0; i < bars.length; i++) {
                    const bStart = typeof bars[i].start === 'number' ? bars[i].start : 0;
                    const nextStart = (i + 1 < bars.length && typeof bars[i + 1].start === 'number')
                        ? bars[i + 1].start
                        : Infinity;
                    if (range.startTick >= bStart && range.startTick < nextStart) {
                        startBar = i + 1;
                    }
                    if (range.endTick > bStart && range.endTick <= nextStart) {
                        endBar = i + 1;
                    }
                }
            }
            return {
                hasRange: true,
                startTick: range.startTick,
                endTick: range.endTick,
                startBar,
                endBar: Math.max(startBar, endBar)
            };
        }

        setLoopRangeByBars(startBar1Based, endBar1Based) {
            if (!this.api || !this.score || !Array.isArray(this.score.masterBars) || this.score.masterBars.length === 0) {
                return null;
            }
            const bars = this.score.masterBars;
            const total = bars.length;
            const sBar = Math.max(1, Math.min(total, parseInt(startBar1Based, 10) || 1));
            const eBar = Math.max(sBar, Math.min(total, parseInt(endBar1Based, 10) || sBar));

            const startMb = bars[sBar - 1];
            const endMb = bars[eBar - 1];
            const startTick = typeof startMb.start === 'number' ? startMb.start : 0;
            let endTick;
            if (eBar < total && typeof bars[eBar].start === 'number') {
                endTick = bars[eBar].start;
            } else if (typeof endMb.calculateDuration === 'function') {
                endTick = (typeof endMb.start === 'number' ? endMb.start : 0) + endMb.calculateDuration();
            } else {
                // Fallback: estimate bar duration from previous bar or 4/4 (3840 ticks)
                const prevDur = (total > 1 && typeof bars[1].start === 'number' && typeof bars[0].start === 'number')
                    ? (bars[1].start - bars[0].start)
                    : 3840;
                endTick = (typeof endMb.start === 'number' ? endMb.start : 0) + prevDur;
            }

            let range;
            if (this.alphaTabLib && this.alphaTabLib.synth && typeof this.alphaTabLib.synth.PlaybackRange === 'function') {
                range = new this.alphaTabLib.synth.PlaybackRange();
                range.startTick = startTick;
                range.endTick = endTick;
            } else {
                range = { startTick, endTick };
            }

            this.api.playbackRange = range;
            this.api.isLooping = true;
            const info = this._describePlaybackRange(range);
            this._emit('playbackRangeChanged', info);
            return info;
        }

        clearLoopRange() {
            if (this.api) {
                this.api.playbackRange = null;
            }
            const info = { hasRange: false, startTick: 0, endTick: 0, startBar: null, endBar: null };
            this._emit('playbackRangeChanged', info);
            return info;
        }

        getTracks() {
            if (!this.score || !Array.isArray(this.score.tracks)) return [];
            return this.score.tracks.map((track, index) => {
                const state = this.trackStates.get(index) || { mute: false, solo: false, volume: 1.0 };
                return {
                    index,
                    name: track.name || `Track ${index + 1}`,
                    isPercussion: Boolean(track.isPercussion || (track.staves && track.staves[0] && track.staves[0].isPercussion)),
                    isActive: index === this.activeTrackIndex,
                    mute: state.mute,
                    solo: state.solo,
                    volume: state.volume,
                    track
                };
            });
        }

        selectRenderTrack(trackIndex) {
            if (!this.score || !Array.isArray(this.score.tracks) || !this.score.tracks[trackIndex]) return;
            this.activeTrackIndex = trackIndex;
            const track = this.score.tracks[trackIndex];
            if (this.api && typeof this.api.renderTracks === 'function') {
                this.api.renderTracks([track]);
            }
            this._rebuildFlatBeats();
            this._emit('trackChanged', {
                activeTrackIndex: trackIndex,
                track,
                flatBeats: this.flatBeats,
                trackMidiPitches: collectTrackMidiPitches(this.flatBeats)
            });
            if (this.flatBeats.length > 0) {
                this._emit('beatChanged', {
                    beat: this.flatBeats[0],
                    beatIndex: 0,
                    totalBeats: this.flatBeats.length,
                    source: 'track-change'
                });
            }
        }

        setTrackMute(trackIndex, muted) {
            if (!this.score || !this.score.tracks[trackIndex]) return;
            const st = this.trackStates.get(trackIndex) || { mute: false, solo: false, volume: 1.0 };
            st.mute = Boolean(muted);
            this.trackStates.set(trackIndex, st);
            if (this.api && typeof this.api.changeTrackMute === 'function') {
                this.api.changeTrackMute([this.score.tracks[trackIndex]], st.mute);
            }
        }

        setTrackSolo(trackIndex, solo) {
            if (!this.score || !this.score.tracks[trackIndex]) return;
            const st = this.trackStates.get(trackIndex) || { mute: false, solo: false, volume: 1.0 };
            st.solo = Boolean(solo);
            this.trackStates.set(trackIndex, st);
            if (this.api && typeof this.api.changeTrackSolo === 'function') {
                this.api.changeTrackSolo([this.score.tracks[trackIndex]], st.solo);
            }
        }

        setTrackVolume(trackIndex, volume) {
            if (!this.score || !this.score.tracks[trackIndex]) return;
            const clamped = Math.max(0, Math.min(2, Number(volume)));
            const st = this.trackStates.get(trackIndex) || { mute: false, solo: false, volume: 1.0 };
            st.volume = clamped;
            this.trackStates.set(trackIndex, st);
            if (this.api && typeof this.api.changeTrackVolume === 'function') {
                this.api.changeTrackVolume([this.score.tracks[trackIndex]], clamped);
            }
        }

        /**
         * Step backward (-1) or forward (+1) through flattened non-rest beats:
         * 1. Pause if currently playing.
         * 2. Clamp currentBeatIndex to [0, flatBeats.length - 1].
         * 3. Move cursor via api.tickPosition = targetBeat.absolutePlaybackStart.
         * 4. Emit beatChanged & trigger single-beat audio preview while paused.
         */
        stepNote(delta) {
            if (this.flatBeats.length === 0) return null;

            const playingNow = this.isPlaying || (this.api && this.api.playerState === PLAYER_STATE.Playing);
            if (playingNow && this.api && typeof this.api.pause === 'function') {
                this.api.pause();
                this.isPlaying = false;
            }

            let nextIdx;
            if (this.currentBeatIndex < 0) {
                nextIdx = delta >= 0 ? 0 : this.flatBeats.length - 1;
            } else {
                nextIdx = Math.max(0, Math.min(this.flatBeats.length - 1, this.currentBeatIndex + delta));
            }

            this.currentBeatIndex = nextIdx;
            const targetBeat = this.flatBeats[nextIdx];

            if (this.api) {
                this.api.tickPosition = targetBeat.absolutePlaybackStart;
            }

            this._emit('beatChanged', {
                beat: targetBeat,
                beatIndex: nextIdx,
                totalBeats: this.flatBeats.length,
                source: 'step'
            });

            this.auditionBeat(targetBeat);
            return targetBeat;
        }

        /**
         * Audition a single beat while paused using either custom Web Audio handler
         * (e.g. OmniTune's built-in Web Audio synth) or alphaTab's playBeat API.
         */
        auditionBeat(beat) {
            if (!beat) return;
            if (this.auditionHandler) {
                this.auditionHandler(beat);
                return;
            }
            if (this.api && this.playerReady && typeof this.api.playBeat === 'function' && beat.originalBeat) {
                try {
                    this.api.playBeat(beat.originalBeat);
                } catch (_) {}
            }
        }

        destroy() {
            if (this.api && typeof this.api.destroy === 'function') {
                this.api.destroy();
            }
            this.api = null;
        }
    }

    return {
        OmniTuneScorePlayer,
        expandPlaybackBarIndices,
        flattenTrackBeats,
        collectTrackMidiPitches,
        DEMO_SCORES,
        DEFAULT_SOUNDFONT_URL,
        DEFAULT_FONT_DIR
    };
});

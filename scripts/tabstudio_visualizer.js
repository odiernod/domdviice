/**
 * OmniTune Interactive Tab Studio — High-DPI Canvas Instrument Visualizers
 *
 * Renders exact-MIDI real-time MappedBeat projections across:
 *   1. Upgraded 61-Key Horizontal Piano Keyboard (C2–C7, 5 octaves + high C7)
 *   2. 6-String Guitar (24 frets) & 4-String Ukulele / Bass (15 frets)
 *   3. 10-Hole Diatonic Harmonicas (all 20 OmniTune tunings + Half-Valved)
 *   4. 12- & 16-Hole Chromatic Harmonicas (Solo, Bebop, C6, PowerChromatic)
 *
 * Supports Light & Dark themes, exact-MIDI active highlights, dashed ghost harmony
 * markers, bend/octave/articulation badges, and interactive click-to-audition hitboxes.
 */

(function(root, factory) {
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = factory();
    } else {
        root.TabStudioVisualizer = factory();
    }
})(typeof self !== 'undefined' ? self : this, function() {
    'use strict';

    const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const FLAT_NAMES  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

    function pitchLabel(midi, accidentalMode = 'flats', includeOctave = false) {
        const oct = Math.floor(midi / 12) - 1;
        const pc = ((midi % 12) + 12) % 12;
        const name = (accidentalMode === 'flats' ? FLAT_NAMES : SHARP_NAMES)[pc];
        return includeOctave ? `${name}${oct}` : name;
    }

    function formatPositionTag(pos) {
        const parts = [];
        if (pos.bendSemitones && pos.bendSemitones !== 0) {
            parts.push(pos.bendSemitones > 0 ? `↑+${pos.bendSemitones}` : `↓${pos.bendSemitones}`);
        }
        if (pos.octaveShift && pos.octaveShift !== 0) {
            const octs = Math.round(pos.octaveShift / 12);
            parts.push(octs > 0 ? `+${octs}oct` : `${octs}oct`);
        }
        if (pos.hasVibrato) parts.push('~');
        if (pos.hasLegatoSlide) parts.push('/');
        return parts.join(' ');
    }

    function getThemePalette(isLight) {
        return isLight
            ? {
                bg: '#ffffff',
                panelBg: '#f8fafc',
                boardBg: '#f1f5f9',
                border: '#cbd5e1',
                textMain: '#0f172a',
                textMuted: '#475569',
                textDim: '#64748b',
                fretWire: '#94a3b8',
                nut: '#0f172a',
                stringStroke: '#475569',
                inlay: '#94a3b8',
                activeFill: '#e11d48',
                activeStroke: '#ffffff',
                activeGlow: 'rgba(225, 29, 72, 0.30)',
                ghostStroke: '#7c3aed',
                ghostFill: 'rgba(124, 58, 237, 0.16)',
                badgeBg: '#9f1239',
                badgeText: '#ffffff',
                combRail: '#0f172a',
                combStroke: '#0f172a'
            }
            : {
                bg: '#0c0f17',
                panelBg: '#121722',
                boardBg: '#161b26',
                border: '#283248',
                textMain: '#f1f5f9',
                textMuted: '#94a3b8',
                textDim: '#64748b',
                fretWire: '#334155',
                nut: '#e2e8f0',
                stringStroke: '#94a3b8',
                inlay: '#475569',
                activeFill: '#f43f5e',
                activeStroke: '#ffffff',
                activeGlow: 'rgba(244, 63, 94, 0.42)',
                ghostStroke: '#a78bfa',
                ghostFill: 'rgba(167, 139, 250, 0.22)',
                badgeBg: '#be123c',
                badgeText: '#ffffff',
                combRail: '#020617',
                combStroke: '#cbd5e1'
            };
    }

    function buildPositionMaps(mappedBeat) {
        const activeByKey = new Map();
        const ghostByKey = new Map();
        const activeByMidi = new Map();
        const ghostByMidi = new Map();

        if (!mappedBeat) return { activeByKey, ghostByKey, activeByMidi, ghostByMidi };

        for (const p of (mappedBeat.activePositions || [])) {
            activeByMidi.set(p.midi, p);
            if (typeof p.row === 'number' && typeof p.col === 'number') {
                activeByKey.set(`${p.row}:${p.col}`, p);
            }
        }
        for (const p of (mappedBeat.ghostPositions || [])) {
            if (!activeByMidi.has(p.midi)) ghostByMidi.set(p.midi, p);
            if (typeof p.row === 'number' && typeof p.col === 'number') {
                const k = `${p.row}:${p.col}`;
                if (!activeByKey.has(k)) ghostByKey.set(k, p);
            }
        }
        return { activeByKey, ghostByKey, activeByMidi, ghostByMidi };
    }

    function drawRoundedRect(ctx, x, y, w, h, r) {
        const radius = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.arcTo(x + w, y, x + w, y + h, radius);
        ctx.arcTo(x + w, y + h, x, y + h, radius);
        ctx.arcTo(x, y + h, x, y, radius);
        ctx.arcTo(x, y, x + w, y, radius);
        ctx.closePath();
    }

    /**
     * 1. UPGRADED HORIZONTAL PIANO KEYBOARD (61-Key C2–C7 or Full 88-Key A0–C8)
     * Exact-MIDI key illumination (not pitch-class), white + 3D raised black keys,
     * ghost chord indicators, octave-shift micro-badges, and click-to-audition.
     */
    function renderPianoCanvas(ctx, w, h, instConfig, mappedBeat, opts) {
        const pal = getThemePalette(opts.isLight);
        const { activeByMidi, ghostByMidi } = buildPositionMaps(mappedBeat);

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = pal.bg;
        ctx.fillRect(0, 0, w, h);

        const is88 = instConfig.type === 'piano88' || instConfig.tuning === 'piano88';
        const minMidi = is88 ? 21 : 36;  // A0 (21) or C2 (36)
        const maxMidi = is88 ? 108 : 96; // C8 (108) or C7 (96)

        const WHITE_SEMIS = new Set([0, 2, 4, 5, 7, 9, 11]);
        const BLACK_OFFSETS = { 1: 0.63, 3: 0.72, 6: 0.60, 8: 0.66, 10: 0.73 };

        const whiteKeys = [];
        const blackKeys = [];

        for (let midi = minMidi; midi <= maxMidi; midi++) {
            const semi = ((midi % 12) + 12) % 12;
            const octNum = Math.floor(midi / 12) - 1;
            if (WHITE_SEMIS.has(semi)) {
                whiteKeys.push({ midi, semi, octNum, whiteIndex: whiteKeys.length });
            } else {
                const prevWhiteIdx = whiteKeys.length - 1;
                blackKeys.push({
                    midi,
                    semi,
                    octNum,
                    xUnits: prevWhiteIdx + (BLACK_OFFSETS[semi] || 0.68)
                });
            }
        }

        const totalWhites = whiteKeys.length; // 36 for 61-key, 52 for 88-key
        const padX = 16;
        const padTop = 14;
        const padBottom = 14;
        const usableW = w - padX * 2;
        const usableH = h - padTop - padBottom;
        const whiteW = usableW / totalWhites;
        const blackW = Math.max(8, whiteW * 0.64);
        const blackH = usableH * 0.60;

        // Top piano casing & felt damper strip
        ctx.fillStyle = '#0f172a';
        drawRoundedRect(ctx, padX - 4, padTop - 6, usableW + 8, usableH + 10, 8);
        ctx.fill();
        ctx.fillStyle = '#991b1b';
        ctx.fillRect(padX, padTop - 3, usableW, 3);

        const hitBoxes = [];

        // Pass 1: White Keys
        for (const wk of whiteKeys) {
            const x = padX + wk.whiteIndex * whiteW;
            const y = padTop;
            const activePos = activeByMidi.get(wk.midi) || null;
            const ghostPos = ghostByMidi.get(wk.midi) || null;
            const isMiddleC = wk.midi === 60;
            const isBoundaryKey = wk.midi === minMidi || wk.midi === maxMidi;

            if (activePos) {
                const grad = ctx.createLinearGradient(x, y, x, y + usableH);
                grad.addColorStop(0, '#fb7185');
                grad.addColorStop(0.25, pal.activeFill);
                grad.addColorStop(1, '#be123c');
                ctx.fillStyle = grad;
            } else {
                const grad = ctx.createLinearGradient(x, y, x, y + usableH);
                grad.addColorStop(0, '#ffffff');
                grad.addColorStop(0.85, '#f8fafc');
                grad.addColorStop(1, '#e2e8f0');
                ctx.fillStyle = grad;
            }

            ctx.fillRect(x, y, whiteW - 1, usableH);
            ctx.strokeStyle = activePos ? '#881337' : '#334155';
            ctx.lineWidth = activePos ? 1.6 : 1;
            ctx.strokeRect(x, y, whiteW - 1, usableH);

            // Ghost chord key overlay
            if (!activePos && ghostPos) {
                ctx.save();
                ctx.fillStyle = pal.ghostFill;
                ctx.fillRect(x + 2, y + blackH + 4, whiteW - 5, usableH - blackH - 8);
                ctx.setLineDash([4, 2]);
                ctx.strokeStyle = pal.ghostStroke;
                ctx.lineWidth = 2;
                ctx.strokeRect(x + 2, y + blackH + 4, whiteW - 5, usableH - blackH - 8);
                ctx.restore();
            }

            // Middle C marker pip
            if (isMiddleC && !activePos) {
                ctx.fillStyle = '#d97706';
                ctx.beginPath();
                ctx.arc(x + whiteW / 2, y + usableH - 25, 3, 0, Math.PI * 2);
                ctx.fill();
            }

            // Octave shift / tag micro-badge on active white key
            if (activePos) {
                const tag = formatPositionTag(activePos);
                if (tag) {
                    ctx.save();
                    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
                    const bw = Math.min(whiteW + 4, Math.max(20, tag.length * 5.4 + 6));
                    drawRoundedRect(ctx, x + (whiteW - bw) / 2, y + usableH - 41, bw, 14, 3);
                    ctx.fill();
                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 8.5px ui-monospace, monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(tag, x + whiteW / 2, y + usableH - 34);
                    ctx.restore();
                }
            }

            // Bottom key label (always show C octaves, A0/C8 boundaries, and active/ghost notes)
            const compact = whiteW < 25;
            const showLabel = opts.showNoteNames || wk.semi === 0 || isBoundaryKey || activePos || ghostPos;
            if (showLabel) {
                const includeOct = (wk.semi === 0 || isBoundaryKey || activePos);
                const lbl = pitchLabel(wk.midi, opts.accidentalMode, includeOct);
                ctx.fillStyle = activePos ? '#ffffff' : (isMiddleC ? '#b45309' : (ghostPos ? '#5b21b6' : '#475569'));
                const fs = activePos
                    ? (compact ? 9.5 : 11)
                    : (wk.semi === 0 || isBoundaryKey ? (compact ? 9 : 10.5) : (compact ? 8.5 : 9.5));
                ctx.font = `${(activePos || wk.semi === 0 || isBoundaryKey) ? 'bold' : '600'} ${fs}px ui-monospace, monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                ctx.fillText(lbl, x + whiteW / 2, y + usableH - 6);
            }

            hitBoxes.push({
                x, y, w: whiteW, h: usableH,
                midi: wk.midi,
                label: `Piano ${pitchLabel(wk.midi, opts.accidentalMode, true)}`
            });
        }

        // Pass 2: Black Keys
        for (const bk of blackKeys) {
            const x = padX + bk.xUnits * whiteW;
            const y = padTop;
            const activePos = activeByMidi.get(bk.midi) || null;
            const ghostPos = ghostByMidi.get(bk.midi) || null;

            // Drop shadow
            ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
            ctx.fillRect(x + 2, y + 2, blackW, blackH + 1);

            if (activePos) {
                const grad = ctx.createLinearGradient(x, y, x, y + blackH);
                grad.addColorStop(0, '#fb7185');
                grad.addColorStop(0.5, pal.activeFill);
                grad.addColorStop(1, '#9f1239');
                ctx.fillStyle = grad;
            } else {
                const grad = ctx.createLinearGradient(x, y, x, y + blackH);
                grad.addColorStop(0, '#334155');
                grad.addColorStop(0.18, '#1e293b');
                grad.addColorStop(0.85, '#0f172a');
                grad.addColorStop(1, '#020617');
                ctx.fillStyle = grad;
            }

            drawRoundedRect(ctx, x, y, blackW, blackH, 3);
            ctx.fill();
            ctx.strokeStyle = activePos ? '#ffffff' : (ghostPos ? pal.ghostStroke : '#020617');
            ctx.lineWidth = activePos ? 1.8 : (ghostPos ? 2 : 1);
            if (ghostPos && !activePos) ctx.setLineDash([3, 2]);
            ctx.stroke();
            ctx.setLineDash([]);

            if (!activePos && ghostPos) {
                ctx.fillStyle = pal.ghostFill;
                drawRoundedRect(ctx, x + 1, y + 1, blackW - 2, blackH - 2, 2);
                ctx.fill();
            }

            if (activePos || ghostPos || (opts.showNoteNames && blackW >= 15)) {
                ctx.fillStyle = activePos ? '#ffffff' : (ghostPos ? '#ddd6fe' : '#cbd5e1');
                const bfs = blackW < 17 ? 7.5 : (activePos ? 9.5 : 8.5);
                ctx.font = `${activePos ? 'bold' : '600'} ${bfs}px ui-monospace, monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                ctx.fillText(pitchLabel(bk.midi, opts.accidentalMode, false), x + blackW / 2, y + blackH - 6);
            }

            // Black keys checked BEFORE white keys on click
            hitBoxes.unshift({
                x, y, w: blackW, h: blackH,
                midi: bk.midi,
                label: `Piano ${pitchLabel(bk.midi, opts.accidentalMode, true)}`
            });
        }

        return hitBoxes;
    }

    /**
     * 2. FRETTED INSTRUMENT CANVAS (Guitar 6-string 24 frets / Ukulele & Bass 4-string 15 frets)
     */
    function renderFrettedCanvas(ctx, w, h, instConfig, mappedBeat, opts) {
        const pal = getThemePalette(opts.isLight);
        const { activeByKey, ghostByKey } = buildPositionMaps(mappedBeat);

        const isGuitar = instConfig.type === 'guitar';
        const catalog = isGuitar ? GUITAR_TUNINGS : UKULELE_TUNINGS;
        const fallback = isGuitar ? 'standard' : 'sopranogcea';
        const tuningDef = catalog[instConfig.tuning] || catalog[fallback];
        const openStrings = tuningDef.strings.map(n => TuningEngine.noteToMidi(n));
        const numStrings = openStrings.length;
        const numFrets = isGuitar ? 24 : 15;

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = pal.bg;
        ctx.fillRect(0, 0, w, h);

        const leftPad = 56;
        const rightPad = 18;
        const topPad = 62;
        const bottomPad = 42;
        const usableW = w - leftPad - rightPad;
        const usableH = h - topPad - bottomPad;

        const openColW = Math.max(32, Math.min(44, usableW / (numFrets + 1.4)));
        const fretW = (usableW - openColW) / numFrets;
        const nutX = leftPad + openColW;
        const stringSpacing = usableH / Math.max(1, numStrings - 1);

        // Fretboard neck backdrop
        ctx.fillStyle = pal.boardBg;
        ctx.fillRect(nutX, topPad - 18, usableW - openColW, usableH + 36);

        // Fret inlay markers
        const inlays = isGuitar ? [3, 5, 7, 9, 12, 15, 17, 19, 21, 24] : [5, 7, 10, 12, 15];
        ctx.fillStyle = pal.inlay;
        for (const f of inlays) {
            if (f > numFrets) continue;
            const mx = nutX + (f - 0.5) * fretW;
            const my = topPad + usableH / 2;
            if (f === 12 || f === 24) {
                const dy = Math.min(18, usableH * 0.24);
                ctx.beginPath(); ctx.arc(mx, my - dy, 4.5, 0, Math.PI * 2); ctx.fill();
                ctx.beginPath(); ctx.arc(mx, my + dy, 4.5, 0, Math.PI * 2); ctx.fill();
            } else {
                ctx.beginPath(); ctx.arc(mx, my, 5, 0, Math.PI * 2); ctx.fill();
            }
        }

        // Nut & fret wires
        for (let f = 0; f <= numFrets; f++) {
            const fx = nutX + f * fretW;
            ctx.beginPath();
            ctx.moveTo(fx, topPad - 18);
            ctx.lineTo(fx, topPad + usableH + 18);
            ctx.strokeStyle = f === 0 ? pal.nut : pal.fretWire;
            ctx.lineWidth = f === 0 ? 4 : 1.2;
            ctx.stroke();

            // Fret numbers along bottom
            ctx.fillStyle = (f === 0 || inlays.includes(f)) ? pal.textMain : pal.textDim;
            ctx.font = (f === 0 || inlays.includes(f)) ? 'bold 11px ui-monospace, monospace' : '600 10px ui-monospace, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            const labelX = f === 0 ? (leftPad + openColW / 2) : (nutX + (f - 0.5) * fretW);
            ctx.fillText(String(f), labelX, topPad + usableH + 22);
        }

        // Strings + open string labels
        for (let s = 0; s < numStrings; s++) {
            const sy = topPad + s * stringSpacing;
            ctx.beginPath();
            ctx.moveTo(nutX, sy);
            ctx.lineTo(nutX + numFrets * fretW, sy);
            ctx.strokeStyle = pal.stringStroke;
            ctx.lineWidth = 1.1 + (s * 0.35);
            ctx.stroke();

            // Open string name on left
            ctx.fillStyle = pal.textMuted;
            ctx.font = 'bold 11px ui-monospace, monospace';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillText(pitchLabel(openStrings[s], opts.accidentalMode, true), leftPad - 6, sy);
        }

        const hitBoxes = [];
        const dotR = Math.max(10, Math.min(14, Math.min(fretW * 0.42, stringSpacing * 0.44)));

        // Fret positions (active, ghost, subtle note names & click hitboxes)
        for (let s = 0; s < numStrings; s++) {
            const sy = topPad + s * stringSpacing;
            for (let f = 0; f <= numFrets; f++) {
                const midi = openStrings[s] + f;
                const cx = f === 0 ? (leftPad + openColW / 2) : (nutX + (f - 0.5) * fretW);
                const key = `${s}:${f}`;
                const activePos = activeByKey.get(key) || null;
                const ghostPos = ghostByKey.get(key) || null;

                if (activePos) {
                    // Outer halo
                    ctx.beginPath();
                    ctx.arc(cx, sy, dotR + 4, 0, Math.PI * 2);
                    ctx.fillStyle = pal.activeGlow;
                    ctx.fill();

                    // Main circle
                    ctx.beginPath();
                    ctx.arc(cx, sy, dotR, 0, Math.PI * 2);
                    ctx.fillStyle = pal.activeFill;
                    ctx.fill();
                    ctx.lineWidth = 2;
                    ctx.strokeStyle = pal.activeStroke;
                    ctx.stroke();

                    // Note name inside dot
                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 10.5px ui-monospace, monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(pitchLabel(midi, opts.accidentalMode, false), cx, sy);

                    // Micro-badge for upward bend / octave / vibrato / slide
                    const tag = formatPositionTag(activePos);
                    if (tag) {
                        ctx.save();
                        const bw = Math.max(24, tag.length * 6 + 8);
                        drawRoundedRect(ctx, cx - bw / 2, sy - dotR - 15, bw, 13, 3);
                        ctx.fillStyle = pal.badgeBg;
                        ctx.fill();
                        ctx.fillStyle = pal.badgeText;
                        ctx.font = 'bold 8.5px ui-monospace, monospace';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(tag, cx, sy - dotR - 8.5);
                        ctx.restore();
                    }
                } else if (ghostPos) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.arc(cx, sy, dotR - 1, 0, Math.PI * 2);
                    ctx.fillStyle = pal.ghostFill;
                    ctx.fill();
                    ctx.setLineDash([4, 2]);
                    ctx.lineWidth = 2;
                    ctx.strokeStyle = pal.ghostStroke;
                    ctx.stroke();
                    ctx.restore();

                    ctx.fillStyle = opts.isLight ? '#5b21b6' : '#ddd6fe';
                    ctx.font = 'bold 9.5px ui-monospace, monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(pitchLabel(midi, opts.accidentalMode, false), cx, sy);
                } else if (opts.showNoteNames && fretW >= 24) {
                    ctx.fillStyle = pal.textDim;
                    ctx.globalAlpha = 0.55;
                    ctx.font = '600 9px ui-monospace, monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(pitchLabel(midi, opts.accidentalMode, false), cx, sy);
                    ctx.globalAlpha = 1;
                }

                const cellW = f === 0 ? openColW : fretW;
                hitBoxes.push({
                    x: cx - cellW / 2,
                    y: sy - stringSpacing / 2,
                    w: cellW,
                    h: stringSpacing,
                    midi,
                    label: `S${s + 1} F${f} (${pitchLabel(midi, opts.accidentalMode, true)})`
                });
            }
        }

        return hitBoxes;
    }

    /**
     * 3. 10-HOLE DIATONIC HARMONICA CANVAS (all 20 tunings + Half-Valved)
     */
    function renderDiatonicHarmonicaCanvas(ctx, w, h, instConfig, mappedBeat, opts) {
        const pal = getThemePalette(opts.isLight);
        const { activeByKey, ghostByKey } = buildPositionMaps(mappedBeat);

        const tuningDef = HARMONICA_TUNINGS[instConfig.type] || HARMONICA_TUNINGS.diatonicrichter;
        const normalizedKey = (instConfig.tuning || (tuningDef.isMinor ? (tuningDef.baseKey || 'cm') : 'c')).toLowerCase();
        let offset = 0;
        if (tuningDef.isMinor) {
            const baseKey = (tuningDef.baseKey || 'cm').toLowerCase();
            const baseOffset = HARMONICA_MINOR_KEY_OFFSETS[baseKey] ?? HARMONICA_KEY_OFFSETS[baseKey] ?? 0;
            const targetOffset = HARMONICA_MINOR_KEY_OFFSETS[normalizedKey] ?? HARMONICA_KEY_OFFSETS[normalizedKey] ?? 0;
            offset = targetOffset - baseOffset;
        } else {
            offset = HARMONICA_KEY_OFFSETS[normalizedKey] ?? HARMONICA_MINOR_KEY_OFFSETS[normalizedKey] ?? 0;
        }

        const blowMidi = tuningDef.blow.map(n => TuningEngine.noteToMidi(n) + offset);
        const drawMidi = tuningDef.draw.map(n => TuningEngine.noteToMidi(n) + offset);
        const matrix = TuningEngine.computeHarmonicaMatrix(blowMidi, drawMidi, Boolean(instConfig.valved));

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = pal.bg;
        ctx.fillRect(0, 0, w, h);

        const leftLabelW = 86;
        const padR = 16;
        const padY = 12;
        const cols = 10;
        const rows = 7;
        const gridW = Math.min(w - leftLabelW - padR, 920);
        const startX = leftLabelW + Math.max(0, (w - leftLabelW - padR - gridW) / 2);
        const cellW = gridW / cols;
        const cellH = (h - padY * 2) / rows;
        const blowRow = 2;
        const drawRow = 3;

        const rowLabels = [
            { text: "'' Blow Bend", color: pal.textDim },
            { text: "' BB / OB / VB", color: pal.textDim },
            { text: 'BLOW', color: opts.isLight ? '#1d4ed8' : '#60a5fa' },
            { text: 'DRAW', color: opts.isLight ? '#b45309' : '#fbbf24' },
            { text: "' DB / OD / VB", color: pal.textDim },
            { text: "'' Draw Bend", color: pal.textDim },
            { text: "''' Draw Bend", color: pal.textDim }
        ];

        // Row labels
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (let r = 0; r < rows; r++) {
            ctx.fillStyle = rowLabels[r].color;
            ctx.font = (r === blowRow || r === drawRow) ? 'bold 11px ui-monospace, monospace' : '600 9.5px ui-monospace, monospace';
            ctx.fillText(rowLabels[r].text, startX - 10, padY + r * cellH + cellH / 2);
        }

        // Core Blow + Draw body frame
        const coreY = padY + blowRow * cellH;
        const coreH = cellH * 2;
        ctx.fillStyle = pal.panelBg;
        ctx.fillRect(startX, coreY, gridW, coreH);

        // Vertical comb dividers inside core
        ctx.strokeStyle = pal.combStroke;
        ctx.lineWidth = 1.2;
        for (let c = 0; c <= cols; c++) {
            const x = startX + c * cellW;
            ctx.beginPath();
            ctx.moveTo(x, coreY);
            ctx.lineTo(x, coreY + coreH);
            ctx.stroke();
        }
        ctx.lineWidth = 3;
        ctx.strokeRect(startX, coreY, gridW, coreH);

        // Central comb rail
        const combY = padY + drawRow * cellH;
        ctx.fillStyle = pal.combRail;
        ctx.fillRect(startX, combY - 4, gridW, 8);

        const hitBoxes = [];

        // Draw cells
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const cell = matrix[r][c];
                if (!cell) continue;

                const x = startX + c * cellW;
                const y = padY + r * cellH;
                const cx = x + cellW / 2;
                const cy = y + cellH / 2;
                const key = `${r}:${c}`;
                const activePos = activeByKey.get(key) || null;
                const ghostPos = ghostByKey.get(key) || null;

                // Outer bend/overbend cell border
                if (r !== blowRow && r !== drawRow) {
                    let bColor = 'rgba(100,116,139,0.45)';
                    let badgeBg = '#475569';
                    if (cell.type === 'draw-bend') { bColor = 'rgba(217,119,6,0.55)'; badgeBg = '#d97706'; }
                    else if (cell.type === 'blow-bend') { bColor = 'rgba(37,99,235,0.55)'; badgeBg = '#2563eb'; }
                    else if (cell.type === 'overblow' || cell.type === 'overdraw') { bColor = 'rgba(124,58,237,0.55)'; badgeBg = '#7c3aed'; }
                    else if (cell.type === 'valve-bend') { bColor = 'rgba(5,150,105,0.55)'; badgeBg = '#059669'; }

                    ctx.strokeStyle = bColor;
                    ctx.lineWidth = 1.3;
                    ctx.strokeRect(x + 2, y + 2, cellW - 4, cellH - 4);

                    // Corner technique badge
                    ctx.fillStyle = badgeBg;
                    drawRoundedRect(ctx, x + cellW - 22, y + 4, 18, 11, 2);
                    ctx.fill();
                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 7.5px Arial, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(cell.label, x + cellW - 13, y + 9.5);
                }

                // Active / Ghost highlights
                const ringR = Math.max(12, Math.min(cellW, cellH) * 0.36);
                if (activePos) {
                    ctx.beginPath();
                    ctx.arc(cx, cy, ringR + 4, 0, Math.PI * 2);
                    ctx.fillStyle = pal.activeGlow;
                    ctx.fill();

                    ctx.beginPath();
                    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
                    ctx.fillStyle = pal.activeFill;
                    ctx.fill();
                    ctx.lineWidth = 2.2;
                    ctx.strokeStyle = pal.activeStroke;
                    ctx.stroke();

                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 12px ui-monospace, monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(pitchLabel(cell.midi, opts.accidentalMode, false), cx, cy);

                    const tag = formatPositionTag(activePos);
                    if (tag) {
                        const bw = Math.max(24, tag.length * 5.8 + 8);
                        drawRoundedRect(ctx, cx - bw / 2, y + cellH - 14, bw, 12, 3);
                        ctx.fillStyle = pal.badgeBg;
                        ctx.fill();
                        ctx.fillStyle = pal.badgeText;
                        ctx.font = 'bold 8px ui-monospace, monospace';
                        ctx.fillText(tag, cx, y + cellH - 8);
                    }
                } else if (ghostPos) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
                    ctx.fillStyle = pal.ghostFill;
                    ctx.fill();
                    ctx.setLineDash([4, 2]);
                    ctx.lineWidth = 2;
                    ctx.strokeStyle = pal.ghostStroke;
                    ctx.stroke();
                    ctx.restore();

                    ctx.fillStyle = opts.isLight ? '#5b21b6' : '#ddd6fe';
                    ctx.font = 'bold 11px ui-monospace, monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(pitchLabel(cell.midi, opts.accidentalMode, false), cx, cy);
                } else if (opts.showNoteNames) {
                    ctx.fillStyle = (r === blowRow || r === drawRow) ? pal.textMain : pal.textMuted;
                    ctx.font = (r === blowRow || r === drawRow) ? 'bold 11.5px ui-monospace, monospace' : '600 10px ui-monospace, monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(pitchLabel(cell.midi, opts.accidentalMode, false), cx, cy);
                }

                hitBoxes.push({
                    x, y, w: cellW, h: cellH,
                    midi: cell.midi,
                    label: `Hole ${c + 1} ${cell.label} (${pitchLabel(cell.midi, opts.accidentalMode, true)})`
                });
            }
        }

        // Hole number badges (1–10) along comb rail
        for (let c = 0; c < cols; c++) {
            const cx = startX + c * cellW + cellW / 2;
            ctx.fillStyle = '#0f172a';
            drawRoundedRect(ctx, cx - 11, combY - 8, 22, 16, 3);
            ctx.fill();
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 10.5px ui-monospace, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(c + 1), cx, combY);
        }

        return hitBoxes;
    }

    /**
     * 4. 12- & 16-HOLE CHROMATIC HARMONICA CANVAS
     */
    function renderChromaticCanvas(ctx, w, h, instConfig, mappedBeat, opts) {
        const pal = getThemePalette(opts.isLight);
        const { activeByKey, ghostByKey } = buildPositionMaps(mappedBeat);

        const typeStr = (instConfig.type || 'chromatic12solo').toLowerCase();
        const is16 = typeStr.includes('16');
        let family = 'solo';
        if (typeStr.includes('bebop')) family = 'bebop';
        else if (typeStr.includes('c6')) family = 'c6';
        else if (typeStr.includes('power')) family = 'power';

        const def = CHROMATIC_TUNINGS[family] || CHROMATIC_TUNINGS.solo;
        const blowBase = is16 ? def.blow16 : def.blow12;
        const drawBase = is16 ? def.draw16 : def.draw12;

        const normKey = (instConfig.tuning || 'c').toLowerCase();
        let offset = 0;
        if (is16) {
            offset = normKey === 'c4' ? 12 : ((normKey === 'c3' || normKey === 'c') ? 0 : (HARMONICA_KEY_OFFSETS[normKey] ?? 0));
        } else {
            offset = (normKey === 'c3' || normKey === 'lowc') ? -12 : ((normKey === 'c4' || normKey === 'c') ? 0 : (HARMONICA_KEY_OFFSETS[normKey] ?? 0));
        }

        const blowMidi = blowBase.map(n => TuningEngine.noteToMidi(n) + offset);
        const drawMidi = drawBase.map(n => TuningEngine.noteToMidi(n) + offset);
        const rowsData = [
            blowMidi.map(m => m + 1),
            blowMidi,
            drawMidi,
            drawMidi.map(m => m + 1)
        ];

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = pal.bg;
        ctx.fillRect(0, 0, w, h);

        const leftLabelW = 94;
        const padR = 16;
        const padY = 16;
        const cols = blowMidi.length;
        const rows = 4;
        const gridW = w - leftLabelW - padR;
        const cellW = gridW / cols;
        const cellH = (h - padY * 2) / rows;
        const startX = leftLabelW;

        const rowLabels = [
            { text: 'BLOW (IN)', color: '#7c3aed' },
            { text: 'BLOW (OUT)', color: opts.isLight ? '#1d4ed8' : '#60a5fa' },
            { text: 'DRAW (OUT)', color: opts.isLight ? '#b45309' : '#fbbf24' },
            { text: 'DRAW (IN)', color: '#7c3aed' }
        ];

        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (let r = 0; r < rows; r++) {
            ctx.fillStyle = rowLabels[r].color;
            ctx.font = 'bold 10px ui-monospace, monospace';
            ctx.fillText(rowLabels[r].text, startX - 10, padY + r * cellH + cellH / 2);
        }

        // Core Slide-Out body frame (rows 1 & 2)
        const coreY = padY + cellH;
        const coreH = cellH * 2;
        ctx.fillStyle = pal.panelBg;
        ctx.fillRect(startX, coreY, gridW, coreH);
        ctx.strokeStyle = pal.combStroke;
        ctx.lineWidth = 1.2;
        for (let c = 0; c <= cols; c++) {
            const x = startX + c * cellW;
            ctx.beginPath();
            ctx.moveTo(x, coreY);
            ctx.lineTo(x, coreY + coreH);
            ctx.stroke();
        }
        ctx.lineWidth = 3;
        ctx.strokeRect(startX, coreY, gridW, coreH);

        const combY = padY + 2 * cellH;
        ctx.fillStyle = pal.combRail;
        ctx.fillRect(startX, combY - 4, gridW, 8);

        const hitBoxes = [];
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const midi = rowsData[r][c];
                const x = startX + c * cellW;
                const y = padY + r * cellH;
                const cx = x + cellW / 2;
                const cy = y + cellH / 2;
                const key = `${r}:${c}`;
                const activePos = activeByKey.get(key) || null;
                const ghostPos = ghostByKey.get(key) || null;

                if (r === 0 || r === 3) {
                    ctx.strokeStyle = 'rgba(124, 58, 237, 0.45)';
                    ctx.lineWidth = 1.2;
                    ctx.strokeRect(x + 2, y + 2, cellW - 4, cellH - 4);
                }

                const ringR = Math.max(12, Math.min(cellW, cellH) * 0.36);
                if (activePos) {
                    ctx.beginPath();
                    ctx.arc(cx, cy, ringR + 4, 0, Math.PI * 2);
                    ctx.fillStyle = pal.activeGlow;
                    ctx.fill();

                    ctx.beginPath();
                    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
                    ctx.fillStyle = pal.activeFill;
                    ctx.fill();
                    ctx.lineWidth = 2;
                    ctx.strokeStyle = pal.activeStroke;
                    ctx.stroke();

                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 11.5px ui-monospace, monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(pitchLabel(midi, opts.accidentalMode, false), cx, cy);
                } else if (ghostPos) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
                    ctx.fillStyle = pal.ghostFill;
                    ctx.fill();
                    ctx.setLineDash([4, 2]);
                    ctx.lineWidth = 2;
                    ctx.strokeStyle = pal.ghostStroke;
                    ctx.stroke();
                    ctx.restore();

                    ctx.fillStyle = opts.isLight ? '#5b21b6' : '#ddd6fe';
                    ctx.font = 'bold 10.5px ui-monospace, monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(pitchLabel(midi, opts.accidentalMode, false), cx, cy);
                } else if (opts.showNoteNames) {
                    ctx.fillStyle = (r === 1 || r === 2) ? pal.textMain : pal.textMuted;
                    ctx.font = 'bold 11px ui-monospace, monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(pitchLabel(midi, opts.accidentalMode, false), cx, cy);
                }

                hitBoxes.push({
                    x, y, w: cellW, h: cellH,
                    midi,
                    label: `Hole ${c + 1} ${rowLabels[r].text} (${pitchLabel(midi, opts.accidentalMode, true)})`
                });
            }
        }

        // Hole numbers on comb rail
        for (let c = 0; c < cols; c++) {
            const cx = startX + c * cellW + cellW / 2;
            ctx.fillStyle = '#0f172a';
            drawRoundedRect(ctx, cx - 10, combY - 8, 20, 16, 3);
            ctx.fill();
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 10px ui-monospace, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(c + 1), cx, combY);
        }

        return hitBoxes;
    }

    /**
     * Master responsive canvas dispatcher. Returns clickable hitboxes in CSS pixel coordinates.
     */
    function renderInstrument(canvas, instConfig, mappedBeat, opts = {}) {
        if (!canvas) return [];
        const options = Object.assign({
            isLight: document.documentElement.getAttribute('data-theme') !== 'dark',
            accidentalMode: 'flats',
            showNoteNames: true
        }, opts);

        const type = instConfig.type || 'piano61';
        const isPiano = type === 'piano61' || type === 'piano88' || type === 'piano';
        const isPiano88 = type === 'piano88' || (isPiano && instConfig.tuning === 'piano88');

        let desiredHeight = 200;
        if (isPiano) desiredHeight = 195;
        else if (type === 'guitar') desiredHeight = 320;
        else if (type === 'ukulele') desiredHeight = 250;
        else if (type.startsWith('chromatic')) desiredHeight = 230;
        else desiredHeight = 310; // 10-hole diatonic 7 rows

        const parentW = (canvas.parentElement && canvas.parentElement.clientWidth) ? canvas.parentElement.clientWidth - 2 : 1100;
        // Ensure 88-key grand piano stays crisp and clickable (~24px/white key min) with smooth horizontal scroll on narrow screens
        const minWidth = isPiano88 ? 1280 : 640;
        const cssW = Math.max(minWidth, parentW);
        const cssH = desiredHeight;
        // Cap canvas DPR at 2x so high-DPI mobile screens (3x-4x Android) stay responsive during fast 16th/32nd-note playback
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.style.width = cssW + 'px';
        canvas.style.height = cssH + 'px';
        if (canvas.width !== Math.round(cssW * dpr)) canvas.width = Math.round(cssW * dpr);
        if (canvas.height !== Math.round(cssH * dpr)) canvas.height = Math.round(cssH * dpr);

        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        if (isPiano) {
            return renderPianoCanvas(ctx, cssW, cssH, instConfig, mappedBeat, options);
        }
        if (type === 'guitar' || type === 'ukulele') {
            return renderFrettedCanvas(ctx, cssW, cssH, instConfig, mappedBeat, options);
        }
        if (type.startsWith('chromatic12') || type.startsWith('chromatic16')) {
            return renderChromaticCanvas(ctx, cssW, cssH, instConfig, mappedBeat, options);
        }
        return renderDiatonicHarmonicaCanvas(ctx, cssW, cssH, instConfig, mappedBeat, options);
    }

    return {
        renderInstrument,
        pitchLabel
    };
});

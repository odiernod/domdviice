/**
 * Omnitune Score Player & Cross-Instrument Projection Engine
 * Core TypeScript Data Contracts
 */

export type BendCapability =
  | 'up'          // Guitar / fretless: bends pitch upward from base note
  | 'down-only'   // Diatonic harmonica draw/blow bends: bends pitch downward
  | 'both'        // Chromatic / valved harmonica / pitch wheel
  | 'none';       // Fixed-pitch instruments (piano, standard fretted chords without bend)

export type OutOfRangeStrategy = 'octave-fold' | 'global-transpose' | 'clamp-warn';
export type PolyphonyPriority = 'top-note' | 'root-note';

export type PlayableAction = 'blow' | 'draw' | 'overblow' | 'overdraw' | 'fret' | 'key';

export interface PlayablePosition {
  id: string;                 // e.g., "str6-fret5" or "hole4-draw-bend1"
  midi: number;               // Resulting sounding MIDI pitch
  label: string;              // Scale degree ('1, b3, 5) or hole/fret label
  action?: PlayableAction;
  bendSemitones?: number;     // Negative for downward bends, positive for upward
  isPrimary?: boolean;
  /** Optional physical grid metadata for direct OmniTune table cell highlighting */
  row?: number;
  col?: number;
  noteId?: string;
  hole?: number;
  string?: number;
  fret?: number;
  slideIn?: boolean;
  isValveBend?: boolean;
  octaveShift?: number;
  hasVibrato?: boolean;
  hasLegatoSlide?: boolean;
}

export interface InstrumentProfile {
  id: string;
  name: string;
  minMidi: number;
  maxMidi: number;
  maxPolyphony: number;       // 1 for single-note lead, 2+ for splits/chords, 6 for guitar
  bendCapability: BendCapability;
  supportsVibrato: boolean;
  supportsLegatoSlide: boolean;
  /** Given a concert MIDI pitch, returns all valid physical ways to play it on this instrument */
  resolvePitch: (targetMidi: number) => PlayablePosition[];
  /** Optional validator for multi-note simultaneous playability (e.g., adjacent holes or valid tongue-block split; rejects simultaneous blow + draw) */
  canPlaySimultaneously?: (positions: PlayablePosition[]) => boolean;
}

export type MappedBeatWarningType =
  | 'octave-shifted'
  | 'polyphony-reduced'
  | 'out-of-range'
  | 'bend-remapped'
  | 'articulation-unsupported';

export interface MappedBeatWarning {
  type: MappedBeatWarningType;
  originalMidi: number;
  resolvedMidi?: number;
  detail: string;
}

export interface MappedBeat {
  tick: number;
  isRest: boolean;
  activePositions: PlayablePosition[];      // Highlighted on the Omnitune instrument UI
  ghostPositions: PlayablePosition[];       // Dropped chord tones shown as secondary harmony markers
  warnings: MappedBeatWarning[];
}

export interface MapperOptions {
  outOfRangeStrategy?: OutOfRangeStrategy;
  polyphonyPriority?: PolyphonyPriority;
  globalTransposeSemitones?: number;
}

export interface SongsterrBendPoint {
  position: number;
  value: number;
}

export interface SongsterrNoteJson {
  fret?: number;
  string?: number;
  tie?: boolean;
  rest?: boolean;
  dead?: boolean;
  ghost?: boolean;
  vibrato?: boolean;
  hp?: boolean;
  hammerOn?: boolean;
  pullOff?: boolean;
  slide?: boolean | string;
  palmMute?: boolean;
  bend?: {
    tone?: number;
    points?: SongsterrBendPoint[];
  } | SongsterrBendPoint[];
}

export interface SongsterrBeatJson {
  duration?: [number, number];
  type?: number;
  dots?: number;
  dotted?: boolean;
  doubleDotted?: boolean;
  tuplet?: number | [number, number];
  rest?: boolean;
  palmMute?: boolean;
  letRing?: boolean;
  notes?: SongsterrNoteJson[];
}

export interface SongsterrVoiceJson {
  isEmpty?: boolean;
  beats?: SongsterrBeatJson[];
}

export interface SongsterrMeasureJson {
  signature?: [number, number];
  tempo?: number;
  repeatStart?: boolean;
  repeat?: number;
  alternateEnding?: number[];
  voices?: SongsterrVoiceJson[];
}

export interface SongsterrTempoAutomation {
  measure: number;
  position?: number;
  bpm: number;
}

export interface SongsterrTrackJson {
  name?: string;
  instrument?: string;
  instrumentId?: number;
  isPercussion?: boolean;
  tuning?: number[];
  capo?: number;
  frets?: number;
  automations?: {
    tempo?: SongsterrTempoAutomation[];
  };
  measures: SongsterrMeasureJson[];
}

import { useEffect, useState } from "react";
import { getAudioContext } from "./audio";
import type { ChromatoneProps } from "./Chromatone";
import { MusicSymbol } from "./MusicSymbol";
import { NOTE_NAMES, type SongNote } from "./music";

export type PianoRollTrack = {
  notes: PianoRollNote[];
  duration: number;
  startOffset: number;
};

export type PianoRollModeShift = {
  currentNoteIndex: number;
  alternateNoteIndex: number;
};

export type PianoRollNote = SongNote & {
  modeShiftedPitches?: PianoRollModeShift[];
};

type PianoRollProps = ChromatoneProps & {
  tracks: PianoRollTrack[];
  audioStartTime: number;
  visualLeadSeconds: number;
  showAmbiguity?: boolean;
  showModeDifferences?: boolean;
  showSymbol?: boolean;
};

const MAJOR_INTERVALS = new Set([0, 2, 4, 5, 7, 9, 11]);
const MINOR_INTERVALS = new Set([0, 2, 3, 5, 7, 8, 10]);
const OCTAVE_SIZE = 12;

function noteName(noteIndex: number) {
  const midiNote = noteIndex + 21;
  const pitchClass = ((midiNote % OCTAVE_SIZE) + OCTAVE_SIZE) % OCTAVE_SIZE;
  return `${NOTE_NAMES[pitchClass]}${Math.floor(midiNote / OCTAVE_SIZE) - 1}`;
}

export function PianoRoll({
  tracks,
  audioStartTime,
  visualLeadSeconds,
  tonic,
  keyLabel,
  showKey = true,
  emphasizeTonic = false,
  showAmbiguity = false,
  showModeDifferences = false,
  showSymbol = false,
  symbol,
}: PianoRollProps) {
  const [audioTime, setAudioTime] = useState(0);
  const sortedNotes = tracks
    .flatMap((track) => track.notes.flatMap((note) => note.noteIndices))
    .sort((a, b) => a - b);
  const middle = Math.floor(sortedNotes.length / 2);
  const medianNote = sortedNotes.length === 0
    ? 39 + (tonic ?? 0)
    : sortedNotes.length % 2 === 0
      ? (sortedNotes[middle - 1] + sortedNotes[middle]) / 2
      : sortedNotes[middle];
  const octaveStart = Math.floor(medianNote - (OCTAVE_SIZE - 1) / 2);
  const firstVisibleNote = Math.min(sortedNotes[0] ?? octaveStart, octaveStart);
  const lastVisibleNote = Math.max(
    sortedNotes[sortedNotes.length - 1] ?? octaveStart + OCTAVE_SIZE - 1,
    octaveStart + OCTAVE_SIZE - 1,
  );
  const visibleNoteCount = lastVisibleNote - firstVisibleNote + 1;
  const pitchClasses = tonic === undefined
    ? null
    : {
      major: new Set([...MAJOR_INTERVALS].map((interval) => (tonic + interval) % OCTAVE_SIZE)),
      minor: new Set([...MINOR_INTERVALS].map((interval) => (tonic + interval) % OCTAVE_SIZE)),
    };
  const elapsed = audioTime - audioStartTime + visualLeadSeconds;
  const activeTrack = tracks.reduce<PianoRollTrack | undefined>(
    (selected, track) => elapsed >= track.startOffset ? track : selected,
    undefined,
  ) ?? tracks[0];
  const progress = activeTrack
    ? Math.max(0, Math.min(activeTrack.duration, elapsed - activeTrack.startOffset))
    : 0;

  useEffect(() => {
    if (tracks.length === 0) return;
    let animationFrame = 0;
    const updateAudioTime = () => {
      const nextAudioTime = getAudioContext().currentTime;
      setAudioTime(nextAudioTime);
      const finalTrackEnd = Math.max(
        ...tracks.map((track) => track.startOffset + track.duration),
      );
      if (nextAudioTime - audioStartTime < finalTrackEnd) {
        animationFrame = requestAnimationFrame(updateAudioTime);
      }
    };
    animationFrame = requestAnimationFrame(updateAudioTime);
    return () => cancelAnimationFrame(animationFrame);
  }, [audioStartTime, tracks]);

  return (
    <div
      className="piano-roll chromatone"
      aria-label={keyLabel ? `${keyLabel} piano roll` : "Piano roll"}
    >
      {showSymbol && symbol && (
        <div className="piano-roll-heading">
          <MusicSymbol className="piano-roll-symbol" type={symbol} />
        </div>
      )}
      <div className="piano-roll-tracks">
        {activeTrack && (
          <section className="piano-roll-track">
            <div className="piano-roll-body">
              <div className="piano-roll-rows">
                {Array.from({ length: visibleNoteCount }, (_, reverseIndex) => {
                  const noteIndex = lastVisibleNote - reverseIndex;
                  const midiNote = noteIndex + 21;
                  const pitchClass = ((midiNote % OCTAVE_SIZE) + OCTAVE_SIZE) % OCTAVE_SIZE;
                  const isRoot = tonic !== undefined && pitchClass === tonic;
                  const isAboveRoot = tonic !== undefined && pitchClass === (tonic + 1) % OCTAVE_SIZE;
                  const isMajor = Boolean(showModeDifferences && pitchClasses?.major.has(pitchClass));
                  const isMinor = Boolean(showModeDifferences && pitchClasses?.minor.has(pitchClass));
                  const hasModeShift = showAmbiguity && activeTrack.notes.some((note) =>
                    note.noteIndices.includes(noteIndex)
                    && note.modeShiftedPitches?.some((pitch) => pitch.currentNoteIndex === noteIndex),
                  );
                  const isInCurrentKey = !pitchClasses
                    || pitchClasses.major.has(pitchClass)
                    || pitchClasses.minor.has(pitchClass);
                  const majorOnly = isMajor && !isMinor;
                  const minorOnly = isMinor && !isMajor;
                  return (
                    <div
                      aria-label={noteName(noteIndex)}
                      className={[
                        "piano-roll-row",
                        (showKey || emphasizeTonic) && isRoot ? "is-root" : "",
                        (showKey || emphasizeTonic) && isAboveRoot ? "is-root-above" : "",
                        hasModeShift ? "has-mode-shift" : "",
                      ].filter(Boolean).join(" ")}
                      key={noteIndex}
                    >
                      <span className="piano-roll-note-label">
                        {isInCurrentKey ? noteName(noteIndex) : ""}
                      </span>
                      <div className="piano-roll-lane">
                        {activeTrack.notes.flatMap((note, notePosition) => {
                          const onset = note.onset ?? 0;
                          const isPlaying = progress >= onset && progress < onset + note.duration;
                          const modeShift = showAmbiguity
                            ? note.modeShiftedPitches?.find(
                              (pitch) => pitch.currentNoteIndex === noteIndex,
                            )
                            : undefined;
                          return note.noteIndices.includes(noteIndex)
                            ? [
                              <span
                                aria-hidden="true"
                                className={[
                                  "piano-roll-note",
                                  isPlaying ? "is-playing" : "",
                                  modeShift ? "is-mode-shift" : "",
                                  majorOnly ? "is-major-only" : "",
                                  minorOnly ? "is-minor-only" : "",
                                  modeShift
                                    ? modeShift.alternateNoteIndex > modeShift.currentNoteIndex
                                      ? "is-mode-shift-up"
                                      : "is-mode-shift-down"
                                    : "",
                                ].filter(Boolean).join(" ")}
                                key={`${notePosition}-${noteIndex}`}
                                style={{
                                  left: `${onset / activeTrack.duration * 100}%`,
                                  width: `max(2px, calc(${note.duration / activeTrack.duration * 100}% - 2px))`,
                                }}
                              />,
                            ]
                            : [];
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}
        {tracks.length === 0 && (
          <div className="piano-roll-rows" aria-label="Piano roll">
            {Array.from({ length: visibleNoteCount }, (_, reverseIndex) => {
              const noteIndex = lastVisibleNote - reverseIndex;
              const midiNote = noteIndex + 21;
              const pitchClass = ((midiNote % OCTAVE_SIZE) + OCTAVE_SIZE) % OCTAVE_SIZE;
              const isInCurrentKey = !pitchClasses
                || pitchClasses.major.has(pitchClass)
                || pitchClasses.minor.has(pitchClass);
              return (
                <div className="piano-roll-row" key={noteIndex}>
                  <span className="piano-roll-note-label">
                    {isInCurrentKey ? noteName(noteIndex) : ""}
                  </span>
                  <div className="piano-roll-lane" />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

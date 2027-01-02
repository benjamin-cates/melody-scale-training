import { useEffect, useRef, useState } from "react";
import {
    getAudioContext,
    getTimbre,
    playTone,
    preloadTimbre,
    type AudioVoice,
} from "./audio/audio";
import { CHORD_SEQUENCE_DURATION, CHORD_SEQUENCE_GAP, getChordPlaybackEvents, type ChordPlaybackEvent } from "./audio/chord-playback";
import { Chromatone } from "./audio/Chromatone";
import { MusicSymbol, type MusicSymbolType } from "./audio/MusicSymbol";
import { PianoRoll, type PianoRollModeShift, type PianoRollTrack } from "./audio/PianoRoll";
import { isPianoRollEnabled, subscribeToPianoRollChanges } from "./audio/piano-roll-settings";
import { getEssenPracticeNotes } from "./audio/essen-practice";
import {
    convertSongModeNotes,
    decodeSongNotes,
    getSongNotes,
    NOTE_NAMES,
    SONGS,
    type Scale,
    type Song,
    type SongNote,
} from "./audio/music";
import { useSongClassification } from "./audio/useSongClassification";

type PitchAnswer = "increasing" | "decreasing";
type ChordAnswer = "same" | "different";
type ChordOddballAnswer = "first" | "second" | "third";
type MelodyAnswer = "major" | "minor";
type Answer = PitchAnswer | ChordAnswer | ChordOddballAnswer | MelodyAnswer;
type SequencedPlaybackEvent = ChordPlaybackEvent & {
    sequenceIndex?: number;
    modeShiftedPitches?: PianoRollModeShift[];
};

const VISUAL_ATTACK_LEAD_SECONDS = 0.07;
const PIANO_ROLL_VISUAL_LEAD_SECONDS = 0.07;
const EMPTY_PIANO_ROLL_TRACKS: PianoRollTrack[] = [];

export interface Question {
    id: string;
    guidance?: "visual" | "visual-enhanced" | "answer" | "none";
    type: "pitch" | "chord" | "melody";
    trainingPhase?: "practice" | "evaluation";
    rootNote?: number;
    secondNote?: number;
    secondInterval?: number;
    chordIntervals?: [number, number, number];
    melodyPair?: {
        first: { mode: Scale; tempoBpm: number };
        second: { mode: Scale; tempoBpm: number };
    };
    presentation?: "note-note-chord";
    songTitle?: string;
    trainingLevel?: number;
    frequencyHz?: 110 | 220 | 440;
    frequencyRovingSemitones?: number;
    tempoBpm?: number;
    tempoDifferenceBpm?: number;
    transposeSemitones?: number;
    sourceTonic?: number;
    sourceScale?: Scale;
    melodyMode?: Scale;
    correctAnswer: Answer;
}

export type UserResponse = {
    question: Question;
    answer: Answer;
    isEvaluation: boolean;
    startedAt?: string;
    timeElapsedMs?: number;
    replayEvents?: number[];
};

type TestQuestionProps = {
    question: Question;
    giveAnswerFeedback: boolean;
    isDebug: boolean;
    recordTiming?: boolean;
    debugSkipLabel?: string;
    onResponse: (response: UserResponse) => void;
    onSkip: () => void;
};

function optionsFor(question: Question): { value: Answer; label: string }[] {
    if (question.type === "pitch") {
        return [
            { value: "decreasing", label: "Decreasing pitch" },
            { value: "increasing", label: "Increasing pitch" },
        ];
    }
    if (question.type === "chord") {
        if (question.chordIntervals) {
            return (["first", "second", "third"] as const).map((value) => ({
                value,
                label: value[0].toUpperCase() + value.slice(1),
            }));
        }
        return [
            { value: "same", label: "Same" },
            { value: "different", label: "Different" },
        ];
    }
    if (question.melodyPair) {
        return [
            { value: "first", label: "First" },
            { value: "second", label: "Second" },
        ];
    }
    return [
        { value: "major", label: "Major (positive affect)" },
        { value: "minor", label: "Minor (negative affect)" },
    ];
}

async function getPlaybackEvents(question: Question, melodySong?: Song): Promise<SequencedPlaybackEvent[]> {
    if (question.type === "pitch") {
        return [
            { noteIndices: [question.rootNote!], onset: 0, duration: 0.7 },
            { noteIndices: [question.secondNote!], onset: 0.6, duration: 0.7 },
        ];
    }
    if (question.type === "chord") {
        const root = question.rootNote!;
        if (question.chordIntervals) {
            return question.chordIntervals.flatMap((interval, index) =>
                getChordPlaybackEvents(
                    [root, root + interval],
                    index * (CHORD_SEQUENCE_DURATION + CHORD_SEQUENCE_GAP),
                ).map((event) => ({ ...event, sequenceIndex: index })));
        }
        const first: [number, number] = [root, root + 4];
        const second: [number, number] = [root, root + question.secondInterval!];
        return [
            ...getChordPlaybackEvents(first),
            ...getChordPlaybackEvents(second, CHORD_SEQUENCE_DURATION + CHORD_SEQUENCE_GAP),
        ];
    }
    let notes: SongNote[];
    if (question.sourceTonic !== undefined) {
        if (!question.songTitle) throw new Error("Essen practice question is missing its song title.");
        notes = getEssenPracticeNotes(question.songTitle);
    } else {
        notes = await getSongNotes(melodySong!);
    }
    const transpose = question.transposeSemitones ?? 0;
    const getModeNotes = (mode: Scale) =>
        question.sourceTonic !== undefined
            && question.sourceScale
            && question.sourceScale !== mode
            ? convertSongModeNotes(notes, question.sourceTonic, question.sourceScale)
            : notes;
    const getMelodyEvents = (
        melodyNotes: SongNote[],
        alternateModeNotes: SongNote[],
        tempoBpm: number,
        startAt: number,
        sequenceIndex?: number,
    ) => {
        let curOnset = 0;
        const beatDuration = 60 / tempoBpm;
        const events = melodyNotes.flatMap((note, songNotePosition): SequencedPlaybackEvent[] => {
            const onset = note.onset ?? curOnset;
            if (onset >= 15) return [];
            curOnset = onset + note.duration;
            const modeShiftedPitches = note.noteIndices.flatMap((noteIndex, pitchPosition) => {
                const alternateNoteIndex = alternateModeNotes[songNotePosition]?.noteIndices[pitchPosition];
                return alternateNoteIndex !== undefined && alternateNoteIndex !== noteIndex
                    ? [{
                        currentNoteIndex: noteIndex + transpose,
                        alternateNoteIndex: alternateNoteIndex + transpose,
                    }]
                    : [];
            });
            return [{
                noteIndices: note.noteIndices.map((noteIndex) => noteIndex + transpose),
                onset: startAt + onset * beatDuration,
                duration: note.duration * beatDuration,
                ...(modeShiftedPitches.length > 0 ? { modeShiftedPitches } : {}),
                ...(sequenceIndex === undefined ? {} : { sequenceIndex }),
            }];
        });
        const duration = Math.max(0, ...events.map((event) => event.onset + event.duration)) - startAt;
        return { events, duration };
    };

    if (question.melodyPair) {
        const firstMode = question.melodyPair.first.mode;
        const secondMode = question.melodyPair.second.mode;
        const firstNotes = getModeNotes(firstMode);
        const secondNotes = getModeNotes(secondMode);
        const first = getMelodyEvents(
            firstNotes,
            secondNotes,
            question.melodyPair.first.tempoBpm,
            0,
            0,
        );
        const second = getMelodyEvents(
            secondNotes,
            firstNotes,
            question.melodyPair.second.tempoBpm,
            first.duration + CHORD_SEQUENCE_GAP,
            1,
        );
        return [...first.events, ...second.events];
    }

    const melodyMode = question.melodyMode ?? question.sourceScale ?? "major";
    const alternateMode = melodyMode === "major" ? "minor" : "major";
    return getMelodyEvents(
        getModeNotes(melodyMode),
        getModeNotes(alternateMode),
        question.tempoBpm ?? 104,
        0,
    ).events;
}

export function TestQuestion({
    question,
    giveAnswerFeedback,
    isDebug,
    recordTiming = true,
    debugSkipLabel,
    onResponse,
    onSkip,
}: TestQuestionProps) {
    const [answer, setAnswer] = useState<Answer | null>(null);
    const startedAt = useRef<Date | null>(recordTiming ? new Date() : null);
    const replayEvents = useRef<number[]>([]);
    const playbackStartTimeout = useRef<number | null>(null);
    const oscillators = useRef<AudioVoice[]>([]);
    const soundFontStartTimeouts = useRef<number[]>([]);
    const playbackGeneration = useRef(0);
    const animationFrame = useRef<number | null>(null);
    const activeNotesSignature = useRef("");
    const previousActiveEventIndices = useRef<number[]>([]);
    const [activeNotes, setActiveNotes] = useState<SongNote[]>([]);
    const [activeChoiceIndex, setActiveChoiceIndex] = useState<number | null>(null);
    const [noteAttack, setNoteAttack] = useState<{ id: number; noteIndices: number[] } | null>(null);
    const [pianoRollEnabled, setPianoRollEnabled] = useState(isPianoRollEnabled);
    const [pianoRollTimeline, setPianoRollTimeline] = useState<{
        tracks: PianoRollTrack[];
        audioStartTime: number;
    } | null>(null);

    useEffect(
        () => subscribeToPianoRollChanges(() => setPianoRollEnabled(isPianoRollEnabled())),
        [],
    );

    const stopPlayback = () => {
        playbackGeneration.current += 1;
        setPianoRollTimeline(null);
        soundFontStartTimeouts.current.forEach((timeout) => window.clearTimeout(timeout));
        soundFontStartTimeouts.current = [];
        if (animationFrame.current !== null) {
            cancelAnimationFrame(animationFrame.current);
            animationFrame.current = null;
        }
        oscillators.current.forEach((oscillator) => {
            try {
                oscillator.stop();
            } catch {
            }
            oscillator.disconnect();
        });
        oscillators.current = [];
        activeNotesSignature.current = "";
        previousActiveEventIndices.current = [];
        setActiveNotes([]);
        setActiveChoiceIndex(null);
    };

    const playQuestion = async () => {
        stopPlayback();
        const generation = playbackGeneration.current;
        const context = getAudioContext();
        await context.resume();
        if (playbackGeneration.current !== generation) return;
        const melodySong = question.type === "melody"
            ? SONGS.find((song) => song.title === question.songTitle)
            : undefined;
        const events = await getPlaybackEvents(question, melodySong);
        if (playbackGeneration.current !== generation) return;
        const timbre = getTimbre();
        const usesSoundFont = timbre === "piano" || timbre === "marimba";
        if (usesSoundFont) {
            try {
                await preloadTimbre(timbre);
            } catch (error) {
                console.error(`Unable to prepare ${timbre} SoundFont for question playback`, error);
                return;
            }
            if (playbackGeneration.current !== generation) return;
        }
        const sequenceWindows = new Map<number, { start: number; end: number }>();
        for (const event of events) {
            if (event.sequenceIndex === undefined) continue;
            const window = sequenceWindows.get(event.sequenceIndex);
            sequenceWindows.set(event.sequenceIndex, {
                start: window ? Math.min(window.start, event.onset) : event.onset,
                end: window
                    ? Math.max(window.end, event.onset + event.duration)
                    : event.onset + event.duration,
            });
        }
        const start = context.currentTime + 0.05;
        const melodyPair = question.melodyPair;
        const rollTracks: PianoRollTrack[] = melodyPair
            ? ([0, 1] as const).flatMap((sequenceIndex) => {
                const window = sequenceWindows.get(sequenceIndex);
                if (!window) return [];
                return [{
                    duration: window.end - window.start,
                    startOffset: window.start,
                    notes: events
                        .filter((event) => event.sequenceIndex === sequenceIndex)
                        .map((event) => ({
                            noteIndices: event.noteIndices,
                            onset: event.onset - window.start,
                            duration: event.duration,
                            ...(event.modeShiftedPitches
                                ? { modeShiftedPitches: event.modeShiftedPitches }
                                : {}),
                        })),
                }];
            })
            : [{
                duration: Math.max(0, ...events.map((event) => event.onset + event.duration)),
                startOffset: 0,
                notes: events,
            }];
        setPianoRollTimeline({ tracks: rollTracks, audioStartTime: start });
        events.forEach((event) => {
            event.noteIndices.forEach((noteIndex) => {
                const noteStart = start + event.onset;
                if (usesSoundFont) {
                    const timeout = window.setTimeout(() => {
                        soundFontStartTimeouts.current = soundFontStartTimeouts.current
                            .filter((scheduledTimeout) => scheduledTimeout !== timeout);
                        if (playbackGeneration.current !== generation) return;
                        oscillators.current.push(playTone(noteIndex, noteStart, event.duration));
                    }, Math.max(0, (noteStart - context.currentTime) * 1000));
                    soundFontStartTimeouts.current.push(timeout);
                } else {
                    oscillators.current.push(playTone(noteIndex, noteStart, event.duration));
                }
            });
        });

        const updateActiveNotes = () => {
            const elapsed = context.currentTime - start;
            if (sequenceWindows.size > 0) {
                const nextChoiceIndex = [...sequenceWindows.entries()].find(
                    ([, window]) => elapsed >= window.start && elapsed < window.end,
                )?.[0] ?? null;
                setActiveChoiceIndex((current) =>
                    current === nextChoiceIndex ? current : nextChoiceIndex);
            }
            const visibleEventIndices: number[] = [];
            const activeEventIndices: number[] = [];
            const nextActiveNotes: SongNote[] = [];
            events.forEach((event, index) => {
                if (
                    elapsed < event.onset - VISUAL_ATTACK_LEAD_SECONDS
                    || elapsed >= event.onset + event.duration
                ) return;
                visibleEventIndices.push(index);
                nextActiveNotes.push({ noteIndices: event.noteIndices, duration: event.duration });
                if (elapsed >= event.onset) activeEventIndices.push(index);
            });
            const signature = visibleEventIndices.join("|");
            if (signature !== activeNotesSignature.current) {
                activeNotesSignature.current = signature;
                setActiveNotes(nextActiveNotes);
            }
            const newlyStartedEvents = activeEventIndices.filter(
                (index) => !previousActiveEventIndices.current.includes(index),
            );
            previousActiveEventIndices.current = activeEventIndices;
            if (newlyStartedEvents.length > 0) {
                setNoteAttack((attack) => ({
                    id: (attack?.id ?? 0) + 1,
                    noteIndices: newlyStartedEvents.flatMap((index) => events[index].noteIndices),
                }));
            }
            if (elapsed < Math.max(0, ...events.map((event) => event.onset + event.duration))) {
                animationFrame.current = requestAnimationFrame(updateActiveNotes);
            } else {
                animationFrame.current = null;
            }
        };
        animationFrame.current = requestAnimationFrame(updateActiveNotes);
    };

    useEffect(() => {
        startedAt.current = recordTiming ? new Date() : null;
        replayEvents.current = recordTiming ? [0] : [];
        playbackStartTimeout.current = window.setTimeout(() => {
            playbackStartTimeout.current = null;
            void playQuestion();
        }, 1000);
        return () => {
            if (playbackStartTimeout.current !== null) {
                window.clearTimeout(playbackStartTimeout.current);
                playbackStartTimeout.current = null;
            }
            stopPlayback();
        };
    }, [question, recordTiming]);

    const hearAgain = () => {
        if (playbackStartTimeout.current !== null) {
            window.clearTimeout(playbackStartTimeout.current);
            playbackStartTimeout.current = null;
        }
        if (recordTiming && startedAt.current) {
            replayEvents.current = [...replayEvents.current, Date.now() - startedAt.current.getTime()];
        }
        playQuestion();
    };

    const submitAnswer = (selectedAnswer: Answer) => {
        const response: UserResponse = {
            question,
            answer: selectedAnswer,
            isEvaluation: question.trainingPhase === "evaluation",
        };
        if (recordTiming && startedAt.current) {
            response.startedAt = startedAt.current.toISOString();
            response.timeElapsedMs = Date.now() - startedAt.current.getTime();
            response.replayEvents = replayEvents.current;
        }
        onResponse(response);
    };

    const feedbackClass = answer === null
        ? ""
        : answer === question.correctAnswer
            ? "is-correct"
            : "is-incorrect";
    const melodySong = question.type === "melody"
        ? SONGS.find((song) => song.title === question.songTitle)
        : undefined;
    const melodyKey = useSongClassification(melodySong ?? null);
    const showVisual = question.guidance === "visual" || question.guidance === "visual-enhanced";
    const showEnhancedVisual = question.guidance === "visual-enhanced";
    const originalTonic = question.sourceTonic ?? (melodySong
        ? melodyKey.status === "ready"
            ? melodyKey.classification?.tonic
            : melodySong.tonic
        : undefined);
    const questionTonic = melodySong && originalTonic !== undefined
        ? ((originalTonic + (question.transposeSemitones ?? 0)) % 12 + 12) % 12
        : (
            question.rootNote === undefined
                ? undefined
                : ((question.rootNote + 21) % 12 + 12) % 12
        );
    const melodyScale = question.melodyPair
        ? activeChoiceIndex === 0
            ? question.melodyPair.first.mode
            : activeChoiceIndex === 1 ? question.melodyPair.second.mode : undefined
        : question.melodyMode ?? (melodySong
            ? melodyKey.status === "ready"
                ? melodyKey.classification?.scale
                : melodySong.scale
            : undefined);
    const questionKeyLabel = melodySong
        ? questionTonic !== undefined && melodyScale
            ? `${NOTE_NAMES[questionTonic]} ${melodyScale}`
            : undefined
        : (
            questionTonic === undefined ? undefined : `${NOTE_NAMES[questionTonic]} major`
        );
    const questionSymbol: MusicSymbolType | undefined = question.type === "chord"
        ? "chord"
        : question.type === "melody" ? "melody"
            : "note";
    const hidePianoRoll = pianoRollEnabled && !showVisual && question.type === "melody";
    const visualFeedback = pianoRollEnabled && !hidePianoRoll ? (
        <PianoRoll
            keyLabel={showEnhancedVisual ? questionKeyLabel : undefined}
            tonic={questionTonic}
            showKey={showEnhancedVisual}
            emphasizeTonic={showEnhancedVisual}
            visualLeadSeconds={PIANO_ROLL_VISUAL_LEAD_SECONDS}
            showAmbiguity={question.guidance === "visual"}
            showModeDifferences={showEnhancedVisual && question.type === "melody"}
            showSymbol={!showVisual}
            symbol={questionSymbol}
            tracks={pianoRollTimeline?.tracks ?? EMPTY_PIANO_ROLL_TRACKS}
            audioStartTime={pianoRollTimeline?.audioStartTime ?? 0}
        />
    ) : !pianoRollEnabled && showVisual ? (
        <Chromatone
            keyLabel={showEnhancedVisual ? questionKeyLabel : undefined}
            tonic={showEnhancedVisual ? questionTonic : undefined}
            activeNotes={activeNotes}
            noteAttack={noteAttack}
            showKey={showEnhancedVisual && question.type === "melody"}
            showNotes
            showNoteDirection={showEnhancedVisual && question.type === "pitch"}
            showChordLines={
                showEnhancedVisual
                    && (question.type !== "chord" || activeNotes.some((note) => note.noteIndices.length > 1))
                    ? "tonic-only"
                    : "none"
            }
            emphasizeTonic={showEnhancedVisual}
            symbol={questionSymbol}
        />
    ) : null;

    return (
        <>
            {visualFeedback ?? (
                <div className="test-art" aria-hidden="true">
                    <span className="test-orbit" />

                    <MusicSymbol className="test-music-symbol" type={questionSymbol} />

                </div>
            )}
            {melodyKey.status === "error" && (
                <p className="melody-analyzer-status" role="alert">
                    Could not analyze melody key: {melodyKey.message}
                </p>
            )}
            <p className={`sequence-status ${giveAnswerFeedback ? feedbackClass : ""}`} aria-live="polite">
                {giveAnswerFeedback && answer !== null
                    ? answer === question.correctAnswer ? "Correct" : "Not quite"
                    : question.type === "chord" && question.chordIntervals
                        ? "Which one is different?"
                        : question.type === "melody" && question.melodyPair
                            ? "Which song is in major mode (Happier)?"
                            : "Listen, then choose an answer"}
            </p>
            <div className="test-form">
                <fieldset>
                    <div className="choice-row">
                        {optionsFor(question).map((option) => {
                            const optionIndex = option.value === "first"
                                ? 0
                                : option.value === "second"
                                    ? 1
                                    : option.value === "third" ? 2 : -1;
                            const isPlaying = (question.chordIntervals !== undefined
                                || question.melodyPair !== undefined)
                                && activeChoiceIndex === optionIndex;
                            return (
                                <label
                                    aria-label={isPlaying ? `${option.label}, currently playing` : option.label}
                                    className={[
                                        answer === option.value ? "selected" : "",
                                        isPlaying ? "is-playing" : "",
                                    ].filter(Boolean).join(" ")}
                                    key={option.value}
                                >
                                    <input
                                        type="radio"
                                        name={question.id}
                                        checked={answer === option.value}
                                        onChange={() => {
                                            setAnswer(option.value);
                                            submitAnswer(option.value);
                                        }}
                                    />
                                    {option.label}
                                </label>
                            );
                        })}
                    </div>
                </fieldset>
                <div className="test-actions">
                    <button className="secondary-button" type="button" onClick={hearAgain}>
                        Hear again
                    </button>
                    {isDebug && (
                        <button className="secondary-button" type="button" onClick={onSkip}>
                            {debugSkipLabel ?? "Skip 10 questions"}
                        </button>
                    )}
                </div>
            </div>
        </>
    );
}
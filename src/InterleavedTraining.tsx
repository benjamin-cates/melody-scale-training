import { useEffect, useRef, useState } from "react";
import type { Song } from "./audio/music";
import { getEssenPracticeSongPools } from "./audio/essen-practice";
import { TestQuestion, type Question, type UserResponse } from "./TestQuestion";

type TrainingLevels = {
  chordLevel: number;
  melodyLevel: number;
};

type Skill = "chord" | "melody";
type SessionPhase = "practice" | "evaluation";
type LevelChange = "up" | "down" | "same";
type Accuracy = { correct: number; total: number; percentage: number };
type AccuracyReport = {
  chordPractice: Accuracy;
  melodyPractice: Accuracy;
  chordEvaluation: Accuracy;
  melodyEvaluation: Accuracy;
};

type TrainingState = {
  questions: Question[];
  questionIndex: number;
  sectionIndex: number;
  responses: UserResponse[];
  levels: TrainingLevels;
  phase: SessionPhase | "results";
  accuracyReport?: AccuracyReport;
  levelChanges?: Record<Skill, LevelChange>;
  results?: InterleavedTrainingResults;
};

type AnswerFeedback = {
  isCorrect: boolean;
};

export type InterleavedTrainingResults = {
  responses: UserResponse[];
  chordLevel: number;
  melodyLevel: number;
  accuracy: AccuracyReport;
  levelChanges: Record<Skill, LevelChange>;
};

type InterleavedTrainingProps = {
  initialLevels: TrainingLevels;
  debugEnabled: boolean;
  onComplete: (results: InterleavedTrainingResults) => void;
};

const BASE_TEMPO = 100;
const PRACTICE_SECTIONS = 16;
const PRACTICE_QUESTIONS_PER_SECTION = 5;
const EVALUATION_QUESTIONS_PER_SECTION = 10;
const TOTAL_QUESTIONS = PRACTICE_SECTIONS * PRACTICE_QUESTIONS_PER_SECTION
  + EVALUATION_QUESTIONS_PER_SECTION * 2;
const MAX_CHORD_LEVEL = 8;
const MAX_MELODY_LEVEL = 25;
const MELODY_TEMPO_SETTLE_LEVEL = 19;
const MELODY_TONE_SHIFT_START_LEVEL = 20;
const MAX_MELODY_TONE_SHIFT_SEMITONES = 6;
export const CHORD_PROMOTION_ACCURACY = 70;
export const CHORD_DEMOTION_ACCURACY = 50;
export const MELODY_PROMOTION_ACCURACY = 80;
export const MELODY_DEMOTION_ACCURACY = 60;
const CHORD_BASE_FREQUENCIES = [110, 220, 440] as const;
const CHORD_FREQUENCY_ROVING_BY_LEVEL = [0, 0, 0, 0, 1, 2, 3, 6] as const;
const MELODY_TEMPO_DIFFERENCE_BY_LEVEL = Array.from(
  { length: MAX_MELODY_LEVEL },
  (_, index) => {
    return index + 1 < MELODY_TEMPO_SETTLE_LEVEL
      ? Math.round((10 * 0.85 ** index) * 10) / 10
      : 0;
  },
);
const MELODY_TONE_SHIFT_BY_LEVEL = Array.from(
  { length: MAX_MELODY_LEVEL },
  (_, index) => Math.min(
    MAX_MELODY_TONE_SHIFT_SEMITONES,
    Math.max(0, index + 1 - MELODY_TONE_SHIFT_START_LEVEL + 1),
  ),
);
export const CHORD_TRAINING_LEVELS = CHORD_FREQUENCY_ROVING_BY_LEVEL.map(
  (frequencyRovingSemitones, index) => ({
    level: index + 1,
    comparisonInterval: Math.min(index, 3),
    frequencyRovingSemitones,
  }),
);
export const MELODY_TRAINING_LEVELS = MELODY_TEMPO_DIFFERENCE_BY_LEVEL.map(
  (tempoDifferenceBpm, index) => ({
    level: index + 1,
    tempoDifferenceBpm,
    toneShiftSemitones: MELODY_TONE_SHIFT_BY_LEVEL[index],
  }),
);

function shuffle<T>(values: T[]) {
  const shuffled = [...values];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function randomInteger(minimum: number, maximum: number) {
  return Math.floor(Math.random() * (maximum - minimum + 1)) + minimum;
}

function createChordQuestion(
  level: number,
  sectionIndex: number,
  index: number,
  baseFrequency: (typeof CHORD_BASE_FREQUENCIES)[number],
  phase: SessionPhase,
): Question {
  const levelConfiguration = CHORD_TRAINING_LEVELS[level - 1];
  const comparisonInterval = levelConfiguration.comparisonInterval;
  const frequencyRovingSemitones = levelConfiguration.frequencyRovingSemitones;
  const baseNote = Math.round(12 * Math.log2(baseFrequency / 27.5));
  const frequencyOffset = randomInteger(-frequencyRovingSemitones, frequencyRovingSemitones);
  const oddPosition = randomInteger(0, 2);
  const chordIntervals: [number, number, number] = [4, 4, 4];
  chordIntervals[oddPosition] = comparisonInterval;

  return {
    id: `chord-${level}-${sectionIndex}-${index}`,
    type: "chord",
    rootNote: baseNote + frequencyOffset,
    chordIntervals,
    correctAnswer: (["first", "second", "third"] as const)[oddPosition],
    trainingLevel: level,
    trainingPhase: phase,
    frequencyHz: baseFrequency,
    frequencyRovingSemitones,
  };
}

function createMelodyQuestion(
  level: number,
  sectionIndex: number,
  index: number,
  majorIsFirst: boolean,
  trainingSongs: Song[],
  phase: SessionPhase,
): Question {
  if (trainingSongs.length === 0) {
    throw new Error("No Essen melodies are available for interleaved training.");
  }
  const song = trainingSongs[Math.floor(Math.random() * trainingSongs.length)];
  const levelConfiguration = MELODY_TRAINING_LEVELS[level - 1];
  const tempoDifferenceBpm = levelConfiguration.tempoDifferenceBpm;
  const toneShiftSemitones = levelConfiguration.toneShiftSemitones;
  const transposeSemitones = randomInteger(-toneShiftSemitones, toneShiftSemitones);
  const majorTempoBpm = BASE_TEMPO + tempoDifferenceBpm;
  const minorTempoBpm = BASE_TEMPO - tempoDifferenceBpm;

  return {
    id: `melody-${level}-${sectionIndex}-${index}`,
    type: "melody",
    songTitle: song.title,
    melodyPair: majorIsFirst
      ? {
        first: { mode: "major", tempoBpm: majorTempoBpm },
        second: { mode: "minor", tempoBpm: minorTempoBpm },
      }
      : {
        first: { mode: "minor", tempoBpm: minorTempoBpm },
        second: { mode: "major", tempoBpm: majorTempoBpm },
      },
    correctAnswer: majorIsFirst ? "first" : "second",
    trainingLevel: level,
    trainingPhase: phase,
    sourceTonic: 7,
    sourceScale: "major",
    tempoDifferenceBpm,
    transposeSemitones,
  };
}

function createQuestionSection(
  skill: Skill,
  level: number,
  sectionIndex: number,
  count: number,
  trainingSongs: Song[],
  phase: SessionPhase,
) {
  const questions = skill === "chord"
    ? Array.from({ length: count }, (_, index) =>
      createChordQuestion(
        level,
        sectionIndex,
        index,
        CHORD_BASE_FREQUENCIES[index % CHORD_BASE_FREQUENCIES.length],
        phase,
      ))
    : Array.from({ length: count }, (_, index) =>
      createMelodyQuestion(
        level,
        sectionIndex,
        index,
        index % 2 === 0,
        trainingSongs,
        phase,
      ));

  if (phase === "evaluation") {
    return shuffle(questions).map((question) => ({ ...question, guidance: "none" as const }));
  }

  const isEvenSection = sectionIndex % 2 === 0;
  const guidance: NonNullable<Question["guidance"]>[] = shuffle([
    ...Array.from({ length: isEvenSection ? 1 : 2 }, () => "none" as const),
    ...Array.from({ length: 2 }, () => "visual" as const),
    ...Array.from({ length: isEvenSection ? 2 : 1 }, () => "visual-enhanced" as const),
  ]);
  return shuffle(questions)
    .map((question, index) => ({ ...question, guidance: guidance[index] }));
}

function getDebugQuestionDetails(question: Question) {
  if (question.type === "chord") {
    return [
      `Base frequency: ${question.frequencyHz} Hz`,
      `Odd chord: ${question.correctAnswer}`,
      ...(question.chordIntervals
        ? [`Intervals: ${question.chordIntervals.join(", ")}`]
        : []),
      ...(question.frequencyRovingSemitones
        ? [`Frequency roving: +/-${question.frequencyRovingSemitones} semitones`]
        : []),
    ].join(" | ");
  }
  if (question.type === "melody") {
    const tonicShift = question.transposeSemitones ?? 0;
    const tempoRange = question.melodyPair
      ? Math.abs(question.melodyPair.first.tempoBpm - question.melodyPair.second.tempoBpm)
      : undefined;
    return [
      ...(question.melodyPair
        ? [
          `Major mode: ${question.correctAnswer}`,
          `Tempo range: ${tempoRange} BPM`,
        ]
        : [`Answer: ${question.correctAnswer}`]),
      `Tonic shift: ${tonicShift > 0 ? "+" : ""}${tonicShift} semitones`,
      `Song: ${question.songTitle}`,
    ].join(" | ");
  }
  return "";
}

function createInitialState(levels: TrainingLevels, trainingSongs: Song[]): TrainingState {
  const initialLevels = {
    chordLevel: Math.min(MAX_CHORD_LEVEL, Math.max(1, levels.chordLevel)),
    melodyLevel: Math.min(MAX_MELODY_LEVEL, Math.max(1, levels.melodyLevel)),
  };
  return {
    questions: createQuestionSection(
      "chord",
      initialLevels.chordLevel,
      0,
      PRACTICE_QUESTIONS_PER_SECTION,
      trainingSongs,
      "practice",
    ),
    questionIndex: 0,
    sectionIndex: 0,
    responses: [],
    levels: initialLevels,
    phase: "practice",
  };
}

function getAccuracy(responses: UserResponse[], skill: Skill, phase: SessionPhase): Accuracy {
  const matchingResponses = responses.filter(
    (response) =>
      response.question.type === skill
      && response.question.trainingPhase === phase,
  );
  const correct = matchingResponses.filter(
    (response) => response.answer === response.question.correctAnswer,
  ).length;
  return {
    correct,
    total: matchingResponses.length,
    percentage: matchingResponses.length === 0 ? 0 : (correct / matchingResponses.length) * 100,
  };
}

function getRandomAnswer(question: Question): UserResponse["answer"] {
  const options: UserResponse["answer"][] = question.type === "chord"
    ? question.chordIntervals
      ? ["first", "second", "third"]
      : ["same", "different"]
    : question.type === "melody"
      ? question.melodyPair
        ? ["first", "second"]
        : ["major", "minor"]
      : ["increasing", "decreasing"];
  return options[Math.floor(Math.random() * options.length)];
}

function getLevelOutcome(
  accuracy: number,
  currentLevel: number,
  promotionThreshold: number,
  demotionThreshold: number,
  maximumLevel: number,
): { level: number; change: LevelChange } {
  if (accuracy >= promotionThreshold && currentLevel < maximumLevel) {
    return { level: currentLevel + 1, change: "up" };
  }
  if (accuracy < demotionThreshold && currentLevel > 1) {
    return { level: currentLevel - 1, change: "down" };
  }
  return { level: currentLevel, change: "same" };
}

function createTrainingResults(
  responses: UserResponse[],
  initialLevels: TrainingLevels,
): InterleavedTrainingResults {
  const accuracy: AccuracyReport = {
    chordPractice: getAccuracy(responses, "chord", "practice"),
    melodyPractice: getAccuracy(responses, "melody", "practice"),
    chordEvaluation: getAccuracy(responses, "chord", "evaluation"),
    melodyEvaluation: getAccuracy(responses, "melody", "evaluation"),
  };
  const chordOutcome = getLevelOutcome(
    accuracy.chordEvaluation.percentage,
    initialLevels.chordLevel,
    CHORD_PROMOTION_ACCURACY,
    CHORD_DEMOTION_ACCURACY,
    MAX_CHORD_LEVEL,
  );
  const melodyOutcome = getLevelOutcome(
    accuracy.melodyEvaluation.percentage,
    initialLevels.melodyLevel,
    MELODY_PROMOTION_ACCURACY,
    MELODY_DEMOTION_ACCURACY,
    MAX_MELODY_LEVEL,
  );
  return {
    responses,
    chordLevel: chordOutcome.level,
    melodyLevel: melodyOutcome.level,
    accuracy,
    levelChanges: {
      chord: chordOutcome.change,
      melody: melodyOutcome.change,
    },
  };
}

export function InterleavedTraining({
  initialLevels,
  debugEnabled,
  onComplete,
}: InterleavedTrainingProps) {
  const [training, setTraining] = useState<TrainingState | null>(null);
  const [loadError, setLoadError] = useState("");
  const [poolLoadAttempt, setPoolLoadAttempt] = useState(0);
  const [answerFeedback, setAnswerFeedback] = useState<AnswerFeedback | null>(null);
  const trainingRef = useRef(training);
  const songPoolsRef = useRef<{ trainingSongs: Song[]; testingSongs: Song[] }>({
    trainingSongs: [],
    testingSongs: [],
  });
  const completeRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const finishTraining = () => {
    if (completeRef.current) return;
    const finalState = trainingRef.current;
    if (!finalState?.results) return;
    completeRef.current = true;
    onCompleteRef.current(finalState.results);
  };

  useEffect(() => {
    let active = true;
    void getEssenPracticeSongPools().then((songPools) => {
      if (!active) return;
      if (songPools.trainingSongs.length === 0 || songPools.testingSongs.length === 0) {
        throw new Error("No Essen songs match the practice selection filters.");
      }
      songPoolsRef.current = songPools;
      const initialState = createInitialState(initialLevels, songPools.trainingSongs);
      trainingRef.current = initialState;
      setTraining(initialState);
    }).catch((error: unknown) => {
      if (active) {
        setLoadError(error instanceof Error ? error.message : String(error));
      }
    });
    return () => {
      active = false;
    };
  }, [initialLevels.chordLevel, initialLevels.melodyLevel, poolLoadAttempt]);

  useEffect(() => {
    if (!answerFeedback) return;
    const timeout = window.setTimeout(() => setAnswerFeedback(null), 1600);
    return () => window.clearTimeout(timeout);
  }, [answerFeedback]);

  const handleResponse = (response: UserResponse) => {
    if (completeRef.current) return;
    const previous = trainingRef.current;
    if (!previous || previous.phase === "results") return;
    const isCorrect = response.answer === response.question.correctAnswer;
    const responses = [...previous.responses, response];
    const sectionQuestionCount = previous.phase === "practice"
      ? PRACTICE_QUESTIONS_PER_SECTION
      : EVALUATION_QUESTIONS_PER_SECTION;
    const nextQuestionIndex = previous.questionIndex + 1;
    let nextState: TrainingState;
    if (nextQuestionIndex < sectionQuestionCount) {
      nextState = { ...previous, questionIndex: nextQuestionIndex, responses };
    } else {
      const nextSectionIndex = previous.sectionIndex + 1;
      if (previous.sectionIndex === PRACTICE_SECTIONS + 1) {
        const results = createTrainingResults(responses, initialLevels);
        nextState = {
          ...previous,
          questions: [],
          questionIndex: 0,
          sectionIndex: nextSectionIndex,
          responses,
          levels: {
            chordLevel: results.chordLevel,
            melodyLevel: results.melodyLevel,
          },
          phase: "results",
          accuracyReport: results.accuracy,
          levelChanges: results.levelChanges,
          results,
        };
      } else {
        const isEvaluation = nextSectionIndex >= PRACTICE_SECTIONS;
        const nextPhase: SessionPhase = isEvaluation ? "evaluation" : "practice";
        const nextSkill: Skill = isEvaluation
          ? nextSectionIndex === PRACTICE_SECTIONS ? "chord" : "melody"
          : nextSectionIndex % 2 === 0 ? "chord" : "melody";
        const sectionLevel = nextSkill === "chord"
          ? previous.levels.chordLevel
          : previous.levels.melodyLevel;
        const nextQuestions = createQuestionSection(
          nextSkill,
          sectionLevel,
          nextSectionIndex,
          isEvaluation ? EVALUATION_QUESTIONS_PER_SECTION : PRACTICE_QUESTIONS_PER_SECTION,
          isEvaluation ? songPoolsRef.current.testingSongs : songPoolsRef.current.trainingSongs,
          nextPhase,
        );
        nextState = {
          ...previous,
          questions: nextQuestions,
          questionIndex: 0,
          sectionIndex: nextSectionIndex,
          responses,
          phase: nextPhase,
        };
      }
    }

    setAnswerFeedback({ isCorrect });
    trainingRef.current = nextState;
    setTraining(nextState);
  };

  const skipToNextFive = () => {
    if (!debugEnabled || completeRef.current) return;
    const currentCount = trainingRef.current?.responses.length ?? 0;
    const targetCount = Math.min(
      TOTAL_QUESTIONS,
      (Math.floor(currentCount / PRACTICE_QUESTIONS_PER_SECTION) + 1)
      * PRACTICE_QUESTIONS_PER_SECTION,
    );
    while ((trainingRef.current?.responses.length ?? 0) < targetCount) {
      const current = trainingRef.current;
      const question = current?.questions[current.questionIndex];
      if (!current || current.phase === "results" || !question) break;
      handleResponse({
        question,
        answer: getRandomAnswer(question),
        isEvaluation: question.trainingPhase === "evaluation",
      });
    }
    setAnswerFeedback(null);
  };

  const currentQuestion = training?.questions[training.questionIndex];
  const currentSkill = currentQuestion?.type === "chord" ? "chord" : "melody";
  const currentLevel = currentSkill === "chord"
    ? training?.levels.chordLevel
    : training?.levels.melodyLevel;

  if (!training) {
    return (
      <section className="page-section test-page">
        <article className="test-card">
          {loadError
            ? (
              <>
                <p className="sequence-status is-incorrect" role="alert">Could not prepare Essen melodies: {loadError}</p>
                <button
                  className="secondary-button"
                  onClick={() => {
                    setLoadError("");
                    setPoolLoadAttempt((attempt) => attempt + 1);
                  }}
                  type="button"
                >
                  Retry
                </button>
              </>
            )
            : <p className="sequence-status" role="status">Preparing the filtered Essen melody pool...</p>}
        </article>
      </section>
    );
  }
  const completedQuestions = training.responses.length;
  const nextDebugSkipTarget = Math.min(
    TOTAL_QUESTIONS,
    (Math.floor(completedQuestions / PRACTICE_QUESTIONS_PER_SECTION) + 1)
    * PRACTICE_QUESTIONS_PER_SECTION,
  );
  const currentQuestionCount = training.phase === "evaluation"
    ? EVALUATION_QUESTIONS_PER_SECTION
    : PRACTICE_QUESTIONS_PER_SECTION;
  const currentSectionName = training.phase === "evaluation"
    ? `${currentSkill === "chord" ? "Chord" : "Melody"} evaluation`
    : `${currentSkill === "chord" ? "Chord" : "Melody"} practice`;

  if (training.phase === "results" && training.accuracyReport && training.levelChanges) {
    const accuracyRows: { label: string; accuracy: Accuracy }[] = [
      { label: "Chord practice", accuracy: training.accuracyReport.chordPractice },
      { label: "Melody practice", accuracy: training.accuracyReport.melodyPractice },
      { label: "Chord evaluation", accuracy: training.accuracyReport.chordEvaluation },
      { label: "Melody evaluation", accuracy: training.accuracyReport.melodyEvaluation },
    ];
    const levelChangeLabel = (skill: Skill, change: LevelChange) => {
      const skillLabel = skill === "chord" ? "Chord" : "Melody";
      const level = skill === "chord"
        ? training.levels.chordLevel
        : training.levels.melodyLevel;
      if (change === "up") return `${skillLabel} levelled up to ${level}.`;
      if (change === "down") return `${skillLabel} levelled down to ${level}.`;
      return `${skillLabel} level stays at ${level}.`;
    };
    return (
      <section className="page-section test-page">
        <article className="test-card training-results">
          <p className="eyebrow">Training complete | 100 of 100 questions</p>
          <h1>Your results</h1>
          {answerFeedback && (
            <div
              className={`training-feedback-hud ${answerFeedback.isCorrect ? "is-correct" : "is-incorrect"}`}
              role="status"
              aria-live="polite"
            >
              <span className="training-feedback-icon" aria-hidden="true">
                {answerFeedback.isCorrect ? "✓" : "✕"}
              </span>
              <span className="training-feedback-copy">
                <strong>{answerFeedback.isCorrect ? "Correct" : "Incorrect"}</strong>
              </span>
            </div>
          )}
          <ul className="training-results-list">
            {accuracyRows.map(({ label, accuracy }) => (
              <li key={label}>
                <span>{label}</span>
                <strong>{accuracy.percentage.toFixed(0)}%</strong>
                <small>{accuracy.correct} of {accuracy.total} correct</small>
              </li>
            ))}
          </ul>
          <p className="lesson-body">
            {levelChangeLabel("chord", training.levelChanges.chord)}
            {" "}{levelChangeLabel("melody", training.levelChanges.melody)}
          </p>
          <p className="muted">
            Ideal learning happens between the upgrade and downgrade accuracy rates. This score is not an evaluation of your ability.
          </p>
          <button className="primary-button" onClick={finishTraining} type="button">
            Finish
          </button>
        </article>
      </section>
    );
  }

  return (
    <section className="page-section test-page">
      <article className="test-card">
        <div className="training-progress" aria-label="Training progress">
          <div
            className="training-progress-track"
            role="progressbar"
            aria-label="Questions completed"
            aria-valuemin={0}
            aria-valuemax={TOTAL_QUESTIONS}
            aria-valuenow={completedQuestions}
          >
            <span style={{ width: `${(completedQuestions / TOTAL_QUESTIONS) * 100}%` }} />
          </div>
          <span>{completedQuestions}/{TOTAL_QUESTIONS}</span>
        </div>
        <p className="muted">
          {training.phase === "practice"
            ? `Practice section ${training.sectionIndex + 1} of ${PRACTICE_SECTIONS}`
            : "Evaluation"} | {currentSkill === "chord" ? "Chord" : "Melody"}
        </p>
        {debugEnabled && currentQuestion && (
          <p className="muted training-debug-question">
            {getDebugQuestionDetails(currentQuestion)}
          </p>
        )}
        {answerFeedback && (
          <div
            className={`training-feedback-hud ${answerFeedback.isCorrect ? "is-correct" : "is-incorrect"}`}
            role="status"
            aria-live="polite"
          >
            <span className="training-feedback-icon" aria-hidden="true">
              {answerFeedback.isCorrect ? "✓" : "✕"}
            </span>
            <span className="training-feedback-copy">
              <strong>{answerFeedback.isCorrect ? "Correct" : "Incorrect"}</strong>
            </span>
          </div>
        )}
        {currentQuestion && (
          <TestQuestion
            key={currentQuestion.id}
            question={currentQuestion}
            giveAnswerFeedback={false}
            isDebug={debugEnabled}
            recordTiming={false}
            debugSkipLabel={`Skip ahead to ${nextDebugSkipTarget}/${TOTAL_QUESTIONS}`}
            onResponse={handleResponse}
            onSkip={skipToNextFive}
          />
        )}
      </article>
    </section>
  );
}

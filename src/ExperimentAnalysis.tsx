import { useEffect, useRef, useState, type ChangeEvent } from "react";

type PauseRecord = {
    section: string;
    pausedAt: string;
    resumedAt: string | null;
};

type Participant = {
    id: string;
    name: string;
    group: string | null;
    stages: Record<string, unknown>;
    pauses: PauseRecord[];
    sectionDurations: Record<string, number>;
};

type QuestionResponse = {
    question: Record<string, unknown>;
    answer: unknown;
    startedAt?: string;
    timeElapsedMs?: number;
    replayEvents?: unknown[];
    isCorrect?: boolean;
};

type QuestionCategory = "notes" | "chords" | "melodies";
type SupportType = "audio" | "visual";

const QUESTION_CATEGORIES: { id: QuestionCategory; label: string }[] = [
    { id: "notes", label: "Notes" },
    { id: "chords", label: "Chords" },
    { id: "melodies", label: "Melodies" },
];

const STAGES = [
    ["survey", "Survey"],
    ["baseline", "Baseline test"],
    ["notes", "Notes lesson"],
    ["chords", "Chords lesson"],
    ["melodies", "Melodies lesson"],
    ["practice", "Interleaved practice"],
    ["post-test", "Post-test"],
] as const;

const TRAINING_STAGES = new Set(["notes", "chords", "melodies", "practice"]);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseParticipant(value: unknown, file: File, id: string): Participant {
    if (!isRecord(value)) throw new Error("The file must contain a JSON object.");
    const data = isRecord(value.results) ? value.results : value;
    if (!isRecord(data.stages)) throw new Error("The file does not contain experiment stages.");

    const pauses = Array.isArray(isRecord(data.timing) ? data.timing.pauses : null)
        ? (data.timing as Record<string, unknown>).pauses as unknown[]
        : [];
    const validPauses = pauses.filter((pause): pause is PauseRecord =>
        isRecord(pause)
        && typeof pause.section === "string"
        && typeof pause.pausedAt === "string"
        && (typeof pause.resumedAt === "string" || pause.resumedAt === null),
    );
    const sections = Array.isArray(isRecord(data.timing) ? data.timing.sections : null)
        ? (data.timing as Record<string, unknown>).sections as unknown[]
        : [];
    const sectionDurations: Record<string, number> = {};
    for (const section of sections) {
        if (
            isRecord(section)
            && typeof section.section === "string"
            && typeof section.activeDurationMs === "number"
            && Number.isFinite(section.activeDurationMs)
        ) {
            sectionDurations[section.section] = section.activeDurationMs;
        }
    }

    const label = file.webkitRelativePath || file.name;
    return {
        id,
        name: label.replace(/\.json$/i, ""),
        group: typeof data.group === "string" ? data.group : null,
        stages: data.stages,
        pauses: validPauses,
        sectionDurations,
    };
}

function getResponses(value: unknown): QuestionResponse[] {
    if (!Array.isArray(value)) return [];
    return value.filter((response): response is QuestionResponse =>
        isRecord(response)
        && isRecord(response.question)
        && Object.prototype.hasOwnProperty.call(response, "answer"),
    );
}

function getLessonExamples(value: unknown, stage: string): QuestionResponse[] {
    if (!isRecord(value)) return [];
    if (!Array.isArray(value.examples)) return [];
    return value.examples.flatMap((example, index) => {
        if (!isRecord(example) || !Object.prototype.hasOwnProperty.call(example, "answer")) return [];
        const question: Record<string, unknown> = {
            type: stage,
            id: typeof example.trialId === "string" ? example.trialId : `${stage}-${index + 1}`,
        };
        if (Object.prototype.hasOwnProperty.call(example, "correctAnswer")) {
            question.correctAnswer = example.correctAnswer;
        }
        return [{
            question,
            answer: example.answer,
            ...(typeof example.startedAt === "string" ? { startedAt: example.startedAt } : {}),
            ...(typeof example.timeElapsedMs === "number" ? { timeElapsedMs: example.timeElapsedMs } : {}),
            ...(Array.isArray(example.replayEvents) ? { replayEvents: example.replayEvents } : {}),
            ...(typeof example.isCorrect === "boolean" ? { isCorrect: example.isCorrect } : {}),
        }];
    });
}

function isCorrect(response: QuestionResponse) {
    if (typeof response.isCorrect === "boolean") return response.isCorrect;
    return Object.prototype.hasOwnProperty.call(response.question, "correctAnswer")
        && response.answer === response.question.correctAnswer;
}

function isScorable(response: QuestionResponse) {
    return typeof response.isCorrect === "boolean"
        || Object.prototype.hasOwnProperty.call(response.question, "correctAnswer");
}

function getStageResponses(participant: Participant, stage: string) {
    const value = participant.stages[stage];
    return stage === "notes" || stage === "chords" || stage === "melodies"
        ? getLessonExamples(value, stage)
        : getResponses(value);
}

function score(responses: QuestionResponse[]) {
    const scorableResponses = responses.filter(isScorable);
    if (scorableResponses.length === 0) return null;
    return scorableResponses.filter(isCorrect).length / scorableResponses.length;
}

function getQuestionCategory(stage: string, response: QuestionResponse): QuestionCategory | null {
    if (stage === "notes" || stage === "chords" || stage === "melodies") return stage;
    if (response.question.type === "pitch") return "notes";
    if (response.question.type === "chord") return "chords";
    if (response.question.type === "melody") return "melodies";
    return null;
}

function scoreByCategory(participant: Participant, stage: string, category: QuestionCategory) {
    return score(getStageResponses(participant, stage).filter(
        (response) => getQuestionCategory(stage, response) === category,
    ));
}

function getSupportType(participant: Participant, response: QuestionResponse): SupportType | null {
    const guidance = response.question.guidance;
    if (guidance === "visual" || guidance === "visual-enhanced") return "visual";
    if (guidance === "answer" || guidance === "none") return "audio";
    if (participant.group === "visual") return "visual";
    if (participant.group === "audio") return "audio";
    return null;
}

function formatPercentagePoints(value: number | null) {
    if (value === null) return "—";
    const points = value * 100;
    return `${points > 0 ? "+" : ""}${points.toFixed(1)} pp`;
}

function getOverallImprovement(participant: Participant) {
    const baseline = score(getStageResponses(participant, "baseline"));
    const postTest = score(getStageResponses(participant, "post-test"));
    return baseline === null || postTest === null ? null : postTest - baseline;
}

function average(values: number[]) {
    return values.length === 0
        ? null
        : values.reduce((total, value) => total + value, 0) / values.length;
}

function formatPercent(value: number | null) {
    return value === null ? "—" : `${Math.round(value * 100)}%`;
}

function formatDuration(milliseconds: number | undefined) {
    if (milliseconds === undefined || !Number.isFinite(milliseconds)) return "—";
    const seconds = Math.max(0, milliseconds) / 1000;
    return seconds >= 60
        ? `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`
        : `${seconds.toFixed(1)}s`;
}

function formatAnswer(value: unknown) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        return String(value);
    }
    return value === null || value === undefined ? "—" : JSON.stringify(value);
}

function questionLabel(response: QuestionResponse) {
    const type = response.question.type;
    const id = response.question.id;
    return [typeof type === "string" ? type[0].toUpperCase() + type.slice(1) : "Question",
        typeof id === "string" ? id : ""].filter(Boolean).join(" · ");
}

function responseWasPaused(participant: Participant, stage: string, response: QuestionResponse) {
    const matchingPauses = participant.pauses.filter((pause) => pause.section === stage);
    if (matchingPauses.length === 0) return false;
    if (typeof response.startedAt !== "string" || typeof response.timeElapsedMs !== "number") return true;

    const responseStart = Date.parse(response.startedAt);
    if (!Number.isFinite(responseStart)) return true;
    const responseEnd = responseStart + response.timeElapsedMs;
    return matchingPauses.some((pause) => {
        const pauseStart = Date.parse(pause.pausedAt);
        const pauseEnd = pause.resumedAt ? Date.parse(pause.resumedAt) : pauseStart;
        return Number.isFinite(pauseStart)
            && Number.isFinite(pauseEnd)
            && pauseStart <= responseEnd
            && pauseEnd >= responseStart;
    });
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
    return (
        <article className="analysis-metric">
            <p className="eyebrow">{label}</p>
            <strong>{value}</strong>
            <p>{detail}</p>
        </article>
    );
}

export function ExperimentAnalysis() {
    const folderInput = useRef<HTMLInputElement>(null);
    const [participants, setParticipants] = useState<Participant[]>([]);
    const [selectedId, setSelectedId] = useState("");
    const [errors, setErrors] = useState<string[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const selected = participants.find((participant) => participant.id === selectedId) ?? participants[0];
    useEffect(() => {
        folderInput.current?.setAttribute("webkitdirectory", "");
    }, []);

    const loadFolder = async (event: ChangeEvent<HTMLInputElement>) => {
        const input = event.currentTarget;
        const files = Array.from(input.files ?? [])
            .filter((file) => file.name.toLowerCase().endsWith(".json"));
        setErrors([]);
        if (files.length === 0) {
            setParticipants([]);
            setSelectedId("");
            setErrors(["No JSON files were found in the selected folder."]);
            return;
        }
        setIsLoading(true);
        const nextParticipants: Participant[] = [];
        const nextErrors: string[] = [];
        await Promise.all(files.map(async (file, index) => {
            try {
                const parsed: unknown = JSON.parse(await file.text());
                nextParticipants.push(parseParticipant(parsed, file, `${index}:${file.webkitRelativePath || file.name}`));
            } catch (error) {
                const message = error instanceof Error ? error.message : "Could not parse this file.";
                nextErrors.push(`${file.webkitRelativePath || file.name}: ${message}`);
            }
        }));
        nextParticipants.sort((first, second) => first.name.localeCompare(second.name));
        setParticipants(nextParticipants);
        setSelectedId(nextParticipants[0]?.id ?? "");
        setErrors(nextErrors);
        setIsLoading(false);
        input.value = "";
    };

    const trainingCounts = participants.map((participant) =>
        [...TRAINING_STAGES].reduce(
            (total, stage) => total + getStageResponses(participant, stage).length,
            0,
        ),
    );
    const trainingAccuracies = participants.map((participant) => {
        const responses = [...TRAINING_STAGES].flatMap((stage) => getStageResponses(participant, stage));
        return score(responses);
    }).filter((value): value is number => value !== null);
    const averageTrainingCount = average(trainingCounts);
    const categorySummaries = QUESTION_CATEGORIES.map(({ id, label }) => {
        const baseline = participants.map((participant) => scoreByCategory(participant, "baseline", id))
            .filter((value): value is number => value !== null);
        const postTest = participants.map((participant) => scoreByCategory(participant, "post-test", id))
            .filter((value): value is number => value !== null);
        return { id, label, baseline: average(baseline), postTest: average(postTest), baselineCount: baseline.length, postTestCount: postTest.length };
    });
    const improvements = participants.flatMap((participant) => {
        const baseline = score(getStageResponses(participant, "baseline"));
        const postTest = score(getStageResponses(participant, "post-test"));
        return baseline === null || postTest === null
            ? []
            : [{ group: participant.group, change: postTest - baseline }];
    });
    const audioImprovement = average(improvements.filter((item) => item.group === "audio").map((item) => item.change));
    const visualImprovement = average(improvements.filter((item) => item.group === "visual").map((item) => item.change));
    const visualImprovementGap = audioImprovement === null || visualImprovement === null
        ? null
        : visualImprovement - audioImprovement;
    const trainingChart = QUESTION_CATEGORIES.map(({ id, label }) => {
        const bySupport: Record<SupportType, QuestionResponse[]> = { audio: [], visual: [] };
        participants.forEach((participant) => {
            [...TRAINING_STAGES].forEach((stage) => {
                getStageResponses(participant, stage).forEach((response) => {
                    const support = getSupportType(participant, response);
                    if (getQuestionCategory(stage, response) === id && support) {
                        bySupport[support].push(response);
                    }
                });
            });
        });
        return {
            id,
            label,
            audio: score(bySupport.audio),
            visual: score(bySupport.visual),
            audioCount: bySupport.audio.filter(isScorable).length,
            visualCount: bySupport.visual.filter(isScorable).length,
        };
    });

    return (
        <section className="page-section experiment-analysis">
            <header className="analysis-heading">
                <p className="eyebrow">Research tools</p>
                <h1>Experiment analysis</h1>
                <p className="intro-copy">Select a folder containing the JSON results downloaded at the end of each experiment.</p>
                <label className="analysis-upload">
                    <span>{isLoading ? "Reading responses…" : "Choose response folder"}</span>
                    <input
                        ref={folderInput}
                        type="file"
                        accept=".json,application/json"
                        multiple
                        onChange={loadFolder}
                    />
                </label>
            </header>

            {errors.length > 0 && (
                <div className="analysis-errors" role="alert">
                    <p>{errors.length === 1 ? "The selected file could not be loaded:" : "Some files could not be loaded:"}</p>
                    <ul>{errors.map((error) => <li key={error}>{error}</li>)}</ul>
                </div>
            )}

            {participants.length > 0 ? (
                <>
                    <section className="analysis-summary" aria-label="Group summary">
                        <Metric
                            label="Average training responses"
                            value={averageTrainingCount === null ? "—" : averageTrainingCount.toFixed(1)}
                            detail={`Average accuracy: ${formatPercent(average(trainingAccuracies))}`}
                        />
                        <Metric
                            label="Visual-only vs audio-only improvement"
                            value={formatPercentagePoints(visualImprovementGap)}
                            detail={`Visual: ${formatPercentagePoints(visualImprovement)} · Audio: ${formatPercentagePoints(audioImprovement)}`}
                        />
                        <Metric
                            label="Participants analyzed"
                            value={String(participants.length)}
                            detail={`${improvements.length} with both baseline and post-test scores`}
                        />
                    </section>

                    <section className="analysis-summary-block">
                        <p className="eyebrow">Group test scores</p>
                        <h2>Average accuracy by question type</h2>
                        <div className="analysis-table-wrap">
                            <table className="analysis-table analysis-score-table">
                                <thead>
                                    <tr>
                                        <th>Question type</th>
                                        <th>Baseline average</th>
                                        <th>Post-test average</th>
                                        <th>Change</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {categorySummaries.map((summary) => (
                                        <tr key={summary.id}>
                                            <td>{summary.label}</td>
                                            <td>{formatPercent(summary.baseline)} <span>({summary.baselineCount} participants)</span></td>
                                            <td>{formatPercent(summary.postTest)} <span>({summary.postTestCount} participants)</span></td>
                                            <td>{summary.baseline === null || summary.postTest === null
                                                ? "—"
                                                : formatPercentagePoints(summary.postTest - summary.baseline)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>

                    <section className="analysis-summary-block">
                        <p className="eyebrow">Training responses</p>
                        <h2>Accuracy by question type and support</h2>
                        <p className="analysis-chart-description">Accuracy is shown separately for audio-only and visual-support responses.</p>
                        <div className="analysis-chart">
                            {trainingChart.map((item) => (
                                <div className="analysis-chart-category" key={item.id}>
                                    <h3>{item.label}</h3>
                                    {([
                                        ["audio", "Audio-only", item.audio, item.audioCount],
                                        ["visual", "Visual support", item.visual, item.visualCount],
                                    ] as const).map(([key, label, value, count]) => (
                                        <div className="analysis-chart-row" key={key}>
                                            <span className="analysis-chart-label">{label}</span>
                                            <div
                                                className={`analysis-chart-track analysis-chart-${key}`}
                                                role="meter"
                                                aria-label={`${item.label}, ${label}`}
                                                aria-valuemin={0}
                                                aria-valuemax={100}
                                                aria-valuenow={value === null ? 0 : Math.round(value * 100)}
                                                aria-valuetext={value === null ? "No data" : `${Math.round(value * 100)}% accuracy`}
                                            >
                                                <span style={{ width: `${value === null ? 0 : value * 100}%` }} />
                                            </div>
                                            <strong>{formatPercent(value)}</strong>
                                            <small>{count} responses</small>
                                        </div>
                                    ))}
                                </div>
                            ))}
                        </div>
                    </section>

                    <section className="analysis-summary-block">
                        <p className="eyebrow">Participant summaries</p>
                        <h2>Test accuracy by participant</h2>
                        <div className="analysis-table-wrap">
                            <table className="analysis-table analysis-participant-table">
                                <thead>
                                    <tr>
                                        <th rowSpan={2}>Participant</th>
                                        <th rowSpan={2}>Group</th>
                                        <th colSpan={3}>Baseline</th>
                                        <th colSpan={3}>Post-test</th>
                                        <th rowSpan={2}>Overall change</th>
                                    </tr>
                                    <tr>
                                        {QUESTION_CATEGORIES.map(({ id, label }) => <th key={`baseline-${id}`}>{label}</th>)}
                                        {QUESTION_CATEGORIES.map(({ id, label }) => <th key={`post-${id}`}>{label}</th>)}
                                    </tr>
                                </thead>
                                <tbody>
                                    {participants.map((participant) => (
                                        <tr key={participant.id}>
                                            <td>{participant.name}</td>
                                            <td>{participant.group ?? "—"}</td>
                                            {QUESTION_CATEGORIES.map(({ id }) => (
                                                <td key={`baseline-${id}`}>{formatPercent(scoreByCategory(participant, "baseline", id))}</td>
                                            ))}
                                            {QUESTION_CATEGORIES.map(({ id }) => (
                                                <td key={`post-${id}`}>{formatPercent(scoreByCategory(participant, "post-test", id))}</td>
                                            ))}
                                            <td>{formatPercentagePoints(getOverallImprovement(participant))}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>

                    <section className="analysis-participant">
                        <div className="analysis-participant-heading">
                            <div>
                                <p className="eyebrow">Individual participant</p>
                                <h2>Response events</h2>
                            </div>
                            <label className="analysis-select">
                                <span>Participant</span>
                                <select value={selected?.id ?? ""} onChange={(event) => setSelectedId(event.target.value)}>
                                    {participants.map((participant) => (
                                        <option key={participant.id} value={participant.id}>{participant.name}</option>
                                    ))}
                                </select>
                            </label>
                        </div>
                        {selected && (
                            <>
                                <p className="analysis-participant-meta">
                                    {selected.group ? `Group: ${selected.group}` : "Group not recorded"}
                                </p>
                                <div className="analysis-events">
                                    {STAGES.map(([stage, label]) => {
                                        const value = selected.stages[stage];
                                        if (value === undefined) return null;
                                        const responses = getStageResponses(selected, stage);
                                        const isLesson = stage === "notes" || stage === "chords" || stage === "melodies";
                                        const pausedInStage = selected.pauses.some((pause) => pause.section === stage);
                                        return (
                                            <section className="analysis-event-group" key={stage}>
                                                <header>
                                                    <h3>{label}{isLesson ? " · training segment" : ""}</h3>
                                                    {selected.sectionDurations[stage] !== undefined && (
                                                        <span>Active time: {formatDuration(selected.sectionDurations[stage])}</span>
                                                    )}
                                                </header>
                                                {responses.length > 0 ? (
                                                    <div className="analysis-table-wrap">
                                                        <table className="analysis-table">
                                                            <thead>
                                                                <tr>
                                                                    <th>Event</th>
                                                                    <th>Answer</th>
                                                                    <th>Correct answer</th>
                                                                    <th>Paused</th>
                                                                    <th>Time taken</th>
                                                                    <th>Retries</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                {responses.map((response, index) => (
                                                                    <tr key={`${stage}-${index}`}>
                                                                        <td>{questionLabel(response)}</td>
                                                                        <td>{formatAnswer(response.answer)}</td>
                                                                        <td>{formatAnswer(response.question.correctAnswer)}</td>
                                                                        <td>{responseWasPaused(selected, stage, response) ? "Yes" : "No"}</td>
                                                                        <td>{formatDuration(response.timeElapsedMs)}</td>
                                                                        <td>{Array.isArray(response.replayEvents) ? Math.max(0, response.replayEvents.length - 1) : "—"}</td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                ) : (
                                                    <p className="analysis-segment">
                                                        {stage === "survey"
                                                            ? "Survey completed."
                                                            : isLesson
                                                                ? `${isRecord(value) && Array.isArray(value.examples) ? value.examples.length : 0} example responses recorded.${pausedInStage ? " The segment was paused." : ""}`
                                                                : "No question responses were recorded."}
                                                    </p>
                                                )}
                                            </section>
                                        );
                                    })}
                                </div>
                            </>
                        )}
                    </section>
                </>
            ) : (
                <p className="analysis-empty">Upload a folder of experiment result JSON files to see the group summary and participant events.</p>
            )}
        </section>
    );
}

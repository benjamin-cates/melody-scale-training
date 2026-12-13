import { useEffect, useState, type FormEvent } from "react";
import { FirebaseError } from "firebase/app";
import {
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";
import {
  CHORD_TRAINING_LEVELS,
  InterleavedTraining,
  MELODY_TRAINING_LEVELS,
  type InterleavedTrainingResults,
} from "./InterleavedTraining";
import { LearnerChord } from "./LearnerChord";
import { LearnerMelody } from "./LearnerMelody";
import { LearnerNote } from "./LearnerNote";
import { Vocoder } from "./audio/VocoderBiquad";
import { VolumeAdjustment } from "./VolumeAdjustment";
import { getFirebaseServices, type FirebaseServices } from "./firebase";
import type { UserResponse } from "./TestQuestion";

type StudyGroupType = "regular_hearing" | "cochlear_implant";
type Page = "welcome" | "lesson" | "practice" | "complete";
type ParticipantProgress = {
  uid: string;
  type: StudyGroupType;
  currentDay: number;
  chordLevel: number;
  melodyLevel: number;
  lastFinishedAt: Timestamp | null;
};
type SessionPayload = {
  trainingDay: number;
  startedAt: string;
  elapsedMs: number;
  chordLevelBefore: number;
  chordLevelAfter: number;
  melodyLevelBefore: number;
  melodyLevelAfter: number;
  results: Record<string, unknown>;
};

const LOCKOUT_MS = 16 * 60 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseProgress(uid: string, value: unknown): ParticipantProgress {
  if (!isRecord(value)) throw new Error("The participant progress record is invalid.");
  if (value.type !== "regular_hearing" && value.type !== "cochlear_implant") {
    throw new Error("The participant hearing-group assignment is missing or invalid.");
  }
  if (
    !Number.isInteger(value.currentDay) || (value.currentDay as number) < 1 || (value.currentDay as number) > 4
    || !Number.isInteger(value.chordLevel) || (value.chordLevel as number) < 1 || (value.chordLevel as number) > 8
    || !Number.isInteger(value.melodyLevel) || (value.melodyLevel as number) < 1 || (value.melodyLevel as number) > 25
  ) {
    throw new Error("The participant progress levels are invalid.");
  }
  if (value.lastFinishedAt !== null && !(value.lastFinishedAt instanceof Timestamp)) {
    throw new Error("The last participation date is invalid.");
  }
  return {
    uid,
    type: value.type,
    currentDay: value.currentDay as number,
    chordLevel: value.chordLevel as number,
    melodyLevel: value.melodyLevel as number,
    lastFinishedAt: value.lastFinishedAt,
  };
}

function authErrorMessage(error: unknown) {
  if (error instanceof FirebaseError) {
    if (["auth/invalid-credential", "auth/user-not-found", "auth/wrong-password"].includes(error.code)) {
      return "Invalid email or password.";
    }
    if (error.code === "auth/too-many-requests") {
      return "Sign-in is temporarily unavailable. Please wait and try again.";
    }
  }
  return error instanceof Error ? error.message : "The request failed. Please try again.";
}

function serializeResponses(responses: UserResponse[]) {
  return responses.map((response) => {
    const { question } = response;
    return {
      question: {
        id: question.id,
        type: question.type,
        guidance: question.guidance ?? "none",
        ...(question.trainingPhase === undefined ? {} : { trainingPhase: question.trainingPhase }),
        correctAnswer: question.correctAnswer,
        ...(question.rootNote === undefined ? {} : { rootNote: question.rootNote }),
        ...(question.secondNote === undefined ? {} : { secondNote: question.secondNote }),
        ...(question.secondInterval === undefined ? {} : { secondInterval: question.secondInterval }),
        ...(question.chordIntervals === undefined ? {} : { chordIntervals: question.chordIntervals }),
        ...(question.melodyPair === undefined ? {} : { melodyPair: question.melodyPair }),
        ...(question.songTitle === undefined ? {} : { songTitle: question.songTitle }),
        ...(question.trainingLevel === undefined ? {} : { trainingLevel: question.trainingLevel }),
        ...(question.frequencyHz === undefined ? {} : { frequencyHz: question.frequencyHz }),
        ...(question.frequencyRovingSemitones === undefined
          ? {}
          : { frequencyRovingSemitones: question.frequencyRovingSemitones }),
        ...(question.tempoBpm === undefined ? {} : { tempoBpm: question.tempoBpm }),
        ...(question.tempoDifferenceBpm === undefined
          ? {}
          : { tempoDifferenceBpm: question.tempoDifferenceBpm }),
        ...(question.transposeSemitones === undefined
          ? {}
          : { transposeSemitones: question.transposeSemitones }),
        ...(question.sourceTonic === undefined ? {} : { sourceTonic: question.sourceTonic }),
        ...(question.sourceScale === undefined ? {} : { sourceScale: question.sourceScale }),
        ...(question.melodyMode === undefined ? {} : { melodyMode: question.melodyMode }),
      },
      answer: response.answer,
      isEvaluation: response.isEvaluation,
    };
  });
}

function typeLabel(type: StudyGroupType) {
  return type === "regular_hearing" ? "Regular hearing" : "Cochlear implant";
}

export function Training() {
  const isDebug = new URLSearchParams(window.location.search).get("debug") === "true";
  const [emailInput, setEmailInput] = useState("");
  const [password, setPassword] = useState("");
  const [services, setServices] = useState<FirebaseServices | null>(null);
  const [profile, setProfile] = useState<ParticipantProgress | null>(null);
  const [isDebugSimulation, setIsDebugSimulation] = useState(false);
  const [showDebugSetup, setShowDebugSetup] = useState(false);
  const [debugStudyType, setDebugStudyType] = useState<StudyGroupType>("cochlear_implant");
  const [debugDay, setDebugDay] = useState(4);
  const [debugChordLevel, setDebugChordLevel] = useState("1");
  const [debugMelodyLevel, setDebugMelodyLevel] = useState("1");
  const [page, setPage] = useState<Page>("welcome");
  const [sessionStartedAt, setSessionStartedAt] = useState<string | null>(null);
  const [pendingSession, setPendingSession] = useState<SessionPayload | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [resetMessage, setResetMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);

  useEffect(() => {
    if (!profile) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [profile]);

  useEffect(() => {
    if (!sessionStartedAt || (page === "complete" && !pendingSession)) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [page, pendingSession, sessionStartedAt]);

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginError("");
    setNotice("");
    const email = emailInput.trim();
    if (!email) {
      setLoginError("Enter your email address.");
      return;
    }
    setIsSigningIn(true);
    let activeServices: FirebaseServices | null = null;
    try {
      activeServices = await getFirebaseServices();
      const credential = await signInWithEmailAndPassword(activeServices.auth, email, password);
      const uid = credential.user.uid;
      const userSnapshot = await getDoc(doc(activeServices.db, "users", uid));
      if (!userSnapshot.exists()) {
        await signOut(activeServices.auth);
        throw new Error("This participant account is not configured. Please contact the researcher.");
      }
      const progress = parseProgress(uid, userSnapshot.data());
      setServices(activeServices);
      setProfile(progress);
      setPage("welcome");
      setPassword("");
    } catch (error) {
      if (activeServices?.auth.currentUser) {
        try {
          await signOut(activeServices.auth);
        } catch (signOutError) {
          setLoginError(
            `${authErrorMessage(error)} Sign-out also failed: ${authErrorMessage(signOutError)}`,
          );
          return;
        }
      }
      setLoginError(authErrorMessage(error));
    } finally {
      setIsSigningIn(false);
    }
  };

  const startDebugSimulation = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginError("");
    const chordLevel = Number(debugChordLevel);
    const melodyLevel = Number(debugMelodyLevel);
    if (
      !isDebug
      || !Number.isInteger(debugDay) || debugDay < 1 || debugDay > 4
      || debugChordLevel.trim() === "" || !Number.isInteger(chordLevel) || chordLevel < 1 || chordLevel > 36
      || debugMelodyLevel.trim() === "" || !Number.isInteger(melodyLevel) || melodyLevel < 1 || melodyLevel > 25
    ) {
      setLoginError("Enter a valid day and starting level for each skill.");
      return;
    }

    setServices(null);
    setIsDebugSimulation(true);
    setProfile({
      uid: "debug-simulation",
      type: debugStudyType,
      currentDay: debugDay,
      chordLevel,
      melodyLevel,
      lastFinishedAt: null,
    });
    setPage("welcome");
  };

  const resetPassword = async () => {
    setLoginError("");
    setResetMessage("");
    const email = emailInput.trim();
    if (!email) {
      setLoginError("Enter your email address first.");
      return;
    }

    setIsSendingReset(true);
    try {
      const activeServices = services ?? await getFirebaseServices();
      await sendPasswordResetEmail(activeServices.auth, email);
      setResetMessage("If an account exists for that address, a password reset email will be sent.");
    } catch (error) {
      if (error instanceof FirebaseError && error.code === "auth/user-not-found") {
        setResetMessage("If an account exists for that address, a password reset email will be sent.");
      } else {
        setLoginError(authErrorMessage(error));
      }
    } finally {
      setIsSendingReset(false);
    }
  };

  const logout = async () => {
    setLoginError("");
    setSaveError("");
    setNotice("");
    if (services) {
      try {
        await signOut(services.auth);
      } catch (error) {
        setNotice(`Could not sign out cleanly: ${authErrorMessage(error)}`);
        return;
      }
    }
    setProfile(null);
    setServices(null);
    setIsDebugSimulation(false);
    setPage("welcome");
    setSessionStartedAt(null);
    setPendingSession(null);
  };

  const uploadSession = async (payload: SessionPayload) => {
    if (!services || !profile) return;
    setIsSaving(true);
    setSaveError("");
    try {
      const userRef = doc(services.db, "users", profile.uid);
      const sessionRef = doc(collection(services.db, "results", profile.uid, "sessions"));
      const nextDay = Math.min(4, payload.trainingDay + 1);
      await runTransaction(services.db, async (transaction) => {
        const userSnapshot = await transaction.get(userRef);
        if (!userSnapshot.exists()) throw new Error("Participant progress could not be found.");
        const latestProgress = parseProgress(profile.uid, userSnapshot.data());
        if (
          latestProgress.currentDay !== payload.trainingDay
          || latestProgress.chordLevel !== payload.chordLevelBefore
          || latestProgress.melodyLevel !== payload.melodyLevelBefore
        ) {
          throw new Error("Progress changed in another session. Sign in again to load the latest progress.");
        }
        if (
          latestProgress.lastFinishedAt
          && Date.now() - latestProgress.lastFinishedAt.toMillis() < LOCKOUT_MS
        ) {
          throw new Error("A session was completed within the last 16 hours. Please return after the waiting period.");
        }

        transaction.update(userRef, {
          currentDay: nextDay,
          chordLevel: payload.chordLevelAfter,
          melodyLevel: payload.melodyLevelAfter,
          lastFinishedAt: serverTimestamp(),
        });
        transaction.set(sessionRef, {
          trainingDay: payload.trainingDay,
          type: profile.type,
          startedAt: Timestamp.fromDate(new Date(payload.startedAt)),
          finishedAt: serverTimestamp(),
          elapsedMs: Math.max(0, Math.round(payload.elapsedMs)),
          chordLevelBefore: payload.chordLevelBefore,
          chordLevelAfter: payload.chordLevelAfter,
          melodyLevelBefore: payload.melodyLevelBefore,
          melodyLevelAfter: payload.melodyLevelAfter,
          results: payload.results,
        });
      });

      setProfile({
        ...profile,
        currentDay: nextDay,
        chordLevel: payload.chordLevelAfter,
        melodyLevel: payload.melodyLevelAfter,
        lastFinishedAt: Timestamp.fromDate(new Date()),
      });
      setPendingSession(null);
      setPage("complete");
      try {
        await signOut(services.auth);
      } catch (error) {
        setNotice(`Your results were saved, but sign-out failed: ${authErrorMessage(error)}`);
      }
    } catch (error) {
      setSaveError(authErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  const finishSession = (
    results: Record<string, unknown>,
    startedAt = sessionStartedAt ?? new Date().toISOString(),
    elapsedMs = Math.max(0, Date.now() - Date.parse(startedAt)),
  ) => {
    if (!profile) return;
    if (isDebugSimulation) {
      setPendingSession(null);
      setPage("complete");
      return;
    }
    const payload: SessionPayload = {
      trainingDay: profile.currentDay,
      startedAt,
      elapsedMs,
      chordLevelBefore: profile.chordLevel,
      chordLevelAfter: profile.chordLevel,
      melodyLevelBefore: profile.melodyLevel,
      melodyLevelAfter: profile.melodyLevel,
      results,
    };
    if (isRecord(results) && Number.isInteger(results.chordLevel)) {
      payload.chordLevelAfter = results.chordLevel as number;
    }
    if (isRecord(results) && Number.isInteger(results.melodyLevel)) {
      payload.melodyLevelAfter = results.melodyLevel as number;
    }
    setPendingSession(payload);
    setPage("complete");
    void uploadSession(payload);
  };

  const startDay = () => {
    const startedAt = new Date().toISOString();
    setSessionStartedAt(startedAt);
    setPage(profile?.currentDay === 4 ? "practice" : "lesson");
  };

  const retryUpload = () => {
    if (pendingSession) void uploadSession(pendingSession);
  };

  if (!profile) {
    return (
      <section className="page-section experiment-login-page">
        <article className="lesson-card experiment-login-card">
          <h1>Daily study session</h1>
          <p className="lesson-body experiment-login-copy">
            Sign in with the email address and password you used to create your account.
          </p>
          <form className="experiment-login-form" onSubmit={(event) => void signIn(event)}>
            <label className="experiment-login-field">
              <span>Email</span>
              <input
                autoComplete="email"
                required
                type="email"
                value={emailInput}
                onChange={(event) => setEmailInput(event.target.value)}
              />
            </label>
            <label className="experiment-login-field">
              <span>Password</span>
              <input
                autoComplete="current-password"
                required
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            {loginError && <p className="experiment-login-error" role="alert">{loginError}</p>}
            <button className="primary-button experiment-login-submit" disabled={isSigningIn} type="submit">
              {isSigningIn ? "Signing in..." : "Sign in"}
            </button>
            <button
              className="experiment-login-reset"
              disabled={isSendingReset || isSigningIn}
              onClick={() => void resetPassword()}
              type="button"
            >
              {isSendingReset ? "Sending reset email..." : "Forgot your password?"}
            </button>
            {resetMessage && <p className="experiment-login-status" role="status">{resetMessage}</p>}
          </form>
          {isDebug && !showDebugSetup && (
            <button
              className="secondary-button experiment-login-submit"
              onClick={() => {
                setLoginError("");
                setShowDebugSetup(true);
              }}
              type="button"
            >
              Skip sign in and simulate
            </button>
          )}
          {isDebug && showDebugSetup && (
            <form className="experiment-login-form" onSubmit={(event) => startDebugSimulation(event)}>
              <label className="experiment-login-field">
                <span>Study group</span>
                <select
                  value={debugStudyType}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === "regular_hearing" || value === "cochlear_implant") {
                      setDebugStudyType(value);
                    }
                  }}
                >
                  <option value="regular_hearing">Regular hearing</option>
                  <option value="cochlear_implant">Cochlear implant</option>
                </select>
              </label>
              <label className="experiment-login-field">
                <span>Day</span>
                <select
                  value={debugDay}
                  onChange={(event) => setDebugDay(Number(event.target.value))}
                >
                  {[
                    "Note lesson",
                    "Chord lesson",
                    "Melody lesson",
                    "Interleaved training",
                  ].map((label, index) => (
                    <option key={label} value={index + 1}>{label}</option>
                  ))}
                </select>
              </label>
              <label className="experiment-login-field">
                <span>Starting chord level (1-8)</span>
                <input
                  max={8}
                  min={1}
                  required
                  type="number"
                  value={debugChordLevel}
                  onChange={(event) => setDebugChordLevel(event.target.value)}
                />
              </label>
              <label className="experiment-login-field">
                <span>Starting melody level (1-25)</span>
                <input
                  max={25}
                  min={1}
                  required
                  type="number"
                  value={debugMelodyLevel}
                  onChange={(event) => setDebugMelodyLevel(event.target.value)}
                />
              </label>
              <section className="debug-level-guide" aria-label="Training level guide">
                <h2>Level guide</h2>
                <div className="debug-level-guide-columns">
                  <div>
                    <h3>Chord</h3>
                    <ol>
                      {CHORD_TRAINING_LEVELS.map((level) => (
                        <li
                          className={Number(debugChordLevel) === level.level ? "is-selected" : ""}
                          key={level.level}
                        >
                          Lv {level.level}: {level.frequencyRovingSemitones > 0
                            ? `±${level.frequencyRovingSemitones} semitones`
                            : `(0-${level.comparisonInterval}) vs (0-4)`}
                        </li>
                      ))}
                    </ol>
                    <p>Each level uses 110, 220, and 440 Hz.</p>
                    <p>Centered on G major.</p>
                  </div>
                  <div>
                    <h3>Melody</h3>
                    <ol>
                      {MELODY_TRAINING_LEVELS.map((level) => (
                        <li
                          className={Number(debugMelodyLevel) === level.level ? "is-selected" : ""}
                          key={level.level}
                        >
                          Lv {level.level}: {level.toneShiftSemitones > 0
                            ? `±${level.toneShiftSemitones} semitones`
                            : level.tempoDifferenceBpm === 0
                              ? "100 BPM"
                              : `±${level.tempoDifferenceBpm} BPM`}
                        </li>
                      ))}
                    </ol>
                    <p>Base tempo: 100 BPM.</p>
                    <p>G major songs from Essen.</p>
                  </div>
                </div>
              </section>
              {loginError && <p className="experiment-login-error" role="alert">{loginError}</p>}
              <button className="primary-button experiment-login-submit" type="submit">
                Start simulation
              </button>
              <button
                className="experiment-login-reset"
                onClick={() => setShowDebugSetup(false)}
                type="button"
              >
                Cancel
              </button>
            </form>
          )}
        </article>
      </section>
    );
  }

  const lockoutRemaining = profile.lastFinishedAt
    ? Math.max(0, LOCKOUT_MS - (now - profile.lastFinishedAt.toMillis()))
    : 0;
  const lockoutHours = Math.floor(lockoutRemaining / 3_600_000);
  const lockoutMinutes = Math.ceil((lockoutRemaining % 3_600_000) / 60_000);
  const hiddenVocoder = <Vocoder forceEnabled={false} showControls={false} />;
  const stageName = profile.currentDay === 1
    ? "Pitch lesson"
    : profile.currentDay === 2
      ? "Chord lesson"
      : profile.currentDay === 3
        ? "Melody lesson"
        : "Interleaved training";

  if (page === "complete") {
    return (
      <>
        {hiddenVocoder}
        <section className="page-section narrow">
          <article className="lesson-card">
            <h1>{pendingSession ? "Saving your session" : "Session complete"}</h1>
            {pendingSession ? (
              <>
                <p className="lesson-body">
                  Your answers are uploaded only when the session is complete. Keep this page open until the save finishes.
                </p>
                {saveError && <p className="sequence-status is-incorrect" role="alert">{saveError}</p>}
                <button className="primary-button" disabled={isSaving} onClick={retryUpload} type="button">
                  {isSaving ? "Saving..." : "Retry save"}
                </button>
              </>
            ) : (
              <>
                <p className="lesson-body">
                  {isDebugSimulation
                    ? "This debug simulation is complete. No results were saved."
                    : "Thank you. Your results have been saved. You can sign in again after the 16-hour waiting period."}
                </p>
                {notice && <p className="sequence-status" role="status">{notice}</p>}
                <button
                  className="secondary-button"
                  onClick={() => {
                    void logout();
                    if (isDebugSimulation) setShowDebugSetup(true);
                  }}
                  type="button"
                >
                  {isDebugSimulation ? "Return to simulation setup" : "Sign out"}
                </button>
              </>
            )}
          </article>
        </section>
      </>
    );
  }

  if (lockoutRemaining > 0 && page === "welcome") {
    return (
      <>
        {hiddenVocoder}
        <section className="page-section narrow">
          <article className="lesson-card">
            <p className="eyebrow">Day {profile.currentDay} | {typeLabel(profile.type)}</p>
            <h1>Come back later</h1>
            <p className="lesson-body">
              At least 16 hours must pass between completed sessions. You can return in about {lockoutHours}h {lockoutMinutes}m.
            </p>
            {!isDebugSimulation && (
              <button className="secondary-button" onClick={() => void logout()} type="button">
                Sign out
              </button>
            )}
          </article>
        </section>
      </>
    );
  }

  if (page === "welcome") {
    return (
      <>
        {hiddenVocoder}
        <section className="page-section narrow">
          <article className="lesson-card">
            <p className="eyebrow">Day {profile.currentDay} | {typeLabel(profile.type)}</p>
            <h1>{stageName}</h1>
            {profile.currentDay === 1 ? (
              <>
                <p className="lesson-body">
                  Complete today&apos;s guided lesson. Your next lesson becomes available after this session is saved.
                </p>
                <p className="muted">
                  Incomplete sessions are not uploaded. If you leave before finishing, sign in again to restart this day from the saved levels.
                </p>
                <p className="lesson-body">
                  Your assigned study group is {typeLabel(profile.type)}. Please use the ear and listening equipment assigned by your researcher.
                </p>
              </>
            ) : profile.currentDay === 4 ? (
              <>
                <p className="lesson-body">
                  Practice chord and melody discrimination for 30 minutes.
                </p>
                <p className="lesson-body">
                  Chord level: {profile.chordLevel}/8.
                </p>
                <p className="lesson-body">
                  Melody level: {profile.melodyLevel}/25.
                </p>
              </>
            ) : null}
            <VolumeAdjustment />
            <button className="primary-button" onClick={startDay} type="button">
              {profile.currentDay === 4 ? "Start 30-minute practice" : "Begin today"}
            </button>
            {notice && <p className="sequence-status" role="status">{notice}</p>}
            {!isDebugSimulation && (
              <button className="secondary-button" onClick={() => void logout()} type="button">
                Sign out
              </button>
            )}
          </article>
        </section>
      </>
    );
  }

  if (page === "practice") {
    return (
      <>
        {hiddenVocoder}
        <InterleavedTraining
          initialLevels={{ chordLevel: profile.chordLevel, melodyLevel: profile.melodyLevel }}
          debugEnabled={isDebug}
          onComplete={(results: InterleavedTrainingResults) => {
            finishSession({
              ...results,
              responses: serializeResponses(results.responses),
            }, sessionStartedAt ?? new Date().toISOString(), 0);
          }}
        />
      </>
    );
  }

  return (
    <>
      {hiddenVocoder}
      <div className="experiment-controls">
        <button className="secondary-button" onClick={() => void logout()} type="button">
          Sign out
        </button>
      </div>
      {profile.currentDay === 1 && (
        <LearnerNote onResults={(results) => finishSession(results)} />
      )}
      {profile.currentDay === 2 && (
        <LearnerChord onResults={(results) => finishSession(results)} />
      )}
      {profile.currentDay === 3 && (
        <LearnerMelody onResults={(results) => finishSession(results)} />
      )}
    </>
  );
}

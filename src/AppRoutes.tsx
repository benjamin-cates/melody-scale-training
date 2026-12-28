import "./style/base.css";
import "./style/layout.css";
import "./style/buttons.css";
import "./style/panel.css";
import "./style/melody-analyzer.css";
import "./style/chromatone.css";
import "./style/player.css";
import "./style/lesson.css";
import "./style/experiment.css";
import "./style/survey.css";
import "./style/quiz.css";
import "./style/note-test.css";
import "./style/vocoder.css"
import "./style/vocoder-debug.css";
import "./style/essen-debug.css";
import "./style/experiment-analysis.css";
import logoUrl from "./logo.svg";
import { useEffect, useState, type ReactNode } from "react";
import { LearnerNote } from "./LearnerNote";
import { LearnerChord } from "./LearnerChord";
import { LearnerMelody } from "./LearnerMelody";
import { Test } from "./Test";
import { Explorer } from "./Explorer";
import { Experiment } from "./Experiment";
import { Training } from "./Training";
import { Survey } from "./Survey";
import { CreateAccount } from "./CreateAccount";
import { Vocoder } from "./audio/VocoderBiquad";
import { VocoderDebug } from "./VocoderDebug";
import { EssenDebug } from "./EssenDebug";
import { ExperimentAnalysis } from "./ExperimentAnalysis";

export function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

type Route = "explorer" | "survey" | "note_learner" | "chord_learner" | "melody_learner" | "test" | "note-test" | "experiment" | "experiment_analysis" | "training" | "create_account" | "vocoder_debug" | "essen_debug";

const ROUTES: { id: Exclude<Route, "experiment" | "create_account">; label: string }[] = [
  { id: "explorer", label: "Explorer" },
  { id: "survey", label: "Survey" },
  { id: "note_learner", label: "Note Learner" },
  { id: "chord_learner", label: "Chord Learner" },
  { id: "melody_learner", label: "Melody Learner" },
  { id: "test", label: "Test" },
];

function getRoute(): Route {
  const value = window.location.hash.replace(/^#\/?/, "") as Route;
  if (value === "experiment" || value === "experiment_analysis" || value === "training" || value === "create_account" || value === "vocoder_debug" || value === "essen_debug") return value;
  return ROUTES.some((route) => route.id === value) ? value : "explorer";
}

export function downloadFormJson(filename: string, form: HTMLFormElement) {
  const data = Object.fromEntries(new FormData(form).entries());
  downloadJson(filename, { exportedAt: new Date().toISOString(), ...data });
}

function Layout({ route, children }: { route: Route; children: ReactNode }) {
  const standalone = route === "experiment" || route === "training" || route === "create_account";
  return (
    <main className={`app-shell${route === "experiment" || route === "training" ? " experiment-shell" : ""}`}>
      {!standalone && (
        <header className="topbar">
          <a className="brand-link" href="#/explorer">
            <img className="brand-logo" src={logoUrl} alt="Logo" />
            <span>
              <b>Melody scale training</b>
            </span>
          </a>
          <nav className="route-nav" aria-label="Main navigation">
            {ROUTES.map((item) => (
              <a
                className={route === item.id ? "active" : ""}
                href={`#/${item.id}`}
                key={item.id}
              >
                {item.label}
              </a>
            ))}
          </nav>
        </header>
      )}
      {!standalone && route !== "survey" && <Vocoder />}
      {children}
    </main>
  );
}

export function AppRoutes() {
  const [route, setRoute] = useState<Route>(getRoute);
  useEffect(() => {
    const update = () => setRoute(getRoute());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const page =
    route === "experiment" ? (
      <Experiment />
    ) : route === "experiment_analysis" ? (
      <ExperimentAnalysis />
    ) : route === "training" ? (
      <Training />
    ) : route === "survey" ? (
      <Survey />
    ) : route === "create_account" ? (
      <CreateAccount />
    ) : route === "vocoder_debug" ? (
      <VocoderDebug />
    ) : route === "essen_debug" ? (
      <EssenDebug />
    ) : route === "note_learner" ? (
      <LearnerNote />
    ) : route === "chord_learner" ? (
      <LearnerChord />
    ) : route === "melody_learner" ? (
      <LearnerMelody />
    ) : route === "test" ? (
      <Test />
    ) : (
      <Explorer />
    );
  return <Layout route={route}>{page}</Layout>;
}

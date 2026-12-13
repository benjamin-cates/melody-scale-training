import { useState, type FormEvent } from "react";
import { FirebaseError } from "firebase/app";
import {
  createUserWithEmailAndPassword,
  deleteUser,
  signOut,
  type User,
} from "firebase/auth";
import { doc, setDoc } from "firebase/firestore";
import { getFirebaseServices } from "./firebase";

type StudyGroupType = "regular_hearing" | "cochlear_implant";

function registrationErrorMessage(error: unknown) {
  if (error instanceof FirebaseError) {
    if (error.code === "auth/email-already-in-use") {
      return "An account already exists for this email address.";
    }
    if (error.code === "auth/invalid-email") {
      return "Enter a valid email address.";
    }
    if (error.code === "auth/weak-password") {
      return "Choose a stronger password.";
    }
    if (error.code === "auth/too-many-requests") {
      return "Account creation is temporarily unavailable. Please try again later.";
    }
  }
  return error instanceof Error ? error.message : "Account creation failed. Please try again.";
}

export function CreateAccount() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [studyType, setStudyType] = useState<StudyGroupType | "">("");
  const [isCreating, setIsCreating] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [created, setCreated] = useState(false);

  const createAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage("");
    setNotice("");
    if (password !== confirmation) {
      setErrorMessage("The passwords do not match.");
      return;
    }
    if (!studyType) {
      setErrorMessage("Choose your study group.");
      return;
    }

    setIsCreating(true);
    let authUser: User | null = null;
    let services: Awaited<ReturnType<typeof getFirebaseServices>> | null = null;
    try {
      services = await getFirebaseServices();
      const credential = await createUserWithEmailAndPassword(
        services.auth,
        email.trim(),
        password,
      );
      authUser = credential.user;
      await setDoc(doc(services.db, "users", authUser.uid), {
        type: studyType,
        currentDay: 1,
        chordLevel: 1,
        melodyLevel: 1,
        lastFinishedAt: null,
      });
    } catch (error) {
      if (authUser) {
        try {
          await deleteUser(authUser);
        } catch (rollbackError) {
          setErrorMessage(
            `Profile setup failed (${registrationErrorMessage(error)}). The new sign-in could not be rolled back (${registrationErrorMessage(rollbackError)}); contact the researcher before retrying.`,
          );
          setIsCreating(false);
          return;
        }
      }
      setErrorMessage(registrationErrorMessage(error));
      setIsCreating(false);
      return;
    }

    if (services) {
      try {
        await signOut(services.auth);
      } catch (error) {
        setNotice(`Your account was created, but sign-out failed: ${registrationErrorMessage(error)}`);
      }
    }
    setCreated(true);
    setIsCreating(false);
  };

  if (created) {
    return (
      <section className="page-section experiment-login-page">
        <article className="lesson-card experiment-login-card">
          <p className="eyebrow">Participant account</p>
          <h1>Account created</h1>
          <p className="lesson-body experiment-login-copy">
            Your account is ready. Sign in with your email and password to begin Day 1.
          </p>
          {notice && <p className="experiment-login-error" role="status">{notice}</p>}
          <a className="primary-button experiment-login-submit" href="#/experiment">
            Go to sign in
          </a>
        </article>
      </section>
    );
  }

  return (
    <section className="page-section experiment-login-page">
      <article className="lesson-card experiment-login-card">
        <p className="eyebrow">Participant account</p>
        <h1>Create account</h1>
        <p className="lesson-body experiment-login-copy">
          Create an account with an email address you can access. The study type is used to configure your session.
        </p>
        <form className="experiment-login-form" onSubmit={(event) => void createAccount(event)}>
          <label className="experiment-login-field">
            <span>Email</span>
            <input
              autoComplete="email"
              required
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="experiment-login-field">
            <span>Password</span>
            <input
              autoComplete="new-password"
              minLength={8}
              required
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <label className="experiment-login-field">
            <span>Confirm password</span>
            <input
              autoComplete="new-password"
              minLength={8}
              required
              type="password"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </label>
          <label className="experiment-login-field">
            <span>Study group</span>
            <select
              required
              value={studyType}
              onChange={(event) => {
                const value = event.target.value;
                setStudyType(
                  value === "regular_hearing" || value === "cochlear_implant"
                    ? value
                    : "",
                );
              }}
            >
              <option value="">Choose your study group</option>
              <option value="regular_hearing">Regular hearing</option>
              <option value="cochlear_implant">Cochlear implant</option>
            </select>
          </label>
          {errorMessage && <p className="experiment-login-error" role="alert">{errorMessage}</p>}
          <button className="primary-button experiment-login-submit" disabled={isCreating} type="submit">
            {isCreating ? "Creating account..." : "Create account"}
          </button>
        </form>
        <p className="experiment-login-return">
          <a href="#/experiment">Return to participant sign in</a>
        </p>
      </article>
    </section>
  );
}

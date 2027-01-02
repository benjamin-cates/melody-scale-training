const PIANO_ROLL_CHANGE_EVENT = "piano-roll-change";

export function isPianoRollEnabled() {
  const search = new URLSearchParams(window.location.search);
  if (search.has("piano_roll")) return search.get("piano_roll") !== "false";
  const hashQuery = window.location.hash.split("?")[1];
  return hashQuery
    ? new URLSearchParams(hashQuery).has("piano_roll")
    : false;
}

export function setPianoRollEnabled(enabled: boolean) {
  const url = new URL(window.location.href);
  url.searchParams.set("piano_roll", enabled ? "true" : "false");
  window.history.replaceState(null, "", url);
  window.dispatchEvent(new Event(PIANO_ROLL_CHANGE_EVENT));
}

export function subscribeToPianoRollChanges(onChange: () => void) {
  window.addEventListener(PIANO_ROLL_CHANGE_EVENT, onChange);
  window.addEventListener("popstate", onChange);
  window.addEventListener("hashchange", onChange);
  return () => {
    window.removeEventListener(PIANO_ROLL_CHANGE_EVENT, onChange);
    window.removeEventListener("popstate", onChange);
    window.removeEventListener("hashchange", onChange);
  };
}

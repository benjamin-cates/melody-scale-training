import { ESSEN_CLIPS } from "./generated-essen";
import { rankKeyClassifications } from "./key-analysis";
import { decodeSongNotes } from "./song-notes";
import { SONGS, type Song, type SongNote } from "./music";

const TONIC_G = 7;
const MIN_DURATION_BEATS = 12;
const MAX_DURATION_BEATS = 16;
const MIN_NOTES_PER_BEAT = 1;
const MAX_NOTES_PER_BEAT = 2;
const MIN_CORRELATION_GAP = 0.15;
const MAX_CORRELATION_GAP = 0.5;
const TEST_SET_FRACTION = 0.2;
const ESSEN_PRACTICE_SPLIT_SEED = 0x4553534e;
const ANALYSIS_BATCH_SIZE = 32;

export type EssenPracticeSongPools = {
  trainingSongs: Song[];
  testingSongs: Song[];
};

let songPoolsPromise: Promise<EssenPracticeSongPools> | null = null;
const selectedNotesByTitle = new Map<string, SongNote[]>();

function createSeededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithSeed<T>(values: T[], seed: number) {
  const shuffled = [...values];
  const random = createSeededRandom(seed);
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function getDurationBeats(notes: SongNote[]) {
  let onset = 0;
  let durationBeats = 0;
  let noteCount = 0;
  for (let index = 0; index < notes.length; index += 1) {
    const note = notes[index];
    if (note.onset !== undefined) onset = note.onset;
    else if (index > 0) onset += notes[index - 1].duration;
    durationBeats = Math.max(durationBeats, onset + note.duration);
    noteCount += note.noteIndices.length;
  }
  return { durationBeats, noteCount };
}

async function loadEssenPracticeSongPools(): Promise<EssenPracticeSongPools> {
  const songsByTitle = new Map<string, Song>(
    SONGS.filter((song) => song.category === "Essen")
      .map((song) => [song.title, song] as const),
  );
  const matchingSongs: { song: Song; notes: SongNote[] }[] = [];

  for (let start = 0; start < ESSEN_CLIPS.length; start += ANALYSIS_BATCH_SIZE) {
    const clips = ESSEN_CLIPS.slice(start, start + ANALYSIS_BATCH_SIZE)
      .filter((clip) => !clip.title.startsWith("X-"));
    const batch = await Promise.all(clips.map(async (clip) => {
      const song = songsByTitle.get(clip.title);
      if (!song) throw new Error(`Essen song ${clip.title} is missing from the song catalog.`);

      const notes = await decodeSongNotes(clip.compressedNotes);
      const classifications = rankKeyClassifications(notes);
      const bestMatch = classifications[0];
      if (!bestMatch || bestMatch.tonic !== TONIC_G || bestMatch.scale !== "major") return null;

      const { durationBeats, noteCount } = getDurationBeats(notes);
      if (durationBeats <= 0 || noteCount === 0) return null;
      const averageNotesPerBeat = noteCount / durationBeats;
      const correlationGap = classifications.length > 1
        ? bestMatch.confidence - classifications[1].confidence
        : null;

      return durationBeats >= MIN_DURATION_BEATS
        && durationBeats <= MAX_DURATION_BEATS
        && averageNotesPerBeat >= MIN_NOTES_PER_BEAT
        && averageNotesPerBeat <= MAX_NOTES_PER_BEAT
        && correlationGap !== null
        && correlationGap >= MIN_CORRELATION_GAP
        && correlationGap <= MAX_CORRELATION_GAP
        ? { song, notes }
        : null;
    }));
    matchingSongs.push(...batch.filter(
      (entry): entry is { song: Song; notes: SongNote[] } => entry !== null,
    ));
  }

  matchingSongs.sort((left, right) =>
    left.song.title < right.song.title ? -1 : left.song.title > right.song.title ? 1 : 0,
  );
  const shuffledSongs = shuffleWithSeed(matchingSongs, ESSEN_PRACTICE_SPLIT_SEED);
  const testingSongCount = Math.floor(shuffledSongs.length * TEST_SET_FRACTION);
  const testingSongs = shuffledSongs.slice(0, testingSongCount);
  console.log("Filtered Essen practice songs:", matchingSongs.map(({ song }) => song.title));
  console.log("Essen songs reserved for testing:", testingSongs.map(({ song }) => song.title));
  selectedNotesByTitle.clear();
  for (const { song, notes } of shuffledSongs) {
    selectedNotesByTitle.set(song.title, notes);
  }
  return {
    testingSongs: testingSongs.map(({ song }) => song),
    trainingSongs: shuffledSongs.slice(testingSongCount).map(({ song }) => song),
  };
}

export function getEssenPracticeNotes(title: string) {
  const notes = selectedNotesByTitle.get(title);
  if (!notes) throw new Error(`Essen practice notes are unavailable for ${title}.`);
  return notes;
}

export function getEssenPracticeSongPools() {
  if (!songPoolsPromise) {
    songPoolsPromise = loadEssenPracticeSongPools().catch((error: unknown) => {
      songPoolsPromise = null;
      throw error;
    });
  }
  return songPoolsPromise;
}

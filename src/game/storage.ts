import { SaveData } from './types';

const STORAGE_KEY = 'earth2_gary_bat_save_v1';

const DEFAULT_SAVE: SaveData = {
  highestStage: 0,
  bestScore: 0,
  transmissionsUnlocked: [],
  completedGame: false,
};

export function loadSaveData(): SaveData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SAVE };
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return {
      highestStage: typeof parsed.highestStage === 'number' ? parsed.highestStage : 0,
      bestScore: typeof parsed.bestScore === 'number' ? parsed.bestScore : 0,
      transmissionsUnlocked: Array.isArray(parsed.transmissionsUnlocked)
        ? parsed.transmissionsUnlocked
        : [],
      completedGame: Boolean(parsed.completedGame),
    };
  } catch {
    return { ...DEFAULT_SAVE };
  }
}

export function saveProgress(next: Partial<SaveData>): SaveData {
  const current = loadSaveData();
  const merged: SaveData = {
    highestStage: Math.max(current.highestStage, next.highestStage ?? 0),
    bestScore: Math.max(current.bestScore, next.bestScore ?? 0),
    transmissionsUnlocked: Array.from(
      new Set([...current.transmissionsUnlocked, ...(next.transmissionsUnlocked ?? [])])
    ),
    completedGame: current.completedGame || Boolean(next.completedGame),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors
  }
  return merged;
}

export function resetSaveData(): SaveData {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
  return { ...DEFAULT_SAVE };
}

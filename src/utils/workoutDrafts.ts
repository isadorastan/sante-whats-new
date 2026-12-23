import { resumoKey } from './workoutResumo'

const STORAGE_KEY = 'sante-workout-drafts-v1'

export function loadWorkoutDrafts(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') result[key] = value
    }
    return result
  } catch {
    return {}
  }
}

function saveWorkoutDrafts(value: Record<string, string>) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
}

export function writeWorkoutDraft(modality: string, date: string, text: string) {
  const next = loadWorkoutDrafts()
  next[resumoKey(modality, date)] = text
  saveWorkoutDrafts(next)
}

export function clearWorkoutDraft(modality: string, date: string) {
  const next = loadWorkoutDrafts()
  delete next[resumoKey(modality, date)]
  saveWorkoutDrafts(next)
}

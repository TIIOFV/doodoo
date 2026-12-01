export interface TaskCreateDraft {
  title: string;
  description: string;
  category: string;
  priority: 'Normal' | 'Urgente';
  isRoutine: boolean;
  assignee: string;
  date: string;
  time: string;
  steps: { text: string; note: string }[];
  stepText: string;
  stepNote: string;
}

export const taskDraftKey = (userId: string, sector: string) => 'doodoo:task-create:v1:' + userId + ':' + sector;

export function loadTaskDraft(key: string): TaskCreateDraft | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (!value || !['title', 'description', 'category', 'assignee', 'date', 'time', 'stepText', 'stepNote'].every(field => typeof value[field] === 'string')) return null;
    if (!['Normal', 'Urgente'].includes(value.priority) || typeof value.isRoutine !== 'boolean' || !Array.isArray(value.steps)) return null;
    if (!value.steps.every((step: unknown) => !!step && typeof step === 'object' && 'text' in step && typeof step.text === 'string' && 'note' in step && typeof step.note === 'string')) return null;
    return value;
  } catch { return null; }
}

export function saveTaskDraft(key: string, value: TaskCreateDraft): boolean {
  try { sessionStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}

export function clearTaskDraft(key: string) {
  try { sessionStorage.removeItem(key); } catch { /* Memory draft can still be cleared. */ }
}

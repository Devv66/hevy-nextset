// Normalises Hevy API payloads into the shape the analysis engine expects.
//
// The exact live response shape is still UNKNOWN until the first call with a
// real account (see ../API-OAUTH.md). The docs group workouts into exercises
// with sets, but field naming has not been captured live yet, so this file
// accepts the plausible variants in one place. When the live shape is known,
// trim the variants here and nothing else needs to change.

function pick(obj, names) {
  for (const name of names) {
    if (obj && obj[name] !== undefined && obj[name] !== null) return obj[name];
  }
  return undefined;
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normaliseSet(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = pick(raw, ['type', 'set_type', 'setType']) || 'normal';
  // Warmup sets would drag the top-set maths around, so they are dropped.
  if (String(type).toLowerCase() === 'warmup') return null;
  const weightKg = toNumber(pick(raw, ['weight_kg', 'weightKg', 'weight']));
  const reps = toNumber(pick(raw, ['reps', 'rep_count', 'repCount']));
  if (!weightKg || !reps) return null;
  return { type: 'normal', weight_kg: weightKg, reps };
}

function normaliseExercise(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const templateId = pick(raw, [
    'exercise_template_id',
    'exerciseTemplateId',
    'template_id',
    'templateId',
    'id',
  ]);
  const title = pick(raw, ['title', 'name', 'exercise_title']) || 'Unknown exercise';
  const sets = (raw.sets || []).map(normaliseSet).filter(Boolean);
  if (!templateId || !sets.length) return null;
  return { exercise_template_id: String(templateId), title: String(title), sets };
}

function normaliseWorkout(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const start = pick(raw, ['start_time', 'startTime', 'started_at', 'created_at', 'date']);
  if (!start) return null;
  const exercises = (raw.exercises || []).map(normaliseExercise).filter(Boolean);
  return {
    id: String(pick(raw, ['id', 'workout_id', 'workoutId']) || start),
    title: String(pick(raw, ['title', 'name']) || 'Workout'),
    start_time: new Date(start).toISOString(),
    end_time: pick(raw, ['end_time', 'endTime']) || null,
    exercises,
  };
}

// Accepts a bare array or the common paged wrappers. The wrapper key is part
// of the UNKNOWN live shape, so all three are handled.
function extractList(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function normaliseWorkouts(payload) {
  return extractList(payload, ['workouts', 'data', 'items'])
    .map(normaliseWorkout)
    .filter(Boolean)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
}

function normaliseRoutine(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const exercises = (raw.exercises || []).map(normaliseExercise).filter(Boolean);
  return {
    id: String(pick(raw, ['id', 'routine_id', 'routineId']) || ''),
    title: String(pick(raw, ['title', 'name']) || 'Routine'),
    exercises,
  };
}

function normaliseRoutines(payload) {
  return extractList(payload, ['routines', 'data', 'items'])
    .map(normaliseRoutine)
    .filter(Boolean);
}

module.exports = {
  normaliseWorkouts,
  normaliseRoutines,
  normaliseWorkout,
  normaliseRoutine,
  extractList,
};

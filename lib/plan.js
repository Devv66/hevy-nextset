// Turns approved proposals into a routine payload plus a human diff.
//
// Nothing in here talks to Hevy. The server only sends the payload after the
// user has seen the diff and confirmed, which is the whole point of the
// product: the agent proposes, the user decides.

function setsOf(weightKg, setCount, reps) {
  return Array.from({ length: setCount }, () => ({
    type: 'normal',
    weight_kg: weightKg,
    reps,
  }));
}

// Each proposal carries a machine-readable prescription so the routine write
// never has to parse the human sentence.
function prescriptionFor(proposal, edit) {
  const base = proposal.prescription;
  if (!base) return null;
  const weightKg = Number(edit && edit.weightKg) || base.weightKg;
  const setCount = Number(edit && edit.setCount) || base.setCount;
  const reps = Number(edit && edit.reps) || base.reps;
  if (!(weightKg > 0) || !(setCount >= 1 && setCount <= 10) || !(reps >= 1 && reps <= 50)) {
    return null;
  }
  return { weightKg, setCount: Math.round(setCount), reps: Math.round(reps) };
}

// decisions: { [exerciseId]: { decision: 'approve'|'edit'|'reject', edit? } }
// Only approved or edited proposals land in the routine. Rejected and
// undecided ones are listed in the diff as skipped, never silently dropped.
function buildNextRoutine({ proposals, decisions, existingRoutine, title }) {
  const approved = [];
  const skipped = [];
  const exercises = [];

  for (const proposal of proposals || []) {
    const entry = (decisions || {})[proposal.exerciseId];
    const decision = entry && entry.decision;
    if (decision !== 'approve' && decision !== 'edit') {
      skipped.push({ exerciseId: proposal.exerciseId, title: proposal.title, decision: decision || 'undecided' });
      continue;
    }
    const rx = prescriptionFor(proposal, decision === 'edit' ? entry.edit : null);
    if (!rx) {
      skipped.push({ exerciseId: proposal.exerciseId, title: proposal.title, decision: 'invalid-edit' });
      continue;
    }
    approved.push({ exerciseId: proposal.exerciseId, title: proposal.title, ...rx, edited: decision === 'edit' });
    exercises.push({
      exercise_template_id: proposal.exerciseId,
      title: proposal.title,
      sets: setsOf(rx.weightKg, rx.setCount, rx.reps),
    });
  }

  const routine = {
    title: title || 'Next session (NextSet Agent)',
    exercises,
  };

  return {
    routine,
    approved,
    skipped,
    diff: diffRoutine(existingRoutine || null, routine),
    canWrite: exercises.length > 0,
  };
}

function summariseExercise(exercise) {
  const sets = exercise.sets || [];
  if (!sets.length) return 'no sets';
  const first = sets[0];
  return `${sets.length} x ${first.reps} @ ${first.weight_kg} kg`;
}

// Line-by-line diff against the routine that would be replaced. PUT on the
// Hevy API replaces the whole exercise list, so the user must see removals
// too, not just additions.
function diffRoutine(before, after) {
  const lines = [];
  const beforeById = new Map(((before && before.exercises) || []).map((e) => [e.exercise_template_id, e]));
  const afterIds = new Set();

  for (const ex of after.exercises) {
    afterIds.add(ex.exercise_template_id);
    const old = beforeById.get(ex.exercise_template_id);
    if (!old) {
      lines.push({ kind: 'added', text: `Add ${ex.title}: ${summariseExercise(ex)}` });
    } else if (summariseExercise(old) !== summariseExercise(ex)) {
      lines.push({
        kind: 'changed',
        text: `Change ${ex.title}: ${summariseExercise(old)} becomes ${summariseExercise(ex)}`,
      });
    } else {
      lines.push({ kind: 'same', text: `Keep ${ex.title}: ${summariseExercise(ex)}` });
    }
  }
  for (const ex of (before && before.exercises) || []) {
    if (!afterIds.has(ex.exercise_template_id)) {
      lines.push({ kind: 'removed', text: `Remove ${ex.title} from this routine` });
    }
  }
  if (!before) {
    lines.unshift({ kind: 'added', text: `Create a new routine: ${after.title}` });
  }
  return lines;
}

// Snapshot taken before any write, so undo is a plain PUT of the old shape.
function snapshotRoutine(routine) {
  if (!routine) return null;
  return JSON.parse(JSON.stringify(routine));
}

module.exports = { buildNextRoutine, diffRoutine, snapshotRoutine, prescriptionFor };

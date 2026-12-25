const { test } = require('node:test');
const assert = require('node:assert/strict');
const { analyze } = require('../lib/analysis');
const { mockWorkouts, mockRoutines } = require('../lib/mock-data');
const { buildNextRoutine, diffRoutine } = require('../lib/plan');
const { normaliseWorkouts, normaliseRoutines } = require('../lib/adapter');

test('adapter accepts camelCase and wrapped payloads, drops warmups', () => {
  const payload = {
    workouts: [
      {
        id: 'x1',
        title: 'Push',
        startTime: '2027-01-05T17:00:00Z',
        exercises: [
          {
            exerciseTemplateId: 'bench',
            title: 'Bench Press',
            sets: [
              { type: 'warmup', weightKg: 40, reps: 10 },
              { type: 'normal', weightKg: 80, reps: 5 },
            ],
          },
        ],
      },
    ],
  };
  const workouts = normaliseWorkouts(payload);
  assert.equal(workouts.length, 1);
  assert.equal(workouts[0].exercises[0].sets.length, 1);
  assert.equal(workouts[0].exercises[0].sets[0].weight_kg, 80);
  assert.deepEqual(normaliseRoutines({ routines: [] }), []);
  assert.deepEqual(normaliseWorkouts(null), []);
});

test('only approved or edited proposals enter the routine', () => {
  const { proposals } = analyze(mockWorkouts);
  const plan = buildNextRoutine({
    proposals,
    decisions: {
      bench: { decision: 'approve' },
      squat: { decision: 'edit', edit: { weightKg: 120, setCount: 3, reps: 5 } },
      deadlift: { decision: 'reject' },
    },
    existingRoutine: mockRoutines[0],
  });
  const ids = plan.routine.exercises.map((e) => e.exercise_template_id);
  assert.deepEqual(ids.sort(), ['bench', 'squat']);
  const squat = plan.routine.exercises.find((e) => e.exercise_template_id === 'squat');
  assert.equal(squat.sets[0].weight_kg, 120);
  assert.ok(plan.skipped.some((s) => s.exerciseId === 'deadlift' && s.decision === 'reject'));
  assert.equal(plan.canWrite, true);
});

test('nothing approved means nothing writable', () => {
  const { proposals } = analyze(mockWorkouts);
  const plan = buildNextRoutine({ proposals, decisions: {}, existingRoutine: null });
  assert.equal(plan.canWrite, false);
  assert.equal(plan.routine.exercises.length, 0);
});

test('invalid edit values are skipped, not written', () => {
  const { proposals } = analyze(mockWorkouts);
  const plan = buildNextRoutine({
    proposals,
    decisions: { bench: { decision: 'edit', edit: { weightKg: -5, setCount: 99, reps: 0 } } },
    existingRoutine: null,
  });
  // Negative weight falls back to the prescription, absurd set count fails.
  assert.equal(plan.canWrite, false);
  assert.ok(plan.skipped.some((s) => s.decision === 'invalid-edit'));
});

test('diff shows added, changed and removed lines', () => {
  const before = {
    id: 'r1',
    title: 'Push Day',
    exercises: [
      { exercise_template_id: 'bench', title: 'Bench Press', sets: [{ type: 'normal', weight_kg: 80, reps: 5 }] },
      { exercise_template_id: 'ohp', title: 'Overhead Press', sets: [{ type: 'normal', weight_kg: 45, reps: 8 }] },
    ],
  };
  const after = {
    title: 'Next session',
    exercises: [
      { exercise_template_id: 'bench', title: 'Bench Press', sets: [{ type: 'normal', weight_kg: 72.5, reps: 8 }] },
      { exercise_template_id: 'squat', title: 'Squat', sets: [{ type: 'normal', weight_kg: 117.5, reps: 5 }] },
    ],
  };
  const kinds = diffRoutine(before, after).map((l) => l.kind);
  assert.ok(kinds.includes('changed'));
  assert.ok(kinds.includes('added'));
  assert.ok(kinds.includes('removed'));
});

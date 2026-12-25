// Demo data for local development and the labelled demo mode.
// Shape is modelled on the Hevy API groups (workouts with exercises and sets).
// When a live account is available, capture one real response and align this
// file plus lib/adapter.js if field names differ. Nothing else should change.

function sets(weightKg, repsList) {
  return repsList.map((reps) => ({ type: 'normal', weight_kg: weightKg, reps }));
}

function workout(id, title, date, exercises) {
  return {
    id,
    title,
    start_time: `${date}T17:30:00Z`,
    end_time: `${date}T18:45:00Z`,
    exercises: exercises.map(([templateId, name, setList]) => ({
      exercise_template_id: templateId,
      title: name,
      sets: setList,
    })),
  };
}

// Six weeks, three sessions a week. Bench is stuck at 80 kg, squat is
// climbing, deadlift is steady, rows are neglected in the last two weeks.
const mockWorkouts = [
  workout('w01', 'Push', '2026-11-30', [
    ['bench', 'Bench Press', sets(77.5, [5, 5, 4])],
    ['ohp', 'Overhead Press', sets(40, [8, 7, 6])],
  ]),
  workout('w02', 'Pull', '2026-12-02', [
    ['deadlift', 'Deadlift', sets(140, [5, 4])],
    ['row', 'Barbell Row', sets(60, [10, 9, 8])],
  ]),
  workout('w03', 'Legs', '2026-12-04', [
    ['squat', 'Squat', sets(100, [5, 5, 5])],
    ['rdl', 'Romanian Deadlift', sets(80, [10, 9])],
  ]),
  workout('w04', 'Push', '2026-12-07', [
    ['bench', 'Bench Press', sets(80, [5, 4, 4])],
    ['ohp', 'Overhead Press', sets(42.5, [7, 6, 6])],
  ]),
  workout('w05', 'Pull', '2026-12-09', [
    ['deadlift', 'Deadlift', sets(145, [5, 4])],
    ['row', 'Barbell Row', sets(62.5, [10, 9, 8])],
  ]),
  workout('w06', 'Legs', '2026-12-11', [
    ['squat', 'Squat', sets(105, [5, 5, 4])],
    ['rdl', 'Romanian Deadlift', sets(82.5, [10, 9])],
  ]),
  workout('w07', 'Push', '2026-12-14', [
    ['bench', 'Bench Press', sets(80, [5, 5, 4])],
    ['ohp', 'Overhead Press', sets(42.5, [8, 7, 6])],
  ]),
  workout('w08', 'Pull', '2026-12-16', [
    ['deadlift', 'Deadlift', sets(147.5, [5, 4])],
  ]),
  workout('w09', 'Legs', '2026-12-18', [
    ['squat', 'Squat', sets(107.5, [5, 5, 5])],
    ['rdl', 'Romanian Deadlift', sets(85, [10, 9])],
  ]),
  workout('w10', 'Push', '2026-12-21', [
    ['bench', 'Bench Press', sets(80, [5, 4, 4])],
    ['ohp', 'Overhead Press', sets(45, [7, 6, 5])],
  ]),
  workout('w11', 'Pull', '2026-12-23', [
    ['deadlift', 'Deadlift', sets(150, [4, 4])],
  ]),
  workout('w12', 'Legs', '2026-12-25', [
    ['squat', 'Squat', sets(110, [5, 5, 4])],
    ['rdl', 'Romanian Deadlift', sets(87.5, [10, 8])],
  ]),
  workout('w13', 'Push', '2026-12-28', [
    ['bench', 'Bench Press', sets(80, [5, 5, 4])],
    ['ohp', 'Overhead Press', sets(45, [8, 7, 6])],
  ]),
  workout('w14', 'Legs', '2026-12-30', [
    ['squat', 'Squat', sets(112.5, [5, 5, 5])],
    ['rdl', 'Romanian Deadlift', sets(90, [9, 8])],
  ]),
  workout('w15', 'Push', '2027-01-04', [
    ['bench', 'Bench Press', sets(80, [5, 4, 3])],
    ['ohp', 'Overhead Press', sets(47.5, [7, 6, 5])],
  ]),
  workout('w16', 'Legs', '2027-01-06', [
    ['squat', 'Squat', sets(115, [5, 4, 4])],
    ['rdl', 'Romanian Deadlift', sets(92.5, [9, 8])],
  ]),
];

const mockRoutines = [
  {
    id: 'r-push',
    title: 'Push Day',
    exercises: [
      { exercise_template_id: 'bench', title: 'Bench Press', sets: sets(80, [5, 5, 5]) },
      { exercise_template_id: 'ohp', title: 'Overhead Press', sets: sets(45, [8, 8, 8]) },
    ],
  },
];

module.exports = { mockWorkouts, mockRoutines };

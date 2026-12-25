const { test } = require('node:test');
const assert = require('node:assert/strict');
const { analyze, epley } = require('../lib/analysis');
const { mockWorkouts } = require('../lib/mock-data');

test('epley estimate', () => {
  assert.equal(Math.round(epley(80, 5) * 10) / 10, 93.3);
  assert.equal(epley(0, 5), 0);
});

test('mock data: bench is a plateau, squat is progressing', () => {
  const result = analyze(mockWorkouts);
  const bench = result.exercises.find((e) => e.id === 'bench');
  const squat = result.exercises.find((e) => e.id === 'squat');
  assert.equal(bench.trend.label, 'plateau');
  assert.equal(squat.trend.label, 'progressing');
});

test('every proposal carries receipts, confidence and limits', () => {
  const result = analyze(mockWorkouts);
  assert.ok(result.proposals.length >= 4);
  for (const p of result.proposals) {
    assert.ok(p.receipts.length >= 1, `${p.title} has receipts`);
    assert.ok(p.confidence, `${p.title} has confidence`);
    assert.ok(p.limits, `${p.title} states limits`);
    assert.ok(p.change && p.reason, `${p.title} explains the change`);
  }
});

test('plateau proposal suggests a lighter volume day, not more weight', () => {
  const result = analyze(mockWorkouts);
  const bench = result.proposals.find((p) => p.exerciseId === 'bench');
  assert.match(bench.action, /volume/);
  assert.match(bench.change, /72\.5 kg/);
});

test('empty history does not crash', () => {
  const result = analyze([]);
  assert.equal(result.workoutCount, 0);
  assert.deepEqual(result.proposals, []);
});

test('thin history gets conservative low-confidence proposals', () => {
  const result = analyze(mockWorkouts.slice(0, 2));
  assert.equal(result.dataQuality.level, 'thin');
  for (const p of result.proposals) {
    assert.equal(p.confidence, 'low');
    assert.match(p.action, /collect data/);
  }
});

test('neglected exercise and consistency are reported', () => {
  const result = analyze(mockWorkouts);
  // Rows stop after 9 Dec while training continues into January.
  assert.ok(result.neglected.some((n) => n.id === 'row'));
  assert.ok(result.consistency.longestGapDays >= 3);
  assert.ok(result.debrief.lines.length >= 2);
});

test('every proposal carries a machine-readable prescription', () => {
  const result = analyze(mockWorkouts);
  for (const p of result.proposals) {
    assert.ok(p.prescription.weightKg > 0, `${p.title} weight`);
    assert.ok(p.prescription.setCount >= 1, `${p.title} sets`);
    assert.ok(p.prescription.reps >= 1, `${p.title} reps`);
  }
});

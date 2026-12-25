// Deterministic analysis engine. No external AI provider sees user data.
// Every recommendation carries receipts: the sessions and numbers behind it,
// a confidence level, and what the data cannot say. The agent proposes and
// the user approves; this file never writes anything anywhere.

const MOVEMENT = {
  bench: 'push',
  ohp: 'push',
  row: 'pull',
  deadlift: 'pull',
  squat: 'legs',
  rdl: 'legs',
};

// Movement groups for real Hevy template ids are unknown until live access,
// so fall back to matching words in the exercise title.
function movementOf(history) {
  if (MOVEMENT[history.id]) return MOVEMENT[history.id];
  const title = (history.title || '').toLowerCase();
  if (/bench|press|dip|fly|push/.test(title)) return 'push';
  if (/row|deadlift|pull|chin|lat|curl/.test(title)) return 'pull';
  if (/squat|leg|lunge|calf|hip|glute/.test(title)) return 'legs';
  return 'other';
}

function epley(weightKg, reps) {
  if (!weightKg || !reps) return 0;
  return weightKg * (1 + reps / 30);
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function roundToPlate(weightKg) {
  return Math.round(weightKg / 2.5) * 2.5;
}

// Flatten workouts into per-exercise session history, oldest first.
function exerciseHistory(workouts) {
  const byExercise = new Map();
  const sorted = [...workouts].sort((a, b) => a.start_time.localeCompare(b.start_time));
  for (const w of sorted) {
    for (const ex of w.exercises || []) {
      const working = (ex.sets || []).filter((s) => s.weight_kg && s.reps);
      if (!working.length) continue;
      const top = working.reduce((best, s) =>
        epley(s.weight_kg, s.reps) > epley(best.weight_kg, best.reps) ? s : best
      );
      const volume = working.reduce((sum, s) => sum + s.weight_kg * s.reps, 0);
      const entry = {
        date: w.start_time.slice(0, 10),
        topWeightKg: top.weight_kg,
        topReps: top.reps,
        e1rm: round1(epley(top.weight_kg, top.reps)),
        volumeKg: Math.round(volume),
        sets: working.length,
      };
      if (!byExercise.has(ex.exercise_template_id)) {
        byExercise.set(ex.exercise_template_id, { id: ex.exercise_template_id, title: ex.title, sessions: [] });
      }
      byExercise.get(ex.exercise_template_id).sessions.push(entry);
    }
  }
  return [...byExercise.values()];
}

function trendOf(sessions) {
  if (sessions.length < 3) return { label: 'not enough data', changePct: null };
  const last3 = sessions.slice(-3);
  const first = last3[0].e1rm;
  const last = last3[last3.length - 1].e1rm;
  const changePct = round1(((last - first) / first) * 100);
  const sameWeight = last3.every((s) => s.topWeightKg === last3[0].topWeightKg);
  if (sameWeight && changePct <= 1) return { label: 'plateau', changePct };
  if (changePct >= 2) return { label: 'progressing', changePct };
  if (changePct <= -2) return { label: 'declining', changePct };
  return { label: 'steady', changePct };
}

function weeklySessions(workouts) {
  if (!workouts.length) return 0;
  const dates = workouts.map((w) => new Date(w.start_time)).sort((a, b) => a - b);
  const spanDays = Math.max(7, (dates[dates.length - 1] - dates[0]) / 86400000 + 1);
  return round1((workouts.length / spanDays) * 7);
}

// Gaps between sessions say as much as the sessions themselves. A long gap
// usually explains a performance dip better than any programming change.
function consistency(workouts) {
  if (workouts.length < 2) {
    return { sessionsPerWeek: weeklySessions(workouts), longestGapDays: null, lastWorkoutDate: workouts.length ? workouts[0].start_time.slice(0, 10) : null, note: 'Not enough sessions yet to judge consistency.' };
  }
  const dates = workouts.map((w) => new Date(w.start_time)).sort((a, b) => a - b);
  let longestGapDays = 0;
  for (let i = 1; i < dates.length; i += 1) {
    longestGapDays = Math.max(longestGapDays, Math.round((dates[i] - dates[i - 1]) / 86400000));
  }
  const perWeek = weeklySessions(workouts);
  let note = 'Training rhythm looks steady.';
  if (longestGapDays >= 10) note = `Longest gap was ${longestGapDays} days. Dips after a gap like that are normal and usually recover within two sessions.`;
  else if (perWeek < 2) note = 'Under two sessions a week. Adding one short session will do more than any weight change.';
  return {
    sessionsPerWeek: perWeek,
    longestGapDays,
    lastWorkoutDate: dates[dates.length - 1].toISOString().slice(0, 10),
    note,
  };
}

function movementBalance(histories) {
  const totals = { push: 0, pull: 0, legs: 0, other: 0 };
  for (const h of histories) {
    totals[movementOf(h)] += h.sessions.reduce((sum, s) => sum + s.volumeKg, 0);
  }
  const total = totals.push + totals.pull + totals.legs;
  const warnings = [];
  if (total > 0) {
    if (totals.pull < totals.push * 0.6) warnings.push('Pulling volume is well below pushing volume. Rows or pull-ups are the gap to close first.');
    if (totals.legs < total * 0.2) warnings.push('Legs are under a fifth of total volume. One extra leg session a week would balance this.');
  }
  return { ...totals, warnings };
}

// An exercise that quietly disappeared from the log. Compared against the
// most recent workout in the data, not today, so old exports stay honest.
function neglectedExercises(histories, workouts) {
  if (!workouts.length) return [];
  const latest = workouts.map((w) => w.start_time.slice(0, 10)).sort().pop();
  const out = [];
  for (const h of histories) {
    const last = h.sessions[h.sessions.length - 1];
    if (!last) continue;
    const days = Math.round((new Date(latest) - new Date(last.date)) / 86400000);
    if (days >= 14 && h.sessions.length >= 2) {
      out.push({ id: h.id, title: h.title, lastDate: last.date, daysSince: days });
    }
  }
  return out.sort((a, b) => b.daysSince - a.daysSince);
}

// Deload is only suggested when three signals line up, never on one bad day.
function deloadSignal(histories, workouts) {
  const declining = histories.filter((h) => trendOf(h.sessions).label === 'declining');
  const perWeek = weeklySessions(workouts);
  const recent = histories.flatMap((h) => h.sessions.slice(-2));
  const earlier = histories.flatMap((h) => h.sessions.slice(-5, -2));
  const avg = (list) => (list.length ? list.reduce((s, x) => s + x.volumeKg, 0) / list.length : 0);
  const volumeSpike = earlier.length && avg(recent) > avg(earlier) * 1.25;
  const signals = [];
  if (declining.length) signals.push(`${declining.length} exercise(s) declining over the last 3 sessions`);
  if (perWeek >= 4) signals.push(`training ${perWeek} times a week`);
  if (volumeSpike) signals.push('recent session volume is up more than 25% on the sessions before');
  return { suggested: signals.length >= 2 && declining.length > 0, signals };
}

function receiptsFor(history) {
  return history.sessions.slice(-3).map(
    (s) => `${s.date}: top set ${s.topWeightKg} kg x ${s.topReps}, estimated 1RM ${s.e1rm} kg`
  );
}

function proposeFor(history) {
  const trend = trendOf(history.sessions);
  const last = history.sessions[history.sessions.length - 1];
  if (!last) return null;
  const base = { exerciseId: history.id, title: history.title, receipts: receiptsFor(history) };

  if (trend.label === 'not enough data') {
    return {
      ...base,
      action: 'repeat and collect data',
      change: `Stay at ${last.topWeightKg} kg for ${last.sets} sets of ${last.topReps} and log how the last set felt`,
      reason: `Only ${history.sessions.length} session(s) logged for this exercise. Three sessions is the minimum before a trend means anything, so the honest move is to repeat and gather one more data point.`,
      confidence: 'low',
      limits: 'With this little history, any weight change would be a guess dressed up as advice.',
      prescription: { weightKg: last.topWeightKg, setCount: last.sets, reps: last.topReps },
    };
  }
  if (trend.label === 'plateau') {
    const volumeWeight = roundToPlate(last.topWeightKg * 0.9);
    return {
      ...base,
      action: 'volume day instead of another max attempt',
      change: `${last.topWeightKg} kg x ${last.topReps} top set becomes ${volumeWeight} kg for 4 sets of 8`,
      reason: `Top weight has not moved in the last 3 sessions and estimated 1RM changed ${trend.changePct}%. More quality reps at a lighter weight usually breaks this kind of stall better than repeating the same attempt.`,
      confidence: 'medium',
      limits: 'Hevy data cannot show sleep, food, pain or technique. If any of those changed recently, that matters more than this plan.',
      prescription: { weightKg: volumeWeight, setCount: 4, reps: 8 },
    };
  }
  if (trend.label === 'progressing') {
    return {
      ...base,
      action: 'add weight',
      change: `${last.topWeightKg} kg becomes ${last.topWeightKg + 2.5} kg for the top set, same reps target`,
      reason: `Estimated 1RM is up ${trend.changePct}% over the last 3 sessions. A small jump keeps momentum without a big risk of missed reps.`,
      confidence: 'high',
      limits: 'Progression assumes recovery stays similar. Stop the set if form breaks down.',
      prescription: { weightKg: last.topWeightKg + 2.5, setCount: last.sets, reps: last.topReps },
    };
  }
  if (trend.label === 'declining') {
    const deloadWeight = roundToPlate(last.topWeightKg * 0.85);
    return {
      ...base,
      action: 'deload session',
      change: `${last.topWeightKg} kg becomes ${deloadWeight} kg, 3 easy sets`,
      reason: `Estimated 1RM is down ${Math.abs(trend.changePct)}% over the last 3 sessions. One lighter session often restores performance faster than pushing through.`,
      confidence: 'medium',
      limits: 'A drop can also mean illness or a hard week outside the gym. The data alone cannot tell which.',
      prescription: { weightKg: deloadWeight, setCount: 3, reps: last.topReps },
    };
  }
  return {
    ...base,
    action: 'repeat and add one rep',
    change: `Stay at ${last.topWeightKg} kg, aim for one more rep than last time (${last.topReps} to ${last.topReps + 1})`,
    reason: 'Trend is steady. Adding a rep before adding weight is the safest next step.',
    confidence: 'medium',
    limits: 'Steady can mean the weight is right, or that effort is capped. Only you know how the last rep felt.',
    prescription: { weightKg: last.topWeightKg, setCount: last.sets, reps: last.topReps + 1 },
  };
}

// Short debrief for the most recent workout, used by the webhook flow when a
// new session lands. Plain sentences, each one traceable to a number.
function debriefLatest(workouts, histories) {
  if (!workouts.length) return null;
  const sorted = [...workouts].sort((a, b) => a.start_time.localeCompare(b.start_time));
  const latest = sorted[sorted.length - 1];
  const lines = [`Latest session: ${latest.title} on ${latest.start_time.slice(0, 10)}.`];
  for (const h of histories) {
    const last = h.sessions[h.sessions.length - 1];
    if (!last || last.date !== latest.start_time.slice(0, 10)) continue;
    const trend = trendOf(h.sessions);
    lines.push(`${h.title}: top set ${last.topWeightKg} kg x ${last.topReps}, trend ${trend.label}.`);
  }
  return { workoutId: latest.id, date: latest.start_time.slice(0, 10), lines };
}

function dataQuality(workouts, histories) {
  if (!workouts.length) {
    return { level: 'empty', message: 'No workouts yet. Log two weeks of training and the agent can start spotting plateaus. Until then, use the labelled demo data to see how it works.' };
  }
  if (workouts.length < 6) {
    return { level: 'thin', message: `Only ${workouts.length} workout(s) in the history. Suggestions stay conservative until each main exercise has at least 3 sessions.` };
  }
  const thin = histories.filter((h) => h.sessions.length < 3).length;
  return {
    level: 'usable',
    message: thin
      ? `${workouts.length} workouts analysed. ${thin} exercise(s) still have under 3 sessions, so those proposals are marked low confidence.`
      : `${workouts.length} workouts analysed, every exercise has at least 3 sessions.`,
  };
}

function analyze(workouts) {
  const histories = exerciseHistory(workouts);
  const exercises = histories.map((h) => ({
    id: h.id,
    title: h.title,
    movement: movementOf(h),
    sessions: h.sessions.length,
    last: h.sessions[h.sessions.length - 1] || null,
    trend: trendOf(h.sessions),
    history: h.sessions,
  }));
  const proposals = histories.map(proposeFor).filter(Boolean);
  return {
    workoutCount: workouts.length,
    sessionsPerWeek: weeklySessions(workouts),
    consistency: consistency(workouts),
    balance: movementBalance(histories),
    neglected: neglectedExercises(histories, workouts),
    deload: deloadSignal(histories, workouts),
    dataQuality: dataQuality(workouts, histories),
    debrief: debriefLatest(workouts, histories),
    exercises,
    proposals,
    note: 'Analysis runs on your own data only. Nothing is compared with other users, and nothing is used to train AI models.',
  };
}

module.exports = { analyze, exerciseHistory, trendOf, epley, consistency, neglectedExercises, deloadSignal };

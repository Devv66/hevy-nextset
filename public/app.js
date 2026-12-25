const app = document.getElementById('app');
const decisions = new Map();
let currentData = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function barChart(history) {
  const max = Math.max(...history.map((s) => s.e1rm));
  const wrap = el('div', 'bars');
  wrap.setAttribute('aria-label', 'Estimated 1RM per session');
  for (const s of history) {
    const bar = el('div', 'bar');
    bar.style.height = `${Math.max(12, (s.e1rm / max) * 100)}%`;
    bar.title = `${s.date}: ${s.e1rm} kg`;
    wrap.appendChild(bar);
  }
  return wrap;
}

function renderInsights(data) {
  const box = document.getElementById('insights');
  const cards = [];
  if (data.debrief) {
    const card = el('article', 'card');
    card.append(el('h3', '', 'Latest session debrief'));
    for (const line of data.debrief.lines) card.append(el('p', 'fineprint', line));
    cards.push(card);
  }
  if (data.consistency) {
    const card = el('article', 'card');
    card.append(
      el('h3', '', 'Consistency'),
      el('p', 'fineprint', data.consistency.note)
    );
    cards.push(card);
  }
  if (data.balance && data.balance.warnings && data.balance.warnings.length) {
    const card = el('article', 'card');
    card.append(el('h3', '', 'Movement balance'));
    for (const warning of data.balance.warnings) card.append(el('p', 'fineprint', warning));
    cards.push(card);
  }
  if (data.neglected && data.neglected.length) {
    const card = el('article', 'card');
    card.append(el('h3', '', 'Quietly dropped'));
    for (const item of data.neglected) {
      card.append(
        el('p', 'fineprint', `${item.title}: last logged ${item.lastDate}, ${item.daysSince} days before your latest workout.`)
      );
    }
    cards.push(card);
  }
  if (data.deload && data.deload.suggested) {
    const card = el('article', 'card');
    card.append(
      el('h3', '', 'Deload signal'),
      el('p', 'fineprint', `Signals lining up: ${data.deload.signals.join('; ')}. One lighter week is worth considering.`)
    );
    cards.push(card);
  }
  box.replaceChildren(...cards);
}

function editInputs(proposal) {
  const wrap = el('div', 'actions');
  const fields = [
    ['weightKg', 'kg', proposal.prescription.weightKg],
    ['setCount', 'sets', proposal.prescription.setCount],
    ['reps', 'reps', proposal.prescription.reps],
  ];
  const inputs = {};
  for (const [name, label, value] of fields) {
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '1';
    input.value = value;
    input.setAttribute('aria-label', `${proposal.title} ${label}`);
    inputs[name] = input;
    const holder = el('label', 'fineprint', `${label} `);
    holder.appendChild(input);
    wrap.appendChild(holder);
  }
  return { wrap, inputs };
}

function render(data) {
  currentData = data;
  decisions.clear();
  app.hidden = false;
  document.getElementById('demoBanner').hidden = !data.demo;
  document.getElementById('disconnectBtn').hidden = Boolean(data.demo);
  document.getElementById('dataQuality').textContent = data.dataQuality
    ? data.dataQuality.message
    : '';
  document.getElementById('diff').replaceChildren();
  document.getElementById('writeStatus').textContent = '';

  const stats = document.getElementById('stats');
  stats.replaceChildren(
    ...[
      [`${data.workoutCount}`, 'workouts analysed'],
      [`${data.sessionsPerWeek}`, 'sessions per week'],
      [`${data.proposals.length}`, 'proposed changes'],
    ].map(([value, label]) => {
      const card = el('div', 'stat');
      card.append(el('strong', '', value), el('span', '', label));
      return card;
    })
  );

  renderInsights(data);

  const exercises = document.getElementById('exercises');
  if (!data.exercises.length) {
    exercises.replaceChildren(
      el('p', 'fineprint', 'No weighted exercises in the history yet. Log a few sessions in Hevy, then come back. The demo data shows the full flow in the meantime.')
    );
  } else {
    exercises.replaceChildren(
      ...data.exercises.map((ex) => {
        const card = el('article', 'card');
        card.append(
          el('h3', '', ex.title),
          el('p', 'trend', `Trend: ${ex.trend.label}${ex.trend.changePct === null ? '' : ` (${ex.trend.changePct}% over last 3 sessions)`}`),
          barChart(ex.history),
          el('p', 'fineprint', ex.last ? `Last: ${ex.last.date}, top set ${ex.last.topWeightKg} kg x ${ex.last.topReps}` : 'No sessions yet')
        );
        return card;
      })
    );
  }

  const proposals = document.getElementById('proposals');
  proposals.replaceChildren(
    ...data.proposals.map((p) => {
      const card = el('article', 'card proposal');
      const receipts = el('ul', 'receipts');
      receipts.append(...p.receipts.map((r) => el('li', '', r)));
      const status = el('p', 'decision', 'Waiting for your decision');
      const { wrap: editRow, inputs } = editInputs(p);
      editRow.hidden = true;
      const row = el('div', 'actions');
      for (const choice of ['Approve', 'Edit', 'Reject']) {
        const btn = el('button', 'button small', choice);
        btn.type = 'button';
        btn.addEventListener('click', () => {
          const decision = choice.toLowerCase();
          editRow.hidden = decision !== 'edit';
          decisions.set(p.exerciseId, {
            decision,
            edit: {
              weightKg: Number(inputs.weightKg.value),
              setCount: Number(inputs.setCount.value),
              reps: Number(inputs.reps.value),
            },
          });
          status.textContent = `You chose: ${choice}. Nothing has been written to Hevy yet.`;
          updateWriteStatus(data.demo);
        });
        row.appendChild(btn);
      }
      // Editing the numbers after pressing Edit keeps the decision in sync.
      for (const input of Object.values(inputs)) {
        input.addEventListener('change', () => {
          const entry = decisions.get(p.exerciseId);
          if (entry && entry.decision === 'edit') {
            entry.edit = {
              weightKg: Number(inputs.weightKg.value),
              setCount: Number(inputs.setCount.value),
              reps: Number(inputs.reps.value),
            };
          }
        });
      }
      card.append(
        el('h3', '', `${p.title}: ${p.action}`),
        el('p', '', p.change),
        el('p', '', p.reason),
        el('p', 'fineprint', `Confidence: ${p.confidence}. ${p.limits}`),
        el('p', 'fineprint', 'Receipts:'),
        receipts,
        row,
        editRow,
        status
      );
      return card;
    })
  );
}

function decisionPayload() {
  return Object.fromEntries(decisions);
}

function renderDiff(plan) {
  const box = document.getElementById('diff');
  const card = el('article', 'card');
  card.append(el('h3', '', 'Routine diff, before anything is written'));
  const list = el('ul', 'receipts');
  list.append(...plan.diff.map((line) => el('li', '', line.text)));
  card.append(list);
  if (plan.skipped && plan.skipped.length) {
    card.append(
      el('p', 'fineprint', `Skipped: ${plan.skipped.map((s) => `${s.title} (${s.decision})`).join(', ')}`)
    );
  }
  box.replaceChildren(card);
}

function updateWriteStatus(demo) {
  const approved = [...decisions.values()].filter(
    (d) => d.decision === 'approve' || d.decision === 'edit'
  ).length;
  document.getElementById('writeStatus').textContent = demo
    ? `${approved} change(s) approved in demo mode. No Hevy account is connected, so nothing was written.`
    : `${approved} change(s) approved. Preview the diff, then confirm to write the routine to Hevy.`;
}

document.getElementById('demoBtn').addEventListener('click', async () => {
  const res = await fetch('/api/demo/analysis');
  render(await res.json());
  app.scrollIntoView({ behavior: 'smooth' });
});

document.getElementById('previewBtn').addEventListener('click', async () => {
  const res = await fetch('/api/plan/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decisions: decisionPayload() }),
  });
  const plan = await res.json();
  renderDiff(plan);
  if (currentData && currentData.demo) {
    document.getElementById('writeStatus').textContent =
      'Demo preview only. Connect Hevy to write this routine to your account.';
  }
});

document.getElementById('writeBtn').addEventListener('click', async () => {
  const status = document.getElementById('writeStatus');
  const res = await fetch('/api/routines/write', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decisions: decisionPayload() }),
  });
  const body = await res.json();
  if (!res.ok) {
    status.textContent = body.error || 'Write failed.';
    return;
  }
  renderDiff({ diff: body.diff, skipped: [] });
  status.textContent = 'Routine written to Hevy. Undo is available for this session.';
});

document.getElementById('disconnectBtn').addEventListener('click', async () => {
  await fetch('/api/disconnect', { method: 'POST' });
  document.getElementById('disconnectBtn').hidden = true;
  document.getElementById('writeStatus').textContent =
    'Disconnected. Stored session and tokens deleted.';
});

// Returning from the OAuth callback: load the connected user's own analysis.
if (new URLSearchParams(location.search).get('connected')) {
  fetch('/api/me/analysis')
    .then((res) => res.json())
    .then((data) => {
      if (!data.error) render(data);
    })
    .catch(() => {});
}

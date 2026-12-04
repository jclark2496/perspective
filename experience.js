// Shared, dependency-free experience rules. Loaded by both the browser and Node.
(function (root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  else root.PerspectiveCore = core;
})(typeof window === 'undefined' ? this : window, function () {
  const CRISIS_RE = /\b(suicid\w*|kill (myself|me)|end (it all|my life)|want to die|wanna die|self[- ]?harm|hurt(ing)? myself|no reason to live|better off dead|can'?t go on)\b/i;
  const HEAVY_RE = /\b(divorc\w*|separat\w*|grie\w*|died|death|dying|passed away|funeral|lost (my|our) (mom|dad|mother|father|wife|husband|partner|child|son|daughter|baby|friend|job|home|house)|miscarr\w*|cancer|diagnos\w*|terminal|chronic|illness|sick|hospital|laid off|fired|evict\w*|homeless|bankrupt\w*|abuse\w*|assault\w*)\b/i;
  const sparse = (ack, life = 'This moment is part of a much longer life.', humanity = 'Countless lives have held moments that felt this big.') =>
    [ack, life, humanity, '', '', 'There is more beyond this moment.', '', '', ''];
  const HOME = ['This still matters.\nIt doesn’t have to become your whole world.', ''];
  const STATIC = { lines: sparse('Right now, this feels big.'), home: [...HOME] };
  const HEAVY = { lines: sparse('That’s heavy.', 'There is room to pause, even with this here.',
    'You are not alone in having something hard to carry.'), home: [...HOME] };
  const QUIET = { lines: sparse('A moment, right here.', undefined,
    'Countless lives have unfolded on this same Earth.'), home: [...HOME] };
  // Three common worries a visitor can pick instead of typing. Each has its own authored lines;
  // none of them is ever sent to an AI provider.
  const TOPICS = [
    { id: 'future', label: 'I’m nervous about the future', thing: 'The future',
      lines: sparse('The future feels unsettled right now.', 'Most of what’s ahead hasn’t happened yet.',
        'Every generation has stood here, unsure of what comes next.') },
    { id: 'exams', label: 'I’m not ready for my exams', thing: 'Exams',
      lines: sparse('An exam can fill the whole horizon.', 'This is one season in a much longer life.',
        'Countless students have sat with this exact feeling.') },
    { id: 'work', label: 'Work feels like too much right now', thing: 'Work',
      lines: sparse('Work is taking up a lot of room.', 'This stretch is part of a much longer life.',
        'Countless people have carried a week like this.') },
  ].map(t => ({ ...t, home: [...HOME] }));
  const topicFor = (problem = '') => TOPICS.find(t => t.label === String(problem).trim()) || null;
  const GENTLE = { lines: ['That sounds really heavy.', '', '', '', '', '', '', '', ''],
    home: ['Still here.', 'You don’t have to carry this alone.'] };

  function localIntake(problem = '') {
    const crisis = CRISIS_RE.test(problem);
    return { crisis, severity: crisis || HEAVY_RE.test(problem) ? 'heavy' : 'medium',
      horizon: null, needsWhen: false, thing: topicFor(problem)?.thing || 'Today', provider: 'local' };
  }

  function resolveCopy(problem = '', intake = {}, response = {}, priorCrisis = false) {
    const local = localIntake(problem);
    const crisis = !!(priorCrisis || local.crisis || intake.crisis || response.crisis);
    const severity = crisis || [local.severity, intake.severity, response.severity].includes('heavy') ? 'heavy' : intake.severity || response.severity || 'medium';
    const topic = topicFor(problem);
    const base = crisis ? GENTLE : !problem.trim() ? QUIET : topic || (severity === 'heavy' ? HEAVY : STATIC);
    const lines = [...base.lines];
    // Only a server-validated acknowledgment can personalize the authored sequence.
    // A fallback or an older cache must not weaken the heavy/crisis path.
    const ack = response.lines && response.lines[0];
    if (!crisis && !topic && problem.trim() && typeof ack === 'string' && ack.length <= 40 &&
        response.severity === severity && !/static|fallback|local/.test(response.provider || 'static')) lines[0] = ack;
    return { lines, home: [...base.home], crisis, severity, provider: topic ? 'topic' : response.provider || 'local' };
  }

  function createClock(now = () => performance.now()) {
    let started = null, pausedAt = null, excluded = 0;
    const reasons = new Set();
    return {
      start() { started = now(); pausedAt = null; excluded = 0; reasons.clear(); },
      reset() { started = null; pausedAt = null; excluded = 0; reasons.clear(); },
      elapsed() { return started == null ? 0 : Math.max(0, ((pausedAt ?? now()) - started - excluded) / 1000); },
      pause(reason) { if (started == null) return; if (!reasons.size) pausedAt = now(); reasons.add(reason); },
      resume(reason) { reasons.delete(reason); if (!reasons.size && pausedAt != null) { excluded += now() - pausedAt; pausedAt = null; } },
      get running() { return started != null; },
      get paused() { return reasons.size > 0; },
    };
  }

  function visibleFov(width, height) {
    const aspect = width / height;
    return aspect >= 1 ? 45 : Math.min(75, 2 * Math.atan(Math.tan(Math.PI / 8) * 0.8 / aspect) * 180 / Math.PI);
  }
  function earthRevealAltitude(width, height) {
    // Fit a real sphere between the caption and controls, using the visible
    // viewport (not Safari's taller bleed canvas). The location stays at center.
    const diameter = Math.min(width * 0.70, height * (height < 640 ? 0.32 : 0.40));
    const q = diameter / height * Math.tan(visibleFov(width, height) * Math.PI / 360);
    const center = Math.sqrt(1 + q * q) / q;
    const tilt = 13 * Math.PI / 180;
    const altitude = 6.371e6 * (Math.sqrt(center * center - Math.sin(tilt) ** 2) - Math.cos(tilt));
    return Math.log10(altitude);
  }
  function returnKeys(altitude, keys) {
    // Join the descent at the current scale, without waiting through unused space.
    const [end, destination] = keys[keys.length - 1];
    let offset = altitude <= destination ? end : 0;
    for (let i = 0; i < keys.length - 1; i++) {
      const [ta, a] = keys[i], [tb, b] = keys[i + 1];
      if (altitude < a && altitude >= b) offset = ta + (tb - ta) * (a - altitude) / (a - b);
    }
    const duration = Math.max(2.4, end - offset);
    const scale = duration / Math.max(0.001, end - offset);
    return [[0, altitude], ...keys.slice(0, -1).filter(k => k[1] < altitude - 0.2)
      .map(([t, a]) => [(t - offset) * scale, a]), [duration, destination]];
  }
  const smooth = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
  function landingState(time, returnAt, duration) {
    const elapsed = returnAt == null ? -Infinity : time - returnAt - duration;
    const caption = smooth((elapsed - 2) / 1.2);
    return { arrived: elapsed >= 0, caption, complete: elapsed >= 3.2 };
  }
  function ambientState(time, end, returnAt = null, duration = 13) {
    // Driven by journey time, so mute, pause and replay cannot leave stale automation.
    const outward = returnAt == null ? time : Math.min(time, returnAt);
    const p = smooth(outward / Math.max(1, end));
    const settle = returnAt == null ? 0 : smooth((time - returnAt) / Math.max(1, duration + 2));
    const frequency = 240 * Math.pow(1150 / 240, p);
    return {
      frequency: frequency * Math.pow(240 / frequency, settle),
      shimmer: 0.022 * smooth((outward / Math.max(1, end) - 0.7) / 0.18) * (1 - settle),
      gain: 0.55 - 0.31 * settle,
    };
  }
  function cosmicVisibility(altitude) {
    const fade = (a,b) => { const t = Math.min(1,Math.max(0,(altitude-a)/(b-a))); return t*t*(3-2*t); };
    return {
      galaxy: fade(18.4,20) * (1-fade(22.1,23.5)),
      neighbors: fade(21.45,22.25) * (1-fade(24.8,25.5)),
      web: fade(23.2,24.6) * (1-0.55*fade(28.2,29.2)),
    };
  }
  function cosmicTime(time, holdAt, returnAt = null) {
    // Freeze during the final hold, then continue from that exact frame on Return.
    return time - Math.max(0,Math.min(time,returnAt ?? time)-holdAt);
  }
  return { CRISIS_RE, HEAVY_RE, STATIC, HEAVY, QUIET, GENTLE, TOPICS, topicFor, localIntake, resolveCopy, createClock, returnKeys, landingState, ambientState, visibleFov, earthRevealAltitude, cosmicVisibility, cosmicTime };
});

(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const all = selector => Array.from(document.querySelectorAll(selector));
  const put = (id, value) => { document.getElementById(id).textContent = value; };
  const nav = $('.links');
  const toggle = $('.menu');
  function menu(open) {
    nav.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }
  toggle.addEventListener('click', () => menu(!nav.classList.contains('open')));
  document.addEventListener('click', event => {
    if (!toggle.contains(event.target)) menu(false);
  });
  document.addEventListener('focusin', event => {
    if (!nav.contains(event.target) && !toggle.contains(event.target)) menu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && nav.classList.contains('open')) {
      menu(false);
      toggle.focus();
    }
  });
  matchMedia('(max-width: 900px)').addEventListener('change', () => menu(false));

  const pages = all('main[data-view]');
  const initial = document.getElementById(document.body.dataset.start);
  function navigate() {
    const id = location.hash.slice(1);
    const target = document.getElementById(id);
    const page = target?.closest('main') || (id === 'main' && $('main:not([hidden])')) || initial;
    pages.forEach(item => { item.hidden = item !== page; });
    const article = page.id === 'announcement';
    document.title = article ? 'Introducing Agent Operator ID | DutyGraph' : 'Agent Operator ID | A license to operate AI agents | DutyGraph';
    const active = article ? '#announcement' : ['simulator','architecture','faq'].includes(id) ? '#' + id : '#overview';
    all('.links a').forEach(link => {
      if (link.hash === active) link.setAttribute('aria-current', active === '#' + page.id ? 'page' : 'location');
      else link.removeAttribute('aria-current');
    });
    if (!target || id === 'main') return;
    target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    if (target === page) window.scrollTo(0, 0);
    else target.scrollIntoView({block: 'start'});
  }
  window.addEventListener('hashchange', navigate);
  navigate();
  // A same-fragment link may be used after scrolling away from its target.
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]');
    if (link && link.hash === location.hash && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      if (link.hash === '#main') $('#main').focus();
      else navigate();
    }
  });
  all('.tablewrap').forEach((wrap, index) => {
    wrap.tabIndex = 0;
    wrap.setAttribute('role','region');
    wrap.setAttribute('aria-label', wrap.querySelector('caption')?.textContent || 'Comparison table ' + (index + 1));
  });
  if (!$('#overview')) return;

  function choose(selector, onChange) {
    const group = all(selector + ' button');
    group.forEach(button => button.addEventListener('click', () => {
      if (button.getAttribute('aria-pressed') === 'true') return;
      group.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      onChange(button);
    }));
  }
  choose('.format', button => {
    for (const id of ['credential-face', 'credential-json']) {
      document.getElementById(id).hidden = id !== button.getAttribute('aria-controls');
    }
  });

  const tasks = {
    match: {
      verdict: 'Allowed', tone: 'allow', policy: 'FIN-RO · Compare', event: 'MATCH_LOGGED',
      reason: 'The agent can read the invoice and compare it with the purchase order. The ledger records the match.',
      personal: 'Reconcile invoices and resolve differences.', delegated: 'Read and compare only.',
      next: 'Dana checks any exceptions.', systems: ['ERP', 'AP inbox', 'SharePoint']
    },
    draft: {
      verdict: 'Human review', tone: 'review', policy: 'AP-DRAFT · No send', event: 'REVIEW_REQUESTED',
      reason: 'Invoice Matcher can prepare a question about a missing receipt. Only Dana can send it.',
      personal: 'Contact suppliers about invoices.', delegated: 'Draft only. No external sending.',
      next: 'Dana reviews and sends the inquiry.', systems: ['AP inbox', 'SharePoint']
    },
    pay: {
      verdict: 'Human only', tone: 'human', policy: 'FIN-PAY · No delegation', event: 'HUMAN_REQUIRED',
      reason: 'Dana can approve this payment. Dana’s license does not allow an agent to approve or release it.',
      personal: 'Approve up to $50,000.', delegated: '$0 payment authority. Read-only access.',
      next: 'Dana uses the company’s payment approval process.', systems: ['ERP · Read only']
    },
    promote: {
      verdict: 'Supervisor approval required', tone: 'review', policy: 'DEPLOY · Cobalt OR4', event: 'APPROVAL_PENDING',
      reason: 'Under Cobalt’s sample policy, an OR4 Supervisor must approve this production release.',
      personal: 'Create, test and request promotion.', delegated: 'Test environment only. No self-promotion.',
      next: 'Cobalt’s OR4 Supervisor reviews Vendor Analyst.', systems: ['SharePoint · Test']
    }
  };
  const frozen = {
    verdict: 'Blocked · Operator suspended', tone: 'block', policy: 'ROLE-CHANGE · Suspend', event: 'DELEGATION_SUSPENDED · ROLE_TRANSFER',
    reason: 'A role change suspends the license and pauses its agents. Each agent is retired, or a qualified successor rebuilds it under their own ID.',
    personal: 'Former Finance authority suspended.', delegated: 'None. All requests blocked.',
    next: 'Finance reviews each agent. IAM removes the old access.', systems: ['None · Paused']
  };
  const statuses = ['Active', 'Active', 'Active · Test'];
  let task = 'pay';
  let transferred = false;
  let tick = 0;
  function inspect() {
    const current = transferred ? frozen : tasks[task];
    const analyst = task === 'promote';
    const agent = analyst ? 'AG-003' : 'AG-001';
    put('request', agent + (analyst ? ' · Vendor Analyst' : ' · Invoice Matcher'));
    $('#verdict').dataset.tone = current.tone;
    for (const label of all('#verdict span, .task-summary span')) label.textContent = current.verdict;
    $('.task-summary').dataset.tone = current.tone;
    for (const field of ['reason','personal','delegated','policy','event']) put(field, current[field]);
    put('next-step', current.next);
    put('agent-id', agent);
    put('decision', current.verdict);
    // A deterministic sample clock keeps every entry on the fictional trace.
    put('timestamp', new Date(Date.UTC(2026, 11, 28, 10, 42, ++tick)).toISOString().replace('.000', ''));
    $('#systems').replaceChildren(...current.systems.map(system => {
      const tag = document.createElement('code');
      tag.textContent = system;
      return tag;
    }));
    all('[data-operator-status]').forEach(signal => {
      signal.classList.toggle('suspended', transferred);
      signal.textContent = transferred ? 'Suspended — Role transfer' : 'Active';
    });
    for (const [field, active, suspended] of [
      ['department', 'Finance', 'Treasury'], ['creation', 'Authorized', 'Suspended'],
      ['deployment', 'Approval required', 'Suspended'], ['permitted', 'ERP, AP inbox, SharePoint', 'None'],
      ['personal', '$50,000', 'Suspended'], ['financial', '$0 · Read-only', '$0 · No access'], ['count', '4', '0']
    ]) $('[data-' + field + ']').textContent = transferred ? suspended : active;
    $('.fleet').classList.toggle('frozen', transferred);
    all('.fleet li span').forEach((label, index) => {
      label.textContent = transferred ? 'Paused · Under review' : statuses[index];
    });
    put('fleet-note', transferred ? 'All 4 agents paused. This trace shows 3 in Finance.' :
      'The sample profile has 4 active agents. This trace shows 3 in Finance.');
  }
  choose('.tasks', button => { task = button.dataset.task; inspect(); });
  choose('.roles', button => { transferred = button.dataset.role === 'treasury'; inspect(); });

  const levels = {
    1: ['User', 'Run approved agents.', 'An AP clerk runs Invoice Matcher against an assigned invoice.', 'Unavailable', 'Unavailable', 'Use only the agents assigned to your role.'],
    2: ['Builder', 'Create and test agents.', 'A builder tests Vendor Analyst with fictional supplier records.', 'Test environment only', 'Unavailable', 'Use test data only.'],
    3: ['Operator · Dana Brooks', 'Create and supervise agents. Production release needs approval.', 'Dana creates Invoice Matcher, submits it for production approval and reviews exceptions after launch.', 'Authorized within scope', 'Approval required', 'An OR4 Supervisor signs off on production release.'],
    4: ['Supervisor', 'Approve deployments and oversee operators.', 'A supervisor checks the test results and approves Vendor Analyst for production.', 'Within approved scope', 'Review another operator’s request', 'Only review releases proposed by another operator.'],
    5: ['Administrator', 'Set policy and issue credentials.', 'An administrator sets the Finance approval chain and issues Dana’s license.', 'Separate operating grant', 'Separate approval required', 'Issuing a license grants no production access.']
  };
  choose('.levels', button => {
    const level = button.dataset.level;
    const [name, ...fields] = levels[level];
    put('rating-name', 'OR' + level + ' · ' + name);
    ['privilege','example','creation','production','sample-policy'].forEach((id, i) => put(id, fields[i]));
  });
  const domains = {
    finance: ['FIN-RO', 'Read financial records. Never move funds.', 'Finance Controller', 'Monthly'],
    health: ['HC-SCHED', 'Coordinate appointments. No clinical decisions or chart edits.', 'Clinical privacy officer', 'Weekly'],
    hr: ['HR-DRAFT', 'Draft onboarding material. No hiring decisions or pay changes.', 'HR director', 'Quarterly'],
    security: ['SEC-OBS', 'Inspect alerts. A person must approve account changes.', 'Security operations lead', 'Daily']
  };
  choose('.domains', button => {
    const [code, restriction, reviewer, cadence] = domains[button.dataset.domain];
    put('endorsement', code + ' · Restriction');
    put('restriction', restriction);
    put('reviewer', reviewer);
    put('cadence', cadence);
  });
})();

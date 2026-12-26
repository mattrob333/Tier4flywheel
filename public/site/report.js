/* The form in an audit report (api/report.js). Sends to /api/lead, the contact form's endpoint,
   so a lead is saved and emailed the same way. "Thank you" appears only when the server
   confirms it. When it can't, the visitor is told, can try again, and gets the roadmap all
   the same. Like the contact form, it never sends from a Vercel preview. */
{
  const EMAIL = "info@tier4intelligence.com";
  const form = document.getElementById("report-lead");
  const button = form.querySelector("button");
  const status = document.getElementById("report-status");
  const roadmap = document.getElementById("remediation-content");
  const started = Date.now();
  const canSend = /(^|\.)tier4intelligence\.com$|^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const val = (name) => form.elements[name].value.trim();

  const link = (href, text) => Object.assign(document.createElement("a"), { href, textContent: text });
  const show = (kind, ...parts) => {
    status.className = `capture-status ${kind}`;
    status.replaceChildren(...parts);
  };
  const others = () => [link(`mailto:${EMAIL}`, EMAIL), " or call ", link("tel:+18885444500", "+1 (888) 544-4500"), "."];

  /* Where the visitor came from: what the site noted earlier in this tab (site.js), else this
     arrival. Under Global Privacy Control or Do Not Track, attribution is neither stored nor sent.
     The server checks every value again. */
  const privacySignal = () => {
    const nav = typeof navigator === "object" && navigator ? navigator : null;
    const win = typeof window === "object" && window ? window : null;
    return (
      nav?.globalPrivacyControl === true ||
      nav?.doNotTrack === "1" ||
      nav?.doNotTrack === "yes" ||
      win?.doNotTrack === "1"
    );
  };
  const attribution = () => {
    if (privacySignal()) {
      try { sessionStorage.removeItem("t4-attribution-v1"); } catch { /* storage off */ }
      return {};
    }
    let touches = null;
    try { touches = JSON.parse(sessionStorage.getItem("t4-attribution-v1")); } catch { /* storage off */ }
    if (!touches?.first) {
      const now = { landing_page: location.pathname };
      for (const [k, v] of new URLSearchParams(location.search)) if (/^(utm_(source|medium|campaign|term|content)|gclid|gbraid|wbraid|li_fat_id|fbclid|oppref)$/.test(k)) now[k] = v;
      try {
        const from = new URL(document.referrer);
        if (from.origin !== location.origin && /^https?:$/.test(from.protocol)) now.referrer_host = from.hostname;
      } catch { /* a direct visit */ }
      touches = { first: now, last: now };
    }
    return Object.fromEntries(["first", "last"].flatMap((t) => Object.entries(touches[t] || {}).map(([k, v]) => [`${t}_${k}`, v])));
  };

  button.disabled = false;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (button.disabled || !form.reportValidity()) return;
    if (!canSend) {
      roadmap.hidden = false;
      show("err", "Preview only: nothing was sent. The roadmap is below.");
      return;
    }
    const [firstName, ...rest] = val("name").split(/\s+/);
    const message = ["Asked for the roadmap in an audit report.", `Website in the report: ${form.dataset.domain}`, `Score: ${form.dataset.score}/100`];
    if (val("company")) message.push(`Company: ${val("company")}`);
    const body = {
      form: "report", firstName, lastName: rest.join(" "), email: val("email"), message: message.join("\n"),
      consent: form.elements.consent.checked, attribution: attribution(), _hp: form.elements.website.value, _t: started,
    };
    button.disabled = true;
    show("", "Sending…");
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 15000);
    let sent = false, alerted = false, reason = "";
    try {
      const res = await fetch("/api/lead", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: stop.signal });
      const raw = await res.json().catch(() => null);
      const answer = raw && typeof raw === "object" ? raw : {};
      const saved = answer.saved === true;
      alerted = answer.alerted === true;
      sent = res.ok && answer.success === true && (saved || alerted);
      if (answer.code === "invalid") reason = String(answer.error || "");
      if (answer.code === "rejected") form.elements.website.value = ""; /* some browsers fill in the hidden spam field: let the retry through */
    } catch { /* offline, blocked or timed out: not sent */ }
    clearTimeout(timer);

    if (!sent && reason) { /* something the visitor can fix */
      button.disabled = false;
      show("err", `Not sent: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}.`);
      return;
    }
    roadmap.hidden = false;
    if (sent) {
      form.hidden = true;
      if (alerted) show("ok", "Thank you. We have your details and we'll be in touch. Your roadmap is below.");
      else show("late", "Your details are saved, but the alert to our team hasn't gone out yet. We'll keep trying. Your roadmap is below. If it's urgent, email ", ...others());
      status.focus(); /* the button that had the focus is gone; this also brings the message into view */
    } else {
      button.disabled = false;
      button.textContent = "Try again";
      show("err", "We couldn't confirm that your details reached us. Your roadmap is below anyway. You can try again, email ", ...others());
    }
  });
}

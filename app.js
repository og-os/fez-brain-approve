// The approval page's script (approve-site/app.js). Loaded by index.html as a module from this site only;
// the Content-Security-Policy there allows no inline script, no eval and no other origin.
import { ANON_KEY, APPROVE_URL as APPROVE_BASE, SUPABASE_URL } from "./config.js";

const $ = (id) => document.getElementById(id);
const say = (t) => { $("status").textContent = t; };
const show = (id) => { for (const s of ["signin", "second", "review"]) $(s).hidden = s !== id; };

// Framing: GitHub Pages cannot send frame-ancestors, so a page that finds itself inside a frame shows nothing
// you could click and never creates the Supabase client.
let framed = true;
try { framed = window.top !== window.self; } catch { framed = true; }
if (framed) {
  document.querySelector("main").hidden = true;
  const note = document.createElement("p");
  note.textContent = "This page only works when opened directly, not inside another page.";
  document.body.append(note);
  throw new Error("framed");
}

const PLACEHOLDER = "REPLACE_WITH_PUBLIC_ANON_KEY";
const APPROVE_URL = String(APPROVE_BASE ?? "").replace(/\/+$/, "");
if (!SUPABASE_URL || !ANON_KEY || !APPROVE_URL || ANON_KEY === PLACEHOLDER) {
  say("This page is not configured yet (project URL, anon key, approve URL). Nothing was sent anywhere.");
  throw new Error("not configured");
}
// The library is loaded only now, after both checks, from this site's own copy (vendor/README.md).
const { createClient } = await import("./vendor/supabase-js-2.120.1.js");
// The session is kept only where supabase-js keeps it by default; this page stores nothing else.
const sb = createClient(SUPABASE_URL, ANON_KEY);

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") e.textContent = v; else if (k === "on") for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn);
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k) e.append(k);
  return e;
}

// The second step (Task 9 step 4b): an authenticator-app code (TOTP). Below aal2 the founder either types the
// code of the authenticator already set up, or sets one up once (QR code + key, then a code) on this screen.
let second = null; // { factorId, name } while the code form is waiting; name is set only while enrolling
// Single-flight: a second call while one is running gets the running one (two overlapping runs could each enrol,
// and the loser's clean-up would remove the factor whose QR code is on screen).
let stepping = null;
const step = () => (stepping ??= stepBody().finally(() => { stepping = null; }));
async function stepBody() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { show("signin"); say(""); return; }
  const { data: aal, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) { say(visible(error.message)); return; }
  if (aal.currentLevel !== "aal2") {
    const { data: f, error: fe } = await sb.auth.mfa.listFactors();
    if (fe) { say(visible(`Could not list your authenticators: ${fe.message}`)); return; }
    const factor = (f?.all ?? []).find((x) => x.factor_type === "totp" && x.status === "verified");
    show("second");
    clearSetup("totp");
    $("totp-cancel").hidden = !!factor;
    second = null;
    if (factor) {
      $("second-text").textContent = "Type the 6-digit code your authenticator app shows for Open Brain.";
      second = { factorId: factor.id, name: null };
      say("");
    } else {
      $("second-text").textContent = "Set up your authenticator once: scan the QR code with your authenticator app " +
        "(or save the key in your password manager), then type the 6-digit code it shows. After that, every visit " +
        "asks for a code.";
      const id = await enrolTotp(TOTP_NAME, "totp");
      if (id) second = { factorId: id, name: TOTP_NAME };
    }
    $("totp-code").focus();
    return;
  }
  show("review");
  await authenticators();
  await load();
  // the kept-restricted list (full text of private entries) loads only when asked for, never at sign-in
}

async function api(path, body) {
  // The email code alone never reaches the approve function: below aal2 (no authenticator code yet) nothing is sent
  // and the caller starts again from sign-in. The database checks the same thing again.
  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== "aal2") return { status: 403, json: {} };
  const { data: { session } } = await sb.auth.getSession();
  const res = await fetch(`${APPROVE_URL}${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${session?.access_token ?? ""}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

// A refused session is dropped, not retried: sign out, then start again from sign-in.
async function restart() {
  await sb.auth.signOut().catch(() => {});
  show("signin");
  $("code-form").hidden = true;
  say("Please sign in again, then confirm with your authenticator code.");
}

async function load() {
  say("Loading…");
  const r = await api("/proposals");
  if (r.status === 401 || r.status === 403) { await restart(); return; }
  if (r.status !== 200) { say(visible(r.json.error ?? `Could not load (${r.status})`)); return; }
  const list = $("list");
  list.replaceChildren();
  if (r.json.proposals.length === 0) { say("Nothing waiting for you."); return; }
  // at most 10 at a time, in priority order (Task 8b); the rest come up as earlier ones are decided
  const open = r.json.proposals[0].queue?.open ?? r.json.proposals.length;
  say(visible(open > r.json.proposals.length
    ? `${open} waiting. Showing the first ${r.json.proposals.length}; the rest come up as you decide.`
    : `${open} waiting.`));
  for (const p of r.json.proposals) list.append(item(p));
}

// Kept restricted (Task 8b fix round 1): the founder's own view, full text; opening is one founder decision.
let keptPage = 0;
async function loadKept(page = keptPage) {
  const r = await api(`/restricted?page=${page}`);
  if (r.status === 401 || r.status === 403) { await restart(); return; }
  if (r.status !== 200) { say(visible(r.json.error ?? `Could not load the kept-restricted list (${r.status})`)); return; }
  keptPage = page;
  const k = r.json;
  $("kept-counts").textContent = visible(`${k.uncertain} uncertain, ${k.sensitive} sensitive. ` +
    `The digest's numbers: ${k.keptRestricted} kept restricted pending your review; ${k.moreWaiting} more proposals waiting beyond 10.`);
  $("kept-uncertain").replaceChildren();
  $("kept-sensitive").replaceChildren();
  for (const e of k.entries) $(e.sensitivity === "uncertain" ? "kept-uncertain" : "kept-sensitive").append(keptEntry(e));
  $("kept-prev").hidden = page === 0;
  $("kept-next").hidden = k.entries.length < k.pageSize;
}
// What opening loses, said plainly: an ordinary entry is read by every key that can read its kind.
function openingLoses(e) {
  const kind = e.source_table === "decisions" ? "decisions" : "notes";
  const cats = new Set([...(e.categories ?? []), e.thought_type]);
  const what = cats.has("health") ? "a health note"
    : ["family", "relationships", "parenting", "marriage", "spiritual"].some((c) => cats.has(c)) ? "a private note"
    : e.names_people || cats.has("named_people") ? "an entry that names people"
    : cats.has("credentials") ? "an entry holding a password or key"
    : cats.has("money") ? "an entry about money"
    : ["addresses", "phone_numbers", "email_addresses"].some((c) => cats.has(c)) ? "an entry with contact details"
    : "a sensitive entry";
  return `This is ${what}: once opened, every key that can read ${kind} will read it. ` +
    "Its health, private and people protections no longer apply.";
}
function keptEntry(e) {
  const sensitive = e.sensitivity !== "uncertain";
  const btn = el("button", { type: "button", class: "approve", text: "Open to ordinary" });
  if (e.underOpenProposal) btn.disabled = true;
  const kind = e.source_table === "decisions" ? "decisions" : "notes";
  // a sensitive entry is opened only with the typed word (no browser dialogs), as for deleting history
  const cid = `open-confirm-${e.id}`;
  const confirmBox = sensitive ? el("input", { id: cid, autocomplete: "off" }) : null;
  const box = el("div", { class: "entry" },
    el("p", { class: "meta", text: visible(`${e.id} · ${e.source_table} · ${e.layer} · ${e.state} · ${e.claim ?? "no claim"} · ${e.thought_type ?? "no type"} · written by ${e.written_by ?? "unknown"} · ${new Date(e.created_at).toLocaleString()}`) }),
    el("pre", { text: visible(e.text) }),
    e.underOpenProposal ? el("p", { class: "notice", text: "Under an open proposal: answer that one first." }) : null,
    el("p", { class: "notice", text: sensitive ? openingLoses(e)
      : `Once opened, every key that can read ${kind} will read it.` }),
    sensitive ? el("label", { for: cid, text: "Type open to confirm" }) : null,
    confirmBox,
    btn);
  btn.addEventListener("click", async () => {
    if (sensitive && confirmBox.value.trim() !== "open") { say("Type open to confirm."); confirmBox.focus(); return; }
    btn.disabled = true;
    say("Opening…");
    const r = await api("/open", sensitive ? { entryId: e.id, contentHash: e.hash, confirm: "open" }
      : { entryId: e.id, contentHash: e.hash });
    if (r.status === 200) { box.remove(); say("Opened to ordinary and recorded as your decision."); return; }
    if (r.status === 401 || r.status === 403) { await restart(); return; }
    say(visible(`${r.json.message ?? r.json.error ?? `Could not open it (${r.status}).`} Nothing was changed.`));
    await loadKept();
  });
  return box;
}
$("kept-show").addEventListener("click", () => loadKept(0));
$("kept-prev").addEventListener("click", () => loadKept(Math.max(0, keptPage - 1)));
$("kept-next").addEventListener("click", () => loadKept(keptPage + 1));

// Control and bidirectional-override characters are shown, never obeyed: what you read is what you approve.
// Same rule as _shared/hidden.ts. U+200D (zero-width joiner) is left alone only inside an emoji
// sequence (after an emoji, optionally with a skin tone or U+FE0F, and before an emoji); any other
// joiner is marked, including one the database accepted from a writer other than propose. Tag characters are
// marked too, except inside the England, Scotland and Wales flags (the expression's first group).
const HIDDEN = /(\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F})|(?!(?<=\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F]?)\u200D(?=\p{Extended_Pictographic}))[\p{Cc}\p{Cf}\p{Co}\p{Cn}\u2028\u2029\u034F\u115F\u1160\u3164\uFFF9-\uFFFB]/gu;
// Every such character is marked visibly; tab, newline and carriage return keep their layout.
const visible = (s) => String(s ?? "").replace(HIDDEN, (c, flag) =>
  flag !== undefined || c === "\n" || c === "\r" || c === "\t" ? c : `⟦U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}⟧`);

function item(p, notice, approvable = true) {
  const id = `p-${p.id}`;
  const note = el("textarea", { id: `${id}-note`, rows: "2", maxlength: "2000" });
  const art = el("article", { id, "aria-labelledby": `${id}-h` },
    notice ? el("p", { class: "notice", role: "alert", tabindex: "-1", text: notice }) : null,
    el("h3", { id: `${id}-h`, text: visible(`${p.kind} — proposed by ${p.proposed_by}`) }),
    el("p", { class: "meta", text: visible(`${new Date(p.created_at).toLocaleString()} · version ${p.version_hash} · entries ${p.content_hash}`) }),
    typeof p.payload?.mergedText === "string" ? el("p", { text: "The merged text you are approving, word for word:" }) : null,
    typeof p.payload?.mergedText === "string" ? el("pre", { text: visible(p.payload.mergedText) }) : null,
    el("p", { text: "The proposal, exactly as stored:" }),
    el("pre", { text: visible(JSON.stringify(p.payload, null, 2)) }),
    el("p", { text: "The entries it touches, as they are now:" }),
    ...p.entries.map((e) => el("div", { class: "entry" },
      el("p", { class: "meta", text: visible(`${e.id} · ${e.source_table} · ${e.layer} · ${e.state} · ${e.claim ?? "no claim"} · ${e.sensitivity}`) }),
      el("pre", { text: visible(e.text) }))),
    // What approving does beyond the payload (bound by the entries hash above): shown before you answer.
    ...(p.outcome?.notes ?? []).map((n) => el("p", { class: "notice", text: visible(n) })),
    p.outcome?.droppedTopics?.length ? el("p", { text: "Topics left off the merged entry:" }) : null,
    p.outcome?.droppedTopics?.length ? el("pre", { text: visible(JSON.stringify(p.outcome.droppedTopics)) }) : null,
    p.outcome?.droppedPeople?.length ? el("p", { text: "People left off the merged entry:" }) : null,
    p.outcome?.droppedPeople?.length ? el("pre", { text: visible(JSON.stringify(p.outcome.droppedPeople)) }) : null,
    el("label", { for: `${id}-note`, text: "Your note (optional)" }), note);
  const answer = async (a) => {
    for (const b of art.querySelectorAll("button")) b.disabled = true;
    say(a === "approve" ? "Approving…" : "Declining…");
    const r = await api("/decide", {
      proposalId: p.id, versionHash: p.version_hash, contentHash: p.content_hash, answer: a, note: note.value || undefined,
    });
    if (r.status === 200) { art.remove(); say(a === "approve" ? "Approved and applied." : "Declined."); return; }
    if (r.status === 409 && r.json.proposal) {
      const fresh = r.json.proposal;
      const msg = visible(`${r.json.message ?? "This item changed since you opened it."} Nothing was applied.`);
      const canApprove = fresh.status === "open" && !["changed", "entry"].includes(r.json.reason);
      const replacement = item(fresh, msg, canApprove);
      if (fresh.status !== "open") for (const b of replacement.querySelectorAll("button")) b.disabled = true;
      art.replaceWith(replacement);
      replacement.querySelector("[role=alert]")?.focus?.();
      say(msg);
      return;
    }
    if (r.status === 401 || r.status === 403) { await restart(); return; }
    say(visible(r.json.error ?? `Something went wrong (${r.status}).`));
    for (const b of art.querySelectorAll("button")) b.disabled = false;
  };
  const approveBtn = el("button", { type: "button", class: "approve", on: { click: () => answer("approve") }, text: "Approve" });
  if (!approvable) approveBtn.disabled = true;
  // Replacing confirmed wording (Task 8b): the statement and the replacement's full text, word for word, right
  // before the Approve button. Both are bound into the content hash this answer carries.
  const statement = p.outcome?.statement
    ? [el("p", { class: "notice statement", text: visible(p.outcome.statement) }),
       el("pre", { class: "replacement", text: visible(p.outcome.replacementText ?? "") })]
    : [];
  art.append(
    ...statement,
    approveBtn,
    el("button", { type: "button", class: "decline", on: { click: () => answer("decline") }, text: "Decline" }),
  );
  return art;
}

// Authenticators (TOTP factors). Friendly names are unique per user: "Open Brain approval", then "… 2", "… 3".
const TOTP_NAME = "Open Brain approval";
// The QR code supabase-js returns is an SVG data: URI. It is shown only as an <img> source (the CSP allows
// img-src data:), never parsed or inserted as markup; the SVG text is percent-encoded so that it survives as a URI.
function qrSource(uri) {
  const s = String(uri ?? ""), comma = s.indexOf(",");
  if (!s.startsWith("data:image/svg+xml") || comma < 0) return null;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s.slice(comma + 1))}`;
}
// Enrols one TOTP factor named `name` and shows its QR code and key in the `${prefix}-…` elements. Returns the
// factor id, or null after saying why (and removing the half-made factor).
async function enrolTotp(name, prefix) {
  await dropUnverified(name); // a set-up left half-way by an earlier visit
  const { data, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: name });
  const src = qrSource(data?.totp?.qr_code);
  if (error || !data?.id || !src || !data.totp.secret) {
    await dropUnverified(name);
    say(visible(`Setting up the authenticator failed: ${error?.message ?? "no QR code came back"}`));
    return null;
  }
  $(`${prefix}-qr`).src = src;
  $(`${prefix}-secret`).textContent = visible(data.totp.secret);
  $(`${prefix}-setup`).hidden = false;
  return data.id;
}
function clearSetup(prefix) {
  $(`${prefix}-setup`).hidden = true;
  $(`${prefix}-qr`).removeAttribute("src");
  $(`${prefix}-secret`).textContent = "";
  $(`${prefix}-code`).value = "";
}
const sixDigits = (v) => /^[0-9]{6}$/.test(v);
// A wrong code can be typed again (the QR code already scanned stays valid); any other failure removes the
// factor this page was setting up, so nothing half-made is left.
const wrongCode = (e) => e?.code === "mfa_verification_failed" || /invalid totp code/i.test(e?.message ?? "");
async function authenticators() {
  const { data: f, error } = await sb.auth.mfa.listFactors();
  if (error) { $("auth-count").textContent = visible(`Could not list your authenticators: ${error.message}`); return; }
  const n = (f?.all ?? []).filter((x) => x.factor_type === "totp" && x.status === "verified").length;
  $("auth-count").textContent = n === 1 ? "1 authenticator is set up." : `${n} authenticators are set up.`;
}
// A name no other factor of yours has (friendly names are unique per user). An unverified TOTP factor left by
// an unfinished set-up does not count: enrolTotp removes it (exact name) before enrolling under that name.
function nextAuthenticatorName(factors) {
  const used = new Set(factors.filter((x) => x.factor_type !== "totp" || x.status !== "unverified").map((x) => x.friendly_name));
  let i = 2;
  while (used.has(`${TOTP_NAME} ${i}`)) i++;
  return `${TOTP_NAME} ${i}`;
}
// Removes an unverified TOTP factor with exactly this name (one this page started and did not finish), nothing else.
async function dropUnverified(name) {
  const { data: f } = await sb.auth.mfa.listFactors();
  for (const x of f?.all ?? []) {
    if (x.factor_type === "totp" && x.status === "unverified" && x.friendly_name === name) {
      await sb.auth.mfa.unenroll({ factorId: x.id }).catch(() => {});
    }
  }
}
// The second step: the typed code raises this session to aal2 (or finishes the first set-up and does so).
$("totp-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const code = $("totp-code").value.trim();
  if (!second) { await step(); return; }
  if (!sixDigits(code)) { say("Type the 6 digits your authenticator app shows."); $("totp-code").focus(); return; }
  const { factorId, name } = second;
  $("totp-btn").disabled = true;
  try {
    say("Checking the code…");
    const r = await sb.auth.mfa.challengeAndVerify({ factorId, code });
    if (r.error) {
      $("totp-code").value = "";
      if (wrongCode(r.error)) { say(visible(`That code did not work: ${r.error.message}. Try the code shown now.`)); return; }
      if (name) { await dropUnverified(name); clearSetup("totp"); second = null; }
      say(visible(`The authenticator step failed: ${r.error.message}`));
      return;
    }
    second = null;
    clearSetup("totp");
    await step();
  } catch (e) {
    if (name) { await dropUnverified(name); clearSetup("totp"); second = null; }
    say(visible(`The authenticator step failed: ${e?.message ?? e}`));
  } finally {
    $("totp-btn").disabled = false;
  }
});
// Cancelling the first set-up removes the factor it started and signs out (the email code alone does nothing).
$("totp-cancel").addEventListener("click", async () => {
  if (second?.name) await dropUnverified(second.name);
  second = null;
  clearSetup("totp");
  await sb.auth.signOut().catch(() => {});
  show("signin");
  $("code-form").hidden = true;
  say("Set-up cancelled. Nothing was saved.");
});
// A backup authenticator: offered, and added, only once this session is at aal2 (authenticator code confirmed).
let backup = null; // { factorId, name } while its code form is waiting
$("auth-add").addEventListener("click", async () => {
  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== "aal2") { await restart(); return; }
  const { data: f, error } = await sb.auth.mfa.listFactors();
  if (error) { say(visible(`Could not add a backup authenticator: ${error.message}`)); return; }
  $("auth-add").disabled = true;
  const name = nextAuthenticatorName(f?.all ?? []);
  try {
    say("Setting up a backup authenticator…");
    const id = await enrolTotp(name, "backup");
    if (!id) { $("auth-add").disabled = false; return; }
    backup = { factorId: id, name };
    say(`Scan the QR code (or save the key) for "${name}", then type its code.`);
    $("backup-code").focus();
  } catch (e) {
    await dropUnverified(name);
    clearSetup("backup");
    $("auth-add").disabled = false;
    say(visible(`Adding a backup authenticator failed: ${e?.message ?? e}`));
  }
});
$("backup-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!backup) return;
  const code = $("backup-code").value.trim();
  if (!sixDigits(code)) { say("Type the 6 digits the backup authenticator shows."); $("backup-code").focus(); return; }
  const { factorId, name } = backup;
  $("backup-btn").disabled = true;
  try {
    const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== "aal2") { await dropUnverified(name); backup = null; await restart(); return; }
    const r = await sb.auth.mfa.challengeAndVerify({ factorId, code });
    if (r.error) {
      $("backup-code").value = "";
      if (wrongCode(r.error)) { say(visible(`That code did not work: ${r.error.message}. Try the code shown now.`)); return; }
      await dropUnverified(name);
      backup = null;
      clearSetup("backup");
      $("auth-add").disabled = false;
      say(visible(`Adding a backup authenticator failed: ${r.error.message}`));
      await authenticators();
      return;
    }
    backup = null;
    clearSetup("backup");
    $("auth-add").disabled = false;
    await authenticators();
    say(`Added "${name}".`);
  } catch (e) {
    await dropUnverified(name);
    backup = null;
    clearSetup("backup");
    $("auth-add").disabled = false;
    say(visible(`Adding a backup authenticator failed: ${e?.message ?? e}`));
  } finally {
    $("backup-btn").disabled = false;
  }
});
$("backup-cancel").addEventListener("click", async () => {
  if (backup) await dropUnverified(backup.name);
  backup = null;
  clearSetup("backup");
  $("auth-add").disabled = false;
  say("Backup authenticator not added. Nothing was saved.");
});
$("email-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const { error } = await sb.auth.signInWithOtp({ email: $("email").value, options: { shouldCreateUser: false } });
  if (error) { say(visible(error.message)); return; }
  $("code-form").hidden = false;
  $("code").focus();
  say("Check your email for the code.");
});
$("code-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const btn = $("code-form").querySelector("button[type=submit]");
  if (btn.disabled) return; // a submit is already running
  btn.disabled = true;
  try {
    const { error } = await sb.auth.verifyOtp({ email: $("email").value, token: $("code").value.trim(), type: "email" });
    if (error) { say(visible(error.message)); return; }
    await step();
  } finally {
    btn.disabled = false;
  }
});
// The start of a calendar day in the founder's own time zone, as an ISO timestamp with its offset.
function localMidnight(day) {
  const [y, m, d] = day.split("-").map(Number);
  const off = -new Date(y, m - 1, d).getTimezoneOffset();
  const a = Math.abs(off), two = (n) => String(n).padStart(2, "0");
  return `${day}T00:00:00${off < 0 ? "-" : "+"}${two(Math.floor(a / 60))}:${two(a % 60)}`;
}
// Delete history: the typed word is the confirmation (no browser dialogs); the database checks it again.
$("purge-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if ($("purge-confirm").value.trim() !== "delete") { say("Type delete to confirm."); $("purge-confirm").focus(); return; }
  $("purge-btn").disabled = true;
  say("Deleting…");
  const r = await api("/purge", { table: $("purge-table").value, before: localMidnight($("purge-before").value), confirm: "delete" });
  $("purge-btn").disabled = false;
  $("purge-confirm").value = "";
  if (r.status === 200) { say(visible(`Deleted ${r.json.rows} records. A receipt was kept.`)); return; }
  if (r.status === 401 || r.status === 403) { await restart(); return; }
  say(visible(r.json.detail ?? r.json.error ?? `Could not delete (${r.status}).`));
});
$("signout").addEventListener("click", async () => {
  if (backup) { await dropUnverified(backup.name); backup = null; clearSetup("backup"); $("auth-add").disabled = false; }
  await sb.auth.signOut();
  show("signin");
  say("Signed out.");
});

await step();

// Sharing by link: anything one person can hand to another. Knows nothing
// about training plans themselves; plan-share.js adds those to SHARE_KINDS.
// Loads before it. Functions prefixed `share`.
//
// The link is /?share=<id of a shared_items row> (plans sent before Dec 2026
// say ?plan=, which still works). The row holds a copy, so later changes only
// show once it's updated, and what isn't put in the copy can't be read.
//
// Opening the installed app from a link is up to the phone. Android can do it
// (a setting on the phone). iPhones never do, and keep the app's sign-in apart
// from Safari's, so a link there opens signed out in a tab. Hence "Open a
// shared link": paste it into the app, where you're already signed in.

// What can be shared. To add one: an entry here, a rule in the shared_items
// policy, and a screen that calls shareLoad / shareSave. Each has:
//   noun         "training plan"
//   title        the screen's title, "Shared plan"
//   read(raw)    the content rebuilt field by field, or null if it isn't one.
//                Someone else wrote it, so nothing is drawn or saved without this.
//   sub(content), bodyHtml(content)   to look through it, signed in or not
//   useLabel     "Use this plan"
//   copyNote     what using it gives you
//   prepare()    optional: loads what `blocked` and `use` need; false if it couldn't
//   blocked()    optional: html saying why it can't be used now, or ""
//   use(opened)  the screen that makes it yours
const SHARE_KINDS = {};

const SHARE_KEY = "sharedPlanWaiting"; // { id, name, at }: one to come back to after signing up
const SHARE_WAIT = 7 * 86400000;
const SHARE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const shareText = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const shareUrl = (id) => `${location.origin}${location.pathname.replace(/index\.html$/, "")}?share=${id}`;
const shareLinkId = () => { const q = new URLSearchParams(location.search); return q.get("share") || q.get("plan"); };
// The id in whatever was pasted: a link, the whole message it came in, or "".
function shareIdIn(text) {
  const t = String(text || "").trim();
  const id = t.match(/[?&](?:share|plan)=([0-9a-f-]{36})/i)?.[1] || t;
  return SHARE_ID.test(id) ? id : "";
}

// { status: "ok", id, kind, name, by, mine, content }, or { status: "gone" | "failed" }.
async function shareFetch(id) {
  if (!SHARE_ID.test(id)) return { status: "gone" };
  try {
    const { data, error } = await supabaseClient.rpc("shared_item", { p_id: id });
    if (error) { console.error("Failed to load a shared link:", error); return { status: "failed" }; }
    const kind = data && Object.hasOwn(SHARE_KINDS, data.kind) ? SHARE_KINDS[data.kind] : null;
    const content = kind && kind.read(data.content);
    return content ? { status: "ok", id, kind, name: shareText(data.name, 60) || kind.title, by: shareText(data.by, 40), mine: data.mine === true, content } : { status: "gone" };
  } catch (err) { console.error("Loading a shared link threw:", err); return { status: "failed" }; }
}

const shareBy = (s) => (s.by ? `Shared by ${escapeHtml(s.by)}. ` : "");
const shareProblemHtml = (s) => (s.status === "gone" ? planHead("This link doesn't work any more", "Ask whoever sent it for a new one.")
  : `${planHead("It didn't load", "Check your signal and try again.")}<button type="button" class="btn" data-retry>Try again</button>`);

async function shareCopy(id, say) {
  try { await navigator.clipboard.writeText(shareUrl(id)); say("Copied."); return true; }
  catch (_) { say("Couldn't copy from here. Copy the address at the top of the browser instead."); return false; }
}

// --- In a browser, with the app on the phone -----------------------------------------------

// Only on phones, and not in the app itself. A page can't tell whether the
// app is installed, so it asks.
function shareAppHintHtml() {
  const phone = installPlatform();
  if (isInstalledApp() || phone === "desktop") return "";
  return `
    <section class="card share-app">
      <h2 class="card-title">Got the app on this phone?</h2>
      <p class="insight-note">You're in the browser. Copy the link, open The Clubhouse and tap <b>Open a shared link</b> on Goals or Me.</p>
      <button type="button" class="btn btn--ghost" data-app-copy>Copy link for the app</button>
      <p class="insight-note" role="status" data-app-note></p>
      ${phone === "android" ? `<details class="install-more"><summary class="team-link team-link--small">Open links in the app every time</summary><p class="insight-note">Hold down The Clubhouse's icon, tap App info, then Open by default, and turn on Open supported links. The wording varies between phones.</p></details>` : ""}
    </section>`;
}
function shareWireAppHint(root, id) {
  root.querySelector("[data-app-copy]")?.addEventListener("click", () =>
    shareCopy(id, (text) => { root.querySelector("[data-app-note]").textContent = text === "Copied." ? "Copied. Now open The Clubhouse and paste it there." : text; }));
}

// --- Pasting a link into the app -------------------------------------------------------------

const sharePasteHtml = () => `
  ${planHead("Open a shared link", "Paste a link someone sent you to open it here.")}
  ${navigator.clipboard?.readText ? `<button type="button" class="btn" data-paste>Paste and open</button>` : ""}
  <div class="field"><label class="label" for="share-link">Link</label><input type="text" id="share-link" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="myclubhouse.org/?share=…"></div>
  <button type="button" class="btn${navigator.clipboard?.readText ? " btn--ghost" : ""}" data-open>Open</button>
  <p class="gym-sub" role="status" data-note></p>`;
function shareWirePaste(root, open) {
  const input = root.querySelector("#share-link"), say = (text) => { root.querySelector("[data-note]").textContent = text; };
  const go = (text, missing) => { const id = shareIdIn(text); if (id) open(id); else say(missing); };
  root.querySelector("[data-open]").addEventListener("click", () => go(input.value, "That isn't a link from The Clubhouse. Copy the whole link and try again."));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); root.querySelector("[data-open]").click(); } });
  root.querySelector("[data-paste]")?.addEventListener("click", async () => {
    let text;
    try { text = await navigator.clipboard.readText(); }
    catch (_) { say("Couldn't paste from here. Hold down in the box and choose Paste."); input.focus(); return; }
    go(text, "There's no Clubhouse link copied. Copy the link from the message, then come back.");
  });
}
// The button that leads here, on Goals and Me.
const sharePasteButtonHtml = () => `<button type="button" class="team-link share-paste" data-share-paste>Open a shared link</button>`;
function sharePasteScreen() {
  openScreen("Shared link");
  planDraw(sharePasteHtml());
  shareWirePaste(form, (id) => shareOpen(id));
}

// --- Arriving by link, signed out ----------------------------------------------------------------

function shareWaiting() {
  try {
    const w = JSON.parse(localStorage.getItem(SHARE_KEY) || "null");
    if (w && SHARE_ID.test(w.id) && Date.now() - w.at < SHARE_WAIT) return w;
  } catch (_) { /* unreadable: nothing waiting */ }
  return null;
}
function shareWait(w) {
  try { if (w) localStorage.setItem(SHARE_KEY, JSON.stringify({ ...w, at: Date.now() })); else localStorage.removeItem(SHARE_KEY); } catch (_) { /* the link still works */ }
}
function shareAuthNote(name) {
  const el = document.getElementById("auth-share");
  el.hidden = !name;
  el.textContent = name ? `Sign up or sign in with your email to use “${name}”. It opens once you're in.` : "";
}
const shareHide = () => { document.getElementById("shared-screen").style.display = "none"; };
function shareDrawSignedOut(html) {
  const el = document.getElementById("shared-screen");
  el.innerHTML = `<main class="plan-screen plan-s">${html}</main>`;
  el.style.display = "block";
  document.querySelector(".app").style.display = "none"; // or its tab bar shows underneath
  window.scrollTo(0, 0);
  return el;
}

// The shared thing to look through instead of the sign-in screen. False if
// there's no link to show. The address keeps the link, so reloading works.
async function shareSignedOut(id = shareLinkId()) {
  shareAuthNote(shareWaiting()?.name);
  if (!id) return false;
  const wire = (el, s) => {
    el.querySelectorAll("[data-in]").forEach(b => b.addEventListener("click", () => {
      // Kept on this device: the email's link opens the site without it.
      if (s) shareWait({ id, name: s.name });
      shareAuthNote(s?.name);
      showAuthScreen();
      window.scrollTo(0, 0);
      document.getElementById("auth-email").focus();
    }));
    el.querySelector("[data-retry]")?.addEventListener("click", () => shareSignedOut(id));
    shareWireAppHint(el, id);
  };
  shareDrawSignedOut(`<p class="empty-state">Loading…</p>`);
  const s = await shareFetch(id);
  if (await ensureSignedIn()) return true; // signed in meanwhile: the app has taken over
  if (s.status !== "ok") {
    wire(shareDrawSignedOut(`${shareProblemHtml(s)}<button type="button" class="btn btn--ghost" data-in>Go to sign in</button>`), null);
    return true;
  }
  const signUp = `<button type="button" class="btn" data-in>Sign up to ${s.kind.useLabel.toLowerCase()}</button>`;
  wire(shareDrawSignedOut(`
    <p class="label">The Clubhouse</p>
    ${planHead(escapeHtml(s.name), `${shareBy(s)}${s.kind.sub(s.content)}`)}
    ${signUp}
    <p class="gym-sub">${s.kind.copyNote} Already have an account? The same button signs you in.</p>
    ${shareAppHintHtml()}
    ${s.kind.bodyHtml(s.content)}
    ${signUp}`), s);
  return true;
}

// In the app but signed out: the link on the sign-in screen.
document.getElementById("auth-paste-btn").addEventListener("click", () => {
  document.getElementById("auth-screen").style.display = "none";
  const el = shareDrawSignedOut(`${sharePasteHtml()}<button type="button" class="btn btn--ghost" data-back>Back to sign in</button>`);
  shareWirePaste(el, (id) => shareSignedOut(id));
  el.querySelector("[data-back]").addEventListener("click", showAuthScreen);
});

// --- Arriving by link, signed in --------------------------------------------------------------------

// Signing in can start the app more than once in a row, and each start goes
// back to the opening tab. So it's opened after each of them, until it's been
// used or left.
let shareOpened = null; // { id, at, s, d, use }: the one on screen; d is what's been typed
const SHARE_MARK = `<div data-shared hidden></div>`; // every shared screen has it
const shareShowing = () => !!form.querySelector(".plan-screen [data-shared]") && navEntryScreenOpen();

async function shareArrive(wasShowing) {
  const link = shareLinkId(), waiting = shareWaiting();
  if (link) {
    // Used up: a reload shouldn't bring it back.
    const url = new URL(location.href);
    ["share", "plan"].forEach(k => url.searchParams.delete(k));
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }
  const again = shareOpened && (wasShowing || Date.now() - shareOpened.at < 10000) ? shareOpened : null;
  const id = link || waiting?.id || again?.id;
  if (!id) return;
  shareWait(null);
  const kept = again?.id === id ? again : null;
  shareOpened = { id, at: Date.now(), s: kept?.s || null, d: kept?.d || null, use: kept?.use || waiting?.id === id };
  await shareShow();
}
function shareOpen(id) {
  shareOpened = { id, at: Date.now(), s: null, d: null, use: false };
  return shareShow();
}

async function shareShow() {
  const o = shareOpened, here = () => shareOpened === o && shareShowing();
  const draw = (html) => planDraw(`${SHARE_MARK}${html}`, { back: shareLeave });
  openScreen(o.s?.kind.title || "Shared link");
  draw(`<p class="empty-state">Loading…</p>`);
  const s = o.s || await shareFetch(o.id);
  if (!here()) return; // left while it was loading
  const ready = s.status !== "ok" || !s.kind.prepare || await s.kind.prepare();
  if (!here()) return;
  if (s.status !== "ok" || !ready) {
    draw(shareProblemHtml(ready ? s : { status: "failed" }));
    planOn("[data-retry]", () => shareShow());
    return;
  }
  document.getElementById("screen-title").textContent = s.kind.title;
  o.s = s;
  if (o.use && !s.mine && !s.kind.blocked?.()) s.kind.use(o); else sharePreview();
}
// Made theirs: nothing left waiting to be looked at.
function shareUsed() { sharePUsed(shareOpened.id); shareOpened = null; }
function shareLeave() { shareOpened = null; planClose(); }

function sharePreview() {
  const o = shareOpened, { s } = o, blocked = !s.mine && s.kind.blocked?.();
  o.use = false;
  const use = `<button type="button" class="btn" data-use>${s.kind.useLabel}</button>`;
  planDraw(`${SHARE_MARK}
    ${planHead(escapeHtml(s.name), `${s.mine ? "" : shareBy(s)}${s.kind.sub(s.content)}`)}
    ${s.mine ? `<p class="gym-sub">This is your own link: it's what other people see.</p><button type="button" class="btn btn--ghost" data-stop>Stop sharing</button>`
      : blocked || use}
    ${s.mine ? "" : shareAppHintHtml()}
    ${s.kind.bodyHtml(s.content)}
    ${s.mine || blocked ? "" : use}`, { back: shareLeave });
  shareWireAppHint(form, o.id);
  planOn("[data-use]", () => { o.use = true; s.kind.use(o); });
  planSaves("[data-stop]", async () => { if (await shareStop(o.id)) shareLeave(); });
}

// --- Sharing yours ----------------------------------------------------------------------------------

// Whether the table's there: sharing stays hidden until its SQL has been run.
const shareReady = () => supabaseClient.from("shared_items").select("id").limit(1);

// Your row for something you've shared: { data: row or null, error }.
const shareLoad = (kind, sourceId) => supabaseClient.from("shared_items").select("*").eq("kind", kind).eq("source_id", sourceId).maybeSingle();

// Makes the link, or updates what it shows. { data: row, error }.
function shareSave(row, { kind, sourceId, userId, name, by, content }) {
  const values = { name, shared_by: by, content }, table = supabaseClient.from("shared_items");
  return (row ? table.update(values).eq("id", row.id) : table.insert({ ...values, user_id: userId, kind, source_id: sourceId })).select().single();
}

async function shareStop(id) {
  if (!confirm("Stop sharing? The link stops working. Anyone already using it keeps their copy.")) return false;
  const { error } = await supabaseClient.from("shared_items").delete().eq("id", id);
  return error ? planFailed("stop sharing", error) : true;
}

// Postgres gives jsonb back with its keys in another order.
const shareSorted = (v) => (Array.isArray(v) ? v.map(shareSorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, shareSorted(v[k])])) : v);
const shareSame = (a, b) => JSON.stringify(shareSorted(a)) === JSON.stringify(shareSorted(b));

// "Your link", with Send and Copy. Draw it, then wire it.
const shareLinkCardHtml = (row, note = "") => `
  <section class="card plan-week">
    <h3 class="card-title">Your link</h3>
    <p class="plan-s-link num">${escapeHtml(shareUrl(row.id))}</p>
    ${navigator.share ? `<button type="button" class="btn" data-send>Send link</button>` : ""}
    <button type="button" class="btn${navigator.share ? " btn--ghost" : ""}" data-copy>Copy link</button>
    <p class="insight-note" role="status" data-note>${note}</p>
  </section>`;
function shareWireLinkCard(row) {
  const say = (text) => { form.querySelector("[data-note]").textContent = text; };
  planOn("[data-copy]", async () => {
    try { await navigator.clipboard.writeText(shareUrl(row.id)); say("Copied, ready to paste."); }
    catch (_) { say("Couldn't copy from here. Press and hold the link to copy it."); }
  });
  planOn("[data-send]", async () => {
    try { await navigator.share({ title: row.name, text: `${row.name}: a ${SHARE_KINDS[row.kind].noun} on The Clubhouse`, url: shareUrl(row.id) }); }
    catch (e) { if (e?.name !== "AbortError") say("Couldn't share from here. Copy the link instead."); }
  });
}

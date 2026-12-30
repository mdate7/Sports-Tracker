// Sending something shared straight to a person's app, instead of by link.
// Works for every kind in SHARE_KINDS (share.js, which loads before this).
// Functions prefixed `shareP`.
//
// What's sent is a shared_items row; a shared_sends row says who it's for.
// You can send to people you follow. It waits at the top of their feed and
// Goals, and on Me, until they use it or clear it.

const shareP = { ready: false, list: [], at: 0 }; // ready: the SQL has been run

// --- Sent to you -------------------------------------------------------------------

async function sharePLoad() {
  shareP.at = Date.now();
  const { data, error } = await supabaseClient.rpc("shared_inbox");
  if (error) { console.error("Failed to load what's been sent to you:", error); return; }
  shareP.ready = true;
  // One this version of the app doesn't know about waits until it's updated.
  shareP.list = (data || []).filter(x => Object.hasOwn(SHARE_KINDS, x.kind));
  await ensurePeople(shareP.list.map(x => x.from_user));
  sharePPaint();
}
// When the app starts: not the last person's on a shared phone.
function sharePStart() {
  Object.assign(shareP, { ready: false, list: [] });
  return sharePLoad().catch(err => console.error("Loading what's been sent to you threw:", err));
}
// An installed app stays open for days, so coming back to it checks again.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && shareP.ready && Date.now() - shareP.at > 60000) {
    sharePLoad().catch(err => console.error("Loading what's been sent to you threw:", err));
  }
});

const sharePCardsHtml = () => shareP.list.map(x => {
  const from = escapeHtml(personName(x.from_user));
  return `
    <section class="card share-in">
      <p class="label">${from} sent you a ${SHARE_KINDS[x.kind].noun}</p>
      <h2 class="card-title">${escapeHtml(x.name)}</h2>
      <div class="share-in__do">
        <button type="button" class="btn btn--sm" data-share-in="${x.id}">Have a look</button>
        <button type="button" class="btn btn--ghost btn--sm" data-share-clear="${x.id}" aria-label="Clear ${escapeHtml(x.name)} from ${from}">Clear</button>
      </div>
    </section>`;
}).join("");
// Goes in any screen that shows them; filled again whenever the list changes.
const sharePInboxHtml = () => `<div class="share-inbox" data-share-inbox>${sharePCardsHtml()}</div>`;
function sharePPaint() {
  document.querySelectorAll("[data-share-inbox]").forEach(el => { el.innerHTML = sharePCardsHtml(); });
}

// Used or cleared: takes it off the screen now, and back if that didn't save.
async function sharePDone(sends) {
  if (!sends.length) return;
  const was = shareP.list;
  shareP.list = was.filter(x => !sends.includes(x));
  sharePPaint();
  const { error } = await supabaseClient.from("shared_sends").update({ done_at: new Date().toISOString() }).in("id", sends.map(x => x.id));
  if (error) { console.error("Failed to clear something sent to you:", error); shareP.list = was; sharePPaint(); }
}
const sharePUsed = (itemId) => sharePDone(shareP.list.filter(x => x.item_id === itemId));

// One listener, as the cards are on several screens and redrawn often.
document.addEventListener("click", (event) => {
  const find = (id) => shareP.list.find(x => x.id === id);
  const open = event.target.closest("[data-share-in]"), clear = event.target.closest("[data-share-clear]");
  if (open) { const x = find(open.dataset.shareIn); if (x) shareOpen(x.item_id); }
  if (clear) {
    const x = find(clear.dataset.shareClear);
    if (x && confirm(`Clear “${x.name}”? ${personName(x.from_user)} won't be told.`)) sharePDone([x]);
  }
});

// --- Sending yours --------------------------------------------------------------------

// Who's already been sent it: a Set of ids. Empty before it's shared.
async function sharePSent(row) {
  if (!row || !shareP.ready) return new Set();
  const { data, error } = await supabaseClient.from("shared_sends").select("to_user").eq("item_id", row.id);
  if (error) console.error("Failed to load who it's been sent to:", error);
  return new Set((data || []).map(x => x.to_user));
}

// "Send to someone", for a sharing screen. Draw it after `ensurePeople`
// has the people you follow, then wire it.
function sharePSendHtml(sent) {
  if (!shareP.ready) return "";
  const ids = [...followingIds].sort((a, b) => personName(a).localeCompare(personName(b)));
  return `
    <section class="card">
      <h3 class="card-title">Send to someone</h3>
      <p class="insight-note">${ids.length ? "It'll be waiting in their app, with no link to open." : "Follow someone first, under Me, then Find people. Then you can send it straight to their app."}</p>
      ${ids.length > 8 ? `<div class="field"><label class="label" for="share-find">Find someone</label><input type="search" id="share-find" autocomplete="off"></div>` : ""}
      ${ids.map(id => `<div class="person-row" data-person="${escapeHtml(personName(id).toLowerCase())}">
        <span class="avatar" aria-hidden="true">${escapeHtml(initials(personName(id)))}</span>
        <span class="person-row__main"><span class="person-row__name">${escapeHtml(personName(id))}</span></span>
        <button type="button" class="chip" data-send-to="${id}" aria-label="${sent.has(id) ? "Sent to" : "Send to"} ${escapeHtml(personName(id))}" aria-pressed="${sent.has(id)}"${sent.has(id) ? " disabled" : ""}>${sent.has(id) ? "Sent" : "Send"}</button>
      </div>`).join("")}
      <p class="insight-note" role="status" data-sent-note></p>
    </section>`;
}
// getRow: gives the shared_items row, making it first if need be, or null if
// that didn't work. sentTo(row, id) is called once it's gone.
function sharePWireSend(getRow, sentTo) {
  form.querySelector("#share-find")?.addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    form.querySelectorAll("[data-person]").forEach(el => { el.hidden = !el.dataset.person.includes(q); });
  });
  planSaves("[data-send-to]", async (btn) => {
    const id = btn.dataset.sendTo, row = await getRow();
    if (!row) return;
    const { error } = await supabaseClient.from("shared_sends").insert({ item_id: row.id, from_user: myUserId, to_user: id });
    // 23505: already sent, from another device.
    if (error && error.code !== "23505") { planFailed("send it", error); return; }
    sentTo(row, id);
  });
}

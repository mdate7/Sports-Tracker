// Optional extras for a played game, added from its match report once the
// result has been saved:
//
//   • Off the pitch: the social result against the same opposition (won,
//     drawn or lost, an optional score) and who from our side was there.
//     Stored on the fixture (social_result / social_for / social_against)
//     plus fixture_social_players.
//   • Photos and videos: files in the public "match-media" bucket at
//     <team_id>/<fixture_id>/<file>, listed in fixture_media. Anyone using
//     the app can see them; members of the team can add and remove them.
//
// The report draws a slot for these straight away and fills it once the
// fixture's media and attendees have loaded, like the league screenshot.
// Functions are prefixed mx to stay clear of other files' globals.

const MX_BUCKET = "match-media";
// Supabase's Free plan caps each file at 50 MB, and so does the bucket.
const MX_MAX_BYTES = 50 * 1024 * 1024;
const MX_VIDEO_TYPES = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };
// Photos are shrunk before upload: big enough to look sharp full-screen on a
// phone, small enough that 1 GB of storage holds a few thousand. The
// thumbnail keeps the grid light on data.
const MX_PHOTO_EDGE = 2048;
const MX_THUMB_EDGE = 480;

// fixtureId → { loading } | { media: [rows], social: [playerIds], missing, notice }
const mxCache = new Map();
// While files upload: { fixtureId, done, total }
let mxUpload = null;

const MX_RESULTS = [
  { id: "won", label: "Won", outcome: "W" },
  { id: "drawn", label: "Drew", outcome: "D" },
  { id: "lost", label: "Lost", outcome: "L" }
];

function mxPublicUrl(path) {
  return path ? supabaseClient.storage.from(MX_BUCKET).getPublicUrl(path).data.publicUrl : "";
}

// --- On the match report ----------------------------------------------------------------

// Called from tvMatchReportHtml. Nothing until the result is saved: these
// are things to add afterwards.
function mxReportHtml(team, f) {
  mxWire();
  if (!fixtureOutcome(f)) return "";
  if (!mxCache.has(f.id)) mxLoad(f.id);
  return `<div data-mx-slot="${f.id}">${mxSlotHtml(team, f)}</div>`;
}

function mxSlotHtml(team, f) {
  const state = mxCache.get(f.id);
  // Tables not there yet (migration not run): show nothing rather than a
  // button that can only fail.
  if (!state || state.loading || state.missing) return "";
  return mxOffPitchHtml(f, state) + mxMediaHtml(f, state);
}

function mxRepaint(fixtureId) {
  const slot = document.querySelector(`[data-mx-slot="${fixtureId}"]`);
  const team = currentTeamDetail;
  const f = team?.fixtures.find(x => x.id === fixtureId);
  if (slot && f) slot.innerHTML = mxSlotHtml(team, f);
}

// A first load shows nothing until it's done; a reload keeps showing what's
// there (and any message about the last upload) until the new list arrives.
async function mxLoad(fixtureId) {
  if (!mxCache.has(fixtureId)) mxCache.set(fixtureId, { loading: true });
  const [mediaRes, socialRes] = await Promise.all([
    supabaseClient.from("fixture_media").select("*").eq("fixture_id", fixtureId).order("created_at", { ascending: true }),
    supabaseClient.from("fixture_social_players").select("player_id").eq("fixture_id", fixtureId)
  ]);
  if (mediaRes.error) console.error("Failed to load match photos and videos:", mediaRes.error);
  if (socialRes.error) console.error("Failed to load who was there off the pitch:", socialRes.error);
  mxCache.set(fixtureId, {
    media: mediaRes.data || [],
    social: (socialRes.data || []).map(r => r.player_id),
    missing: !!(mediaRes.error && socialRes.error),
    notice: mxCache.get(fixtureId)?.notice || ""
  });
  mxRepaint(fixtureId);
}

function mxOffPitchHtml(f, state) {
  const result = MX_RESULTS.find(r => r.id === f.social_result);
  if (!result) {
    return `
      <p class="label section-label">Off the pitch</p>
      <div class="card team-card mx-social">
        <p class="team-muted">How did it go afterwards? Add the result off the pitch and who was there.</p>
        <button type="button" class="btn btn--ghost btn--sm" data-offpitch-fixture="${f.id}">+ Add off-the-pitch result</button>
      </div>`;
  }
  const score = f.social_for != null && f.social_against != null ? `${f.social_for}–${f.social_against}` : "";
  const there = state.social
    .map(id => ({ id, name: tvPlayerName(id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return `
    <div class="card-head squad-head">
      <p class="label">Off the pitch</p>
      <button type="button" class="team-link team-link--small" data-offpitch-fixture="${f.id}">Edit</button>
    </div>
    <div class="card team-card mx-social">
      <div class="mx-social__head">
        <span class="team-tag" data-outcome="${result.outcome}">${result.label}</span>
        ${score ? `<span class="mx-social__score num">${score}</span>` : ""}
        <span class="team-muted">v ${opponentName(f)}</span>
      </div>
      ${there.length ? `
        <p class="label mx-social__there">Who was there · ${there.length}</p>
        <div class="chips team-squad-chips">
          ${there.map(p => `<button type="button" class="chip" data-player-page="${p.id}">${escapeHtml(p.name)}</button>`).join("")}
        </div>` : `<p class="team-muted">Nobody ticked as there.</p>`}
    </div>`;
}

function mxMediaHtml(f, state) {
  const n = state.media.length;
  const busy = mxUpload?.fixtureId === f.id;
  const tiles = state.media.map(m => {
    const thumb = mxPublicUrl(m.thumb_path) || (m.kind === "photo" ? mxPublicUrl(m.path) : "");
    const label = m.kind === "video" ? "Play video" : "Open photo";
    return `
      <button type="button" class="mx-tile" data-mx-open="${m.id}" aria-label="${label}">
        ${thumb ? `<img src="${escapeHtml(thumb)}" alt="" loading="lazy">` : ""}
        ${m.kind === "video" ? `<span class="mx-tile__play" aria-hidden="true">▶</span>` : ""}
      </button>`;
  }).join("");
  return `
    <p class="label section-label">Photos &amp; videos${n ? ` · ${n}` : ""}</p>
    <div class="card mx-media">
      ${n ? `<div class="mx-grid">${tiles}</div>` : `<p class="team-muted">No photos or videos yet.</p>`}
      ${busy ? `<p class="team-muted mx-media__status" role="status">Uploading ${Math.min(mxUpload.done + 1, mxUpload.total)} of ${mxUpload.total}…</p>` : ""}
      ${state.notice ? `<p class="team-muted mx-media__status" role="status">${escapeHtml(state.notice)}</p>` : ""}
      <button type="button" class="btn btn--ghost btn--sm" data-mx-add="${f.id}" ${busy ? "disabled" : ""}>+ Add photos or videos</button>
      <input type="file" accept="image/*,video/*" multiple hidden data-mx-input="${f.id}">
      <p class="tiny team-muted">Videos up to 50 MB, about a minute from a phone. Anyone using the app can see these.</p>
    </div>`;
}

// --- Uploading ----------------------------------------------------------------------------

async function mxUploadFiles(fixtureId, files) {
  const team = currentTeamDetail;
  const f = team?.fixtures.find(x => x.id === fixtureId);
  if (!f || mxUpload) return;
  const all = [...files];
  const isVideo = (file) => file.type.startsWith("video/");
  const tooBig = all.filter(file => isVideo(file) && file.size > MX_MAX_BYTES);
  const wrongType = all.filter(file => !file.type.startsWith("image/") && !(isVideo(file) && MX_VIDEO_TYPES[file.type]));
  const todo = all.filter(file => !tooBig.includes(file) && !wrongType.includes(file));

  mxUpload = { fixtureId, done: 0, total: todo.length };
  const state = mxCache.get(fixtureId);
  if (state) state.notice = "";
  mxRepaint(fixtureId);

  let failed = 0;
  for (const file of todo) {
    try {
      await mxUploadOne(team, f, file);
    } catch (e) {
      console.error("Failed to upload", file.name, e);
      failed++;
    }
    mxUpload.done++;
    mxRepaint(fixtureId);
  }
  mxUpload = null;

  const notes = [];
  if (tooBig.length) notes.push(`${tooBig.length} video${tooBig.length === 1 ? " was" : "s were"} over 50 MB, so ${tooBig.length === 1 ? "it wasn't" : "they weren't"} added. Trim ${tooBig.length === 1 ? "it" : "them"} in your Photos app and try again.`);
  if (wrongType.length) notes.push(`${wrongType.length} file${wrongType.length === 1 ? " isn't" : "s aren't"} a photo or a video the app can play.`);
  if (failed) notes.push(`${failed} couldn't be uploaded. Check your signal and try again.`);
  const after = mxCache.get(fixtureId);
  if (after) after.notice = notes.join(" ");
  await mxLoad(fixtureId);
}

async function mxUploadOne(team, f, file) {
  const userId = await ensureSignedIn();
  if (!userId) throw new Error("Not signed in");
  const bucket = supabaseClient.storage.from(MX_BUCKET);
  const base = `${team.id}/${f.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const isVideo = file.type.startsWith("video/");
  const uploaded = [];
  const put = async (path, blob, contentType) => {
    const { error } = await bucket.upload(path, blob, { contentType, cacheControl: "31536000" });
    if (error) throw error;
    uploaded.push(path);
  };

  try {
    let row;
    if (!isVideo) {
      const bitmap = await createImageBitmap(file);
      const full = await mxJpeg(bitmap, MX_PHOTO_EDGE, 0.82);
      const thumb = await mxJpeg(bitmap, MX_THUMB_EDGE, 0.75);
      bitmap.close?.();
      await put(`${base}.jpg`, full.blob, "image/jpeg");
      await put(`${base}_t.jpg`, thumb.blob, "image/jpeg");
      row = { kind: "photo", path: `${base}.jpg`, thumb_path: `${base}_t.jpg`, width: full.w, height: full.h, size_bytes: full.blob.size };
    } else {
      await put(`${base}.${MX_VIDEO_TYPES[file.type]}`, file, file.type);
      row = { kind: "video", path: `${base}.${MX_VIDEO_TYPES[file.type]}`, thumb_path: null, size_bytes: file.size };
      // A still for the grid. Not every phone can draw a frame from every
      // video; then the tile is just a play button.
      try {
        const poster = await mxVideoPoster(file);
        await put(`${base}_t.jpg`, poster.blob, "image/jpeg");
        Object.assign(row, { thumb_path: `${base}_t.jpg`, width: poster.srcW, height: poster.srcH });
      } catch (e) {
        console.warn("No thumbnail for that video:", e);
      }
    }
    const { error } = await supabaseClient.from("fixture_media")
      .insert({ ...row, fixture_id: f.id, team_id: team.id, uploaded_by: userId });
    if (error) throw error;
  } catch (e) {
    // Don't leave files behind that nothing lists (they'd use up storage).
    if (uploaded.length) await bucket.remove(uploaded);
    throw e;
  }
}

// Draws an image or video frame scaled so its longest side is at most
// `edge`, and returns it as a JPEG.
async function mxJpeg(src, edge, quality) {
  const srcW = src.videoWidth || src.width;
  const srcH = src.videoHeight || src.height;
  const scale = Math.min(1, edge / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(src, 0, 0, w, h);
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Couldn't read that image"))), "image/jpeg", quality));
  return { blob, w, h, srcW, srcH };
}

function mxVideoPoster(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let finished = false;
    const finish = (fn, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error("Timed out reading the video")), 8000);
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.addEventListener("loadeddata", () => {
      video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
    }, { once: true });
    video.addEventListener("seeked", () => {
      mxJpeg(video, MX_THUMB_EDGE, 0.75).then(r => finish(resolve, r), e => finish(reject, e));
    }, { once: true });
    video.addEventListener("error", () => finish(reject, new Error("Couldn't read the video")), { once: true });
    video.src = url;
    video.load();
  });
}

// --- Viewing and deleting -------------------------------------------------------------------

let mxViewing = null; // { fixtureId, index }

function mxViewer() {
  let dialog = document.getElementById("mx-viewer");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "mx-viewer";
    dialog.className = "mx-viewer";
    dialog.setAttribute("aria-label", "Photo or video");
    document.body.appendChild(dialog);
    dialog.addEventListener("click", (event) => {
      const act = event.target.closest("[data-mx-viewer]")?.dataset.mxViewer;
      if (act === "close" || event.target === dialog) mxCloseViewer();
      else if (act === "prev") mxShow(-1);
      else if (act === "next") mxShow(1);
      else if (act === "delete") mxDeleteShown();
    });
    // Escape closes the dialog itself; stop any video that was playing.
    dialog.addEventListener("close", () => { dialog.innerHTML = ""; mxViewing = null; });
  }
  return dialog;
}

function mxOpen(fixtureId, mediaId) {
  const media = mxCache.get(fixtureId)?.media || [];
  const index = media.findIndex(m => m.id === mediaId);
  if (index === -1) return;
  mxViewing = { fixtureId, index };
  mxShow(0);
  const dialog = mxViewer();
  if (!dialog.open) dialog.showModal();
}

function mxShow(step) {
  if (!mxViewing) return;
  const media = mxCache.get(mxViewing.fixtureId)?.media || [];
  if (!media.length) { mxCloseViewer(); return; }
  mxViewing.index = (mxViewing.index + step + media.length) % media.length;
  const m = media[mxViewing.index];
  const url = mxPublicUrl(m.path);
  const poster = mxPublicUrl(m.thumb_path);
  mxViewer().innerHTML = `
    <div class="mx-viewer__bar">
      <span class="label">${mxViewing.index + 1} of ${media.length}</span>
      <button type="button" class="team-link team-link--small" data-mx-viewer="close">Close</button>
    </div>
    <div class="mx-viewer__stage">
      ${m.kind === "video"
        ? `<video src="${escapeHtml(url)}" ${poster ? `poster="${escapeHtml(poster)}"` : ""} controls playsinline autoplay></video>`
        : `<img src="${escapeHtml(url)}" alt="Photo ${mxViewing.index + 1} of ${media.length}">`}
    </div>
    <div class="mx-viewer__bar">
      ${media.length > 1 ? `<button type="button" class="btn btn--ghost btn--sm" data-mx-viewer="prev" aria-label="Previous">←</button>` : "<span></span>"}
      <a class="team-link team-link--small" href="${escapeHtml(url)}" target="_blank" rel="noopener" download>Save</a>
      <button type="button" class="team-link team-link--small mx-viewer__delete" data-mx-viewer="delete">Delete</button>
      ${media.length > 1 ? `<button type="button" class="btn btn--ghost btn--sm" data-mx-viewer="next" aria-label="Next">→</button>` : "<span></span>"}
    </div>`;
}

function mxCloseViewer() {
  const dialog = document.getElementById("mx-viewer");
  if (dialog?.open) dialog.close();
}

async function mxDeleteShown() {
  if (!mxViewing) return;
  const { fixtureId, index } = mxViewing;
  const state = mxCache.get(fixtureId);
  const m = state?.media[index];
  if (!m) return;
  if (!confirm(`Delete this ${m.kind}? It's removed for everyone and can't be undone.`)) return;
  const { error } = await supabaseClient.from("fixture_media").delete().eq("id", m.id);
  if (error) {
    console.error("Failed to delete media:", error);
    alert(`Couldn't delete that ${m.kind}. Try again.`);
    return;
  }
  // The list no longer shows it, so a failure here only wastes space.
  const { error: removeError } = await supabaseClient.storage.from(MX_BUCKET).remove([m.path, m.thumb_path].filter(Boolean));
  if (removeError) console.error("Failed to remove the media files:", removeError);
  state.media.splice(index, 1);
  mxRepaint(fixtureId);
  if (state.media.length) { mxViewing.index = Math.min(index, state.media.length - 1); mxShow(0); }
  else mxCloseViewer();
}

// --- Off-the-pitch screen -------------------------------------------------------------------

async function mxRenderOffPitchScreen(fixture, team) {
  const [players, usage, socialRes, appsRes] = await Promise.all([
    ensurePlayersForTeam(team.id, team.members),
    loadSquadUsage(team.id),
    supabaseClient.from("fixture_social_players").select("player_id").eq("fixture_id", fixture.id),
    supabaseClient.from("fixture_appearances").select("player_id, played").eq("fixture_id", fixture.id)
  ]);
  if (socialRes.error) {
    console.error("Failed to load who was there off the pitch:", socialRes.error);
    alert("Couldn't open the off-the-pitch result. Try again.");
    return;
  }
  const there = new Set((socialRes.data || []).map(r => r.player_id));
  const played = new Set((appsRes.data || []).filter(a => a.played !== false).map(a => a.player_id));
  const squad = players.map(p => ({ playerId: p.id, userId: p.user_id, name: p.display_name, wasThere: there.has(p.id) }));
  const draft = { result: fixture.social_result || null };
  const existing = !!fixture.social_result;

  currentTeamScreen = { kind: "offpitch", fixtureId: fixture.id };
  matchList.innerHTML = `
    <div class="card" data-sport="${team.sport}">
      <p class="stat-value">Off the pitch v ${opponentName(fixture)}</p>
      <p class="label" style="margin-top:4px;">${formatFixtureDate(fixture.date, true)} · on the pitch ${fixture.goals_for}–${fixture.goals_against}</p>
    </div>

    <p class="label" style="margin-top:16px;">Result</p>
    <div class="segmented" id="offpitch-result" role="group" aria-label="Off-the-pitch result">
      ${MX_RESULTS.map(r => `<button type="button" class="chip" data-offpitch-result="${r.id}" aria-pressed="${draft.result === r.id}">${r.label}</button>`).join("")}
    </div>

    <p class="label">Score <span class="team-muted">(optional)</span></p>
    <div class="mx-score">
      <label class="field"><span class="label">${escapeHtml(team.name)}</span>
        <input type="number" inputmode="numeric" min="0" max="999" id="offpitch-for" value="${fixture.social_for ?? ""}"></label>
      <span class="mx-score__dash" aria-hidden="true">–</span>
      <label class="field"><span class="label">${fixture.opponent ? escapeHtml(fixture.opponent) : "Them"}</span>
        <input type="number" inputmode="numeric" min="0" max="999" id="offpitch-against" value="${fixture.social_against ?? ""}"></label>
    </div>

    <div class="card-head squad-head" style="margin-top:16px;">
      <p class="label">Who was there</p>
      ${played.size ? `<button type="button" class="team-link team-link--small" id="offpitch-from-squad">Tick everyone who played</button>` : ""}
    </div>
    <div class="card squad-picker" id="offpitch-picker" data-sport="${team.sport}"></div>

    <button type="button" id="offpitch-save" class="btn" style="margin-top:16px;">Save</button>
    ${existing ? `<button type="button" id="offpitch-remove" class="btn btn--ghost" style="margin-top:10px;">Remove off-the-pitch result</button>` : ""}
    <button type="button" id="offpitch-back" class="btn btn--ghost" style="margin-top:10px;">Back</button>
    <p id="offpitch-status" class="tiny" role="status" style="color:var(--muted);margin-top:10px;"></p>
  `;

  // The picker attaches its listeners to its container, so a fresh one is
  // swapped in whenever it needs redrawing from outside.
  const mountPicker = () => {
    const old = document.getElementById("offpitch-picker");
    const el = old.cloneNode(false);
    old.replaceWith(el);
    mountSquadPicker({
      el, team, squad, usage,
      pickedKey: "wasThere",
      makeEntry: (row) => ({ playerId: row.id, userId: null, name: row.display_name, wasThere: true })
    });
  };
  mountPicker();

  const status = (text) => { document.getElementById("offpitch-status").textContent = text; };

  document.getElementById("offpitch-result").addEventListener("click", (event) => {
    const chip = event.target.closest("[data-offpitch-result]");
    if (!chip) return;
    draft.result = chip.dataset.offpitchResult;
    document.querySelectorAll("#offpitch-result .chip").forEach(c => c.setAttribute("aria-pressed", String(c === chip)));
    status("");
  });
  document.getElementById("offpitch-from-squad")?.addEventListener("click", () => {
    squad.forEach(p => { if (played.has(p.playerId)) p.wasThere = true; });
    mountPicker();
  });
  document.getElementById("offpitch-back").addEventListener("click", () => mxBackToReport(fixture));

  document.getElementById("offpitch-save").addEventListener("click", async (event) => {
    if (!draft.result) { status("Choose won, drew or lost."); return; }
    const num = (id) => {
      const v = document.getElementById(id).value.trim();
      return v === "" ? null : Math.max(0, Math.min(999, parseInt(v, 10) || 0));
    };
    const fields = { social_result: draft.result, social_for: num("offpitch-for"), social_against: num("offpitch-against") };
    event.target.disabled = true;
    status("Saving…");
    const ok = await mxSaveOffPitch(fixture, fields, squad.filter(p => p.wasThere).map(p => p.playerId));
    event.target.disabled = false;
    if (ok) mxBackToReport(fixture);
    else status("Something went wrong saving that. Try again.");
  });

  document.getElementById("offpitch-remove")?.addEventListener("click", async () => {
    if (!confirm("Remove the off-the-pitch result and who was there?")) return;
    const ok = await mxSaveOffPitch(fixture, { social_result: null, social_for: null, social_against: null }, []);
    if (ok) mxBackToReport(fixture);
    else status("Couldn't remove it. Try again.");
  });

  recordNav();
}

// Saves the result onto the fixture, then replaces who was there. The two
// can't be one transaction from the browser; if the second part fails the
// result is still saved and the screen says so, so saving again fixes it.
async function mxSaveOffPitch(fixture, fields, playerIds) {
  const { error } = await supabaseClient.from("fixtures").update(fields).eq("id", fixture.id);
  if (error) { console.error("Failed to save the off-the-pitch result:", error); return false; }
  // The team view draws its cached copy first, so update that too.
  Object.assign(fixture, fields);
  const cached = teamViewCache.get(fixture.team_id)?.team.fixtures.find(x => x.id === fixture.id);
  if (cached) Object.assign(cached, fields);

  const { error: clearError } = await supabaseClient.from("fixture_social_players").delete().eq("fixture_id", fixture.id);
  if (clearError) { console.error("Failed to update who was there:", clearError); return false; }
  if (playerIds.length) {
    const { error: insertError } = await supabaseClient.from("fixture_social_players")
      .insert(playerIds.map(player_id => ({ fixture_id: fixture.id, player_id })));
    if (insertError) { console.error("Failed to save who was there:", insertError); return false; }
  }
  mxCache.delete(fixture.id);
  return true;
}

function mxBackToReport(fixture) {
  navBack(() => {
    teamPage = { kind: "match", id: fixture.id };
    renderTeamDetail();
  });
}

// --- Events -------------------------------------------------------------------------------

let mxWired = false;
function mxWire() {
  if (mxWired) return;
  mxWired = true;

  matchList.addEventListener("click", async (event) => {
    const team = currentTeamDetail;
    if (!team) return;
    const offPitch = event.target.closest("[data-offpitch-fixture]");
    if (offPitch) {
      const fixture = team.fixtures.find(f => f.id === offPitch.dataset.offpitchFixture);
      if (fixture) await mxRenderOffPitchScreen(fixture, team);
      return;
    }
    const add = event.target.closest("[data-mx-add]");
    if (add) {
      document.querySelector(`[data-mx-input="${add.dataset.mxAdd}"]`)?.click();
      return;
    }
    const open = event.target.closest("[data-mx-open]");
    if (open) {
      const slot = open.closest("[data-mx-slot]");
      if (slot) mxOpen(slot.dataset.mxSlot, open.dataset.mxOpen);
    }
  });

  matchList.addEventListener("change", (event) => {
    const input = event.target.closest("[data-mx-input]");
    if (!input?.files?.length) return;
    const files = [...input.files];
    input.value = "";
    mxUploadFiles(input.dataset.mxInput, files);
  });
}

/* main.js — wires all modules together: navigation (jenjang -> quest -> level), mission panel, stars, and Blockly gameplay. */
(function () {
  const { Config, World, Interpreter, View, Editor, Progress } = Petani;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const MAX_YIELDS = 20000; // safety limit for endless programs
  const gridSize = Config.GRID_SIZE;

  let curQuest = null, curLevel = null;
  let ctx = { halt: true };
  let running = false;
  let nav = { jenjang: null, quest: null }; // what the selector screen is showing
  const levelsWithAllHintsRevealed = new Set();
  let hintsRevealed = 0, extraMode = null;

  const jenjangOf = (id) => Config.JENJANG.find((j) => j.id === id);
  const questsOf = (jid) => Config.QUESTS.filter((q) => q.jenjang === jid);
  const realOf = (q) => q.levels.filter((lv) => !lv.isExample);
  const allReal = () => Config.QUESTS.flatMap((q) => realOf(q).map((lv) => ({ q, lv })));

  // ===== STAR RATING SYSTEM (1 - 5 BINTANG & XP MISI) =====
  const calculateStars = Config.calculateStars;
  const calculateExp = Config.calculateExp;

  function renderStarsHtml(count, max = 5) {
    let html = "";
    for (let i = 1; i <= max; i++) html += i <= count ? '<span class="star-filled">★</span>' : '<span class="star-empty">★</span>';
    return html;
  }



  // ===== ESTIMASI BINTANG LANGSUNG =====
  function updateLiveBlockCounter(count) {
    if (!curLevel) return;
    const blockCount = typeof count === "number" ? count : Editor.getBlockCount();
    const row = $(".star-row");
    if (row) row.hidden = !!curLevel.isExample;
    const starsEl = $("#live-stars-icons");
    if (starsEl && !curLevel.isExample) starsEl.innerHTML = renderStarsHtml(calculateStars(curLevel, blockCount));
  }

  // ===== POPUP KETERANGAN BINTANG =====
  function openStarInfo() {
    const lv = curLevel;
    if (!lv || lv.isExample) return;
    const t = lv.starThresholds || [6, 8, 10, 13], used = Editor.getBlockCount();
    const intro = "Misi harus selesai dengan benar untuk mendapatkan bintang. Semakin ringkas programmu, semakin banyak bintangnya: dari <b>1 sampai 5 bintang</b>. Semua blok yang terhubung ke blok mulai, termasuk kondisi, ikut dihitung.";
    const rows = [[5, `${t[0]} blok atau kurang`], [4, `${t[0] + 1} – ${t[1]} blok`], [3, `${t[1] + 1} – ${t[2]} blok`],
                  [2, `${t[2] + 1} – ${t[3]} blok`], [1, `lebih dari ${t[3]} blok`]];
    $("#star-modal-intro").innerHTML = intro;
    $("#star-table").innerHTML = rows
      .map(([n, txt]) => `<tr><td>${renderStarsHtml(n)}</td><td>${txt}</td><td><b>${calculateExp(n)} EXP</b></td></tr>`)
      .join("");
    const estStars = calculateStars(lv, used);
    $("#star-modal-now").innerHTML = `Saat ini kamu memakai <b>${used} blok</b> (termasuk blok "ketika diklik") → <b>${estStars} bintang (${calculateExp(estStars)} EXP)</b> bila misi selesai.`;
    $("#star-modal").hidden = false;
  }
  function closeStarInfo() { $("#star-modal").hidden = true; }

  // ===== TOAST NOTIFICATION =====
  let toastTimeout = null;
  function showToast(msg) {
    let toast = $("#app-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "app-toast";
      toast.className = "toast-msg";
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.add("show");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.remove("show"), 2400);
  }

  const setHash = (h) => {
    try {
      if (location.hash !== h) history.replaceState(null, "", h);
    } catch {
      // Opaque-origin sandboxed iframes (about:srcdoc) disallow history.replaceState.
    }
  };

  // ===== KABIRU LMS SDK BRIDGE (OPSI A: DEFAULT SEMUA LEVEL + OPSIONAL CONFIG) =====
  const hasKabiruSdk = () => !!(window.Kabiru && typeof window.Kabiru.complete === "function");
  const kabiruState = {
    mode: "all", // "all" | "quest" | "level"
    questId: null,
    levelId: null,
    submitting: false,
    statusText: "",
    statusKind: ""
  };

  function computeKabiruPayload() {
    if (kabiruState.mode === "level" && kabiruState.levelId) {
      const lv = Config.levelById(kabiruState.levelId);
      if (lv && !lv.isExample) {
        return { rawScore: Progress.stars(lv.id), rawMax: 5, unit: "bintang" };
      }
    }
    if (kabiruState.mode === "quest" && kabiruState.questId) {
      const q = Config.questById(kabiruState.questId);
      if (q) {
        const s = Progress.summary(q);
        return { rawScore: s.stars, rawMax: Math.max(1, s.maxStars), unit: "bintang" };
      }
    }
    const real = allReal();
    let stars = 0;
    real.forEach(({ lv }) => { stars += Progress.stars(lv.id); });
    return { rawScore: stars, rawMax: Math.max(1, real.length * 5), unit: "bintang" };
  }

  function setKabiruStatus(text, kind = "") {
    kabiruState.statusText = text;
    kabiruState.statusKind = kind;
    ["#kabiru-status", "#kabiru-game-status"].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.textContent = text;
      el.hidden = !text || !hasKabiruSdk();
      el.className = "kabiru-status-msg" + (kind ? ` is-${kind}` : "");
    });
  }

  function syncKabiruUi() {
    const active = hasKabiruSdk();
    const payload = computeKabiruPayload();
    const label = kabiruState.submitting
      ? "⏳ Mengirim skor..."
      : `📤 Kirim Skor ke Kabiru (${payload.rawScore}/${payload.rawMax} ⭐)`;

    const btnSel = $("#btn-kabiru-submit");
    if (btnSel) {
      btnSel.hidden = !active;
      btnSel.disabled = kabiruState.submitting;
      btnSel.textContent = label;
    }

    const btnGame = $("#btn-kabiru-submit-game");
    if (btnGame) {
      btnGame.hidden = !active;
      btnGame.disabled = kabiruState.submitting;
      btnGame.textContent = label;
    }

    const backToSelector = $("#btn-back-to-selector");
    if (backToSelector) {
      backToSelector.hidden = kabiruState.mode === "level";
    }

    const jenjangSection = $(".section-jenjang");
    if (jenjangSection) {
      jenjangSection.hidden = kabiruState.mode === "quest";
    }

    const backQuests = $("#btn-back-quests");
    if (backQuests && kabiruState.mode === "quest") {
      backQuests.hidden = true;
    }

    setKabiruStatus(kabiruState.statusText, kabiruState.statusKind);
  }

  async function submitToKabiru(overridePayload) {
    if (!hasKabiruSdk() || kabiruState.submitting) return;
    const payload = overridePayload || computeKabiruPayload();
    kabiruState.submitting = true;
    setKabiruStatus("Mengirim skor ke Kabiru...", "");
    syncKabiruUi();

    try {
      const result = await window.Kabiru.complete(payload);
      if (result && result.isPreview) {
        const score = typeof result.finalScore === "number"
          ? result.finalScore
          : Math.round((payload.rawScore / payload.rawMax) * 100);
        setKabiruStatus(
          `Mode Preview — Skor simulasi: ${score}/100 (${payload.rawScore}/${payload.rawMax} ${payload.unit}). EXP resmi hanya tersimpan di Mode Siswa.`,
          "preview"
        );
      } else if (result) {
        const score = typeof result.finalScore === "number"
          ? result.finalScore
          : Math.round((payload.rawScore / payload.rawMax) * 100);
        const exp = typeof result.expEarned === "number" ? result.expEarned : 0;
        const status = result.passed ? "Lulus" : "Belum Lulus";
        setKabiruStatus(
          `✅ Skor tersimpan di Kabiru! Nilai: ${score}/100 (${payload.rawScore}/${payload.rawMax} ${payload.unit}) · +${exp} EXP (${status}).`,
          "ok"
        );
      } else {
        setKabiruStatus("Skor terkirim ke Kabiru.", "ok");
      }
    } catch (err) {
      console.error("Gagal mengirim skor ke Kabiru:", err);
      setKabiruStatus("⚠️ Gagal menyimpan skor ke Kabiru. Silakan coba klik Kirim Skor lagi.", "err");
    } finally {
      kabiruState.submitting = false;
      syncKabiruUi();
    }
  }

  function applyKabiruConfig(cfg) {
    const baseCfg = (window.__KABIRU_DEFAULT_CONFIG__ && typeof window.__KABIRU_DEFAULT_CONFIG__ === "object")
      ? window.__KABIRU_DEFAULT_CONFIG__
      : {};
    const c = { ...baseCfg, ...(cfg && typeof cfg === "object" ? cfg : {}) };
    if (c.unlockAll === true) Progress.setUnlockedAll(true);

    if (typeof c.levelId === "string" && Config.levelById(c.levelId)) {
      kabiruState.mode = "level";
      kabiruState.levelId = c.levelId;
      kabiruState.questId = Config.levelById(c.levelId).questId;
      openGameLevel(c.levelId);
      syncKabiruUi();
      return;
    }

    if (typeof c.questId === "string" && Config.questById(c.questId)) {
      kabiruState.mode = "quest";
      kabiruState.questId = c.questId;
      kabiruState.levelId = null;
      openSideQuestSelector({ quest: c.questId });
      syncKabiruUi();
      return;
    }

    kabiruState.mode = "all";
    kabiruState.questId = null;
    kabiruState.levelId = null;
    if (typeof c.jenjangId === "string" && jenjangOf(c.jenjangId)) {
      openSideQuestSelector({ jenjang: c.jenjangId });
    } else {
      renderSelector();
    }
    syncKabiruUi();
  }

  // ===== MINI MAP HTML GENERATOR (cadangan jika WebGL tidak tersedia) =====
  const EMOJI = {
    farm: { W: "🌾", "#": "🪨", start: "🧑‍🌾" },
    bekal: { D: "🏠", T: "🧒", "#": "🌳", start: "🤖" },
    sampah: { "#": "🪨", start: "🤖" },
    koordinat: { "#": "🪨", start: "🤖" }
  };
  function generateMiniMapHtml(q, lv) {
    if (q.engine === "musik" || q.engine === "lampu") {
      const label = q.engine === "musik" ? "🥁 🔔 👏" : "🌙 → 💡 ← 🧑‍🎓";
      return `<div class="activity-preview" aria-label="${q.title}"><span>${label}</span><b>${Config.goalLabel(q, lv)}</b></div>`;
    }
    const img = View.thumbnail(q, lv);
    if (img) return `<img class="thumb3d" src="${img}" alt="Pratinjau 3D ${lv.title}">`;
    const map = Config.mapOf(lv) || [], n = map.length, [sx, sy] = lv.start || [0, 0], em = EMOJI[q.engine];
    let cellsHtml = "";
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const ch = (map[y] || "")[x] || ".";
        const soil = (x + y) % 2 === 0 ? "m-soil-1" : "m-soil-2";
        const start = x === sx && y === sy;
        const icon = start ? em.start : ch in Config.ITEMS ? Config.ITEMS[ch].emoji : em[ch] || "";
        cellsHtml += `<div class="m-cell ${soil}${ch === "W" ? " m-wheat" : ""}${ch === "#" ? " m-rock" : ""}${start ? " m-start" : ""}">${icon}</div>`;
      }
    }
    return `<div class="mini-map" style="grid-template-columns: repeat(${n}, 1fr); grid-template-rows: repeat(${n}, 1fr);">${cellsHtml}</div>`;
  }

  // ===== RENDER PEMILIH (jenjang -> quest -> level) =====
  function resumeTarget() {
    const last = Progress.lastLevel && Config.levelById(Progress.lastLevel);
    if (last && !last.isExample) {
      const q = Config.questById(last.questId);
      if (!Progress.isCompleted(last.id) && Progress.isUnlocked(q, last)) return { q, lv: last };
    }
    return allReal().find(({ q, lv }) => !Progress.isCompleted(lv.id) && Progress.isUnlocked(q, lv)) || null;
  }

  function renderProgressCard() {
    const scopedQuest = kabiruState.mode === "quest" && kabiruState.questId ? Config.questById(kabiruState.questId) : null;
    const real = scopedQuest ? realOf(scopedQuest).map((lv) => ({ q: scopedQuest, lv })) : allReal();
    let done = 0, stars = 0;
    real.forEach(({ lv }) => { if (Progress.isCompleted(lv.id)) done++; stars += Progress.stars(lv.id); });
    const pct = real.length ? Math.round((done / real.length) * 100) : 0;
    const titleEl = $(".progres-title");
    if (titleEl) {
      titleEl.textContent = scopedQuest ? `Quest: ${scopedQuest.title}` : "Side Quest: Aura Farming";
    }
    $("#stats-progress-text").textContent = `${pct}% (${done}/${real.length} Selesai)`;
    $("#stats-bar-fill").style.width = `${pct}%`;
    $("#stats-stars-count").textContent = `${stars}`;
    $("#stats-stars-max").textContent = `${real.length * 5}`;

    const unlockBtn = $("#btn-toggle-unlock");
    unlockBtn.textContent = Progress.unlockedAll ? "🔒 Kunci Bertahap" : "🔓 Buka Semua Level";
    unlockBtn.className = Progress.unlockedAll ? "btn-primary-action" : "btn-subtle";

    const resumeBtn = $("#btn-quick-resume");
    const target = scopedQuest
      ? (real.find(({ q, lv }) => !Progress.isCompleted(lv.id) && Progress.isUnlocked(q, lv)) || null)
      : resumeTarget();
    if (!target) {
      resumeBtn.textContent = `🏆 Semua Misi Selesai (${stars}/${real.length * 5} ⭐) – Main Lagi`;
      resumeBtn.onclick = () => openGameLevel(real[0].lv.id);
    } else {
      resumeBtn.textContent = `▶ Lanjutkan Petualangan (${target.q.title} – ${target.lv.title.split(":")[0]})`;
      resumeBtn.onclick = () => openGameLevel(target.lv.id);
    }
    syncKabiruUi();
  }

  function renderJenjang() {
    const grid = $("#jenjang-grid");
    grid.innerHTML = "";
    Config.JENJANG.forEach((j) => {
      let done = 0, total = 0, stars = 0;
      questsOf(j.id).forEach((q) => { const s = Progress.summary(q); done += s.done; total += s.total; stars += s.stars; });
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "jenjang-card" + (nav.jenjang === j.id ? " is-selected" : "");
      btn.setAttribute("aria-pressed", nav.jenjang === j.id ? "true" : "false");
      btn.innerHTML = `
        <span class="jenjang-icon">${j.icon}</span>
        <span class="jenjang-text">
          <span class="jenjang-name">${j.label} <small>${j.kelas}</small></span>
          <span class="jenjang-desc">${j.desc}</span>
          <span class="jenjang-prog">${done}/${total} level · ⭐ ${stars}/${total * 5}</span>
        </span>`;
      btn.onclick = () => goNav(j.id, null);
      grid.appendChild(btn);
    });
  }

  function questCard(q) {
    const s = Progress.summary(q), pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
    const card = document.createElement("div");
    card.className = "quest-card" + (s.done === s.total ? " is-completed" : "");
    card.innerHTML = `
      <div class="quest-banner qb-${q.engine}"><span class="quest-emoji">${q.icon}</span></div>
      <div class="card-body">
        <div class="quest-chips"><span class="chip">${q.subject}</span><span class="chip chip-alt">${q.skill}</span></div>
        <h4 class="card-title">${q.title}</h4>
        <p class="card-desc">${q.desc}</p>
        <ul class="quest-goals">${q.goals.map((g) => `<li>${g}</li>`).join("")}</ul>
        <div class="quest-prog">
          <div class="progres-track"><div class="progres-fill" style="width:${pct}%"></div></div>
          <div class="card-meta-row"><span>${s.done}/${s.total} level selesai</span><span>⭐ ${s.stars}/${s.maxStars}</span></div>
        </div>
        <button class="btn-card-blue">${s.done === 0 ? "Mulai Quest" : s.done === s.total ? "Lihat Level" : "Lanjutkan Quest"}</button>
      </div>`;
    card.onclick = () => goNav(q.jenjang, q.id);
    return card;
  }

  function levelCard(q, lv) {
    const example = !!lv.isExample;
    const completed = !example && Progress.isCompleted(lv.id);
    const unlocked = Progress.isUnlocked(q, lv);
    const starsEarned = Progress.stars(lv.id);
    const card = document.createElement("div");
    const cls = ["kabiru-card"];
    if (example) cls.push("is-example");
    if (completed) cls.push("is-completed");
    if (!unlocked) cls.push("is-locked");
    card.className = cls.join(" ");

    const btnLabel = !unlocked ? "🔒 Level Terkunci" : example ? "Lihat Contoh" : "Mainkan";
    const starsRow = example
      ? `<div class="card-stars-row card-example-tag">Contoh · kode sudah terisi</div>`
      : `<div class="card-stars-row" title="${starsEarned} dari 5 bintang">${renderStarsHtml(starsEarned)}</div>`;

    card.innerHTML = `
      <div class="card-banner-preview">${generateMiniMapHtml(q, lv)}</div>
      <div class="card-body">
        <h4 class="card-title">${lv.title}</h4>
        ${starsRow}
        <p class="card-desc">${lv.hint}</p>
        <div class="card-meta-row"><span>Target: <b class="card-goal-val">${Config.goalLabel(q, lv)}</b></span></div>
        <button class="btn-card-blue${!unlocked ? " locked" : ""}" ${!unlocked ? "disabled" : ""}>${btnLabel}</button>
      </div>`;
    card.onclick = () => {
      if (!unlocked) return showToast(`⚠️ Selesaikan level sebelumnya dulu, atau klik "Buka Semua Level".`);
      openGameLevel(lv.id);
    };
    return card;
  }

  function renderContent() {
    const area = $("#cards-area"), head = $("#cards-heading"), sub = $("#cards-subheading"), back = $("#btn-back-quests");
    area.innerHTML = "";
    const j = jenjangOf(nav.jenjang), q = nav.quest && Config.questById(nav.quest);
    if (q) {
      back.hidden = false;
      back.textContent = `← Semua quest ${j.label}`;
      head.textContent = `${q.icon} ${q.title}`;
      sub.textContent = `${q.subject} · ${q.skill} — pilih level untuk bermain`;
      const grid = document.createElement("div");
      grid.className = "kabiru-cards-grid";
      q.levels.forEach((lv) => grid.appendChild(levelCard(q, lv)));
      area.appendChild(grid);
    } else {
      back.hidden = true;
      head.textContent = `Quest untuk ${j.label} (${j.kelas})`;
      sub.textContent = "Pilih salah satu quest untuk memulai petualangan coding";
      const grid = document.createElement("div");
      grid.className = "kabiru-cards-grid quest-grid";
      questsOf(j.id).forEach((qq) => grid.appendChild(questCard(qq)));
      area.appendChild(grid);
    }
  }

  function renderSelector() {
    renderProgressCard();
    renderJenjang();
    renderContent();
  }

  function goNav(jenjangId, questId) {
    nav.jenjang = jenjangId; nav.quest = questId;
    Progress.setLastJenjang(jenjangId);
    renderSelector();
    setHash(questId ? `#quest=${questId}` : `#jenjang=${jenjangId}`);
  }

  // ===== NAVIGASI =====
  function stopRun() {
    ctx.halt = true;
    Petani.ActivityView.stopAudio();
    running = false;
    Editor.setLocked(false);
    View.setRunning(false);
  }

  function openSideQuestSelector(opts) {
    stopRun();
    if (opts && opts.quest && Config.questById(opts.quest)) {
      nav.quest = opts.quest; nav.jenjang = Config.questById(opts.quest).jenjang;
    } else if (opts && opts.jenjang && jenjangOf(opts.jenjang)) {
      nav.jenjang = opts.jenjang; nav.quest = null;
    }
    $("#view-sidequest-selector").classList.add("active");
    $("#view-gameplay").classList.remove("active");
    renderSelector();
    setHash(nav.quest ? `#quest=${nav.quest}` : `#jenjang=${nav.jenjang}`);
    syncKabiruUi();
  }

  function setTab(name) { // small screens: switch between the code editor and the arena
    $(".app").dataset.tab = name;
    $$(".mobile-tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
    requestAnimationFrame(() => { Editor.resize(); View.drawField(); });
  }

  function openGameLevel(id) {
    stopRun();
    const lv = Config.levelById(id);
    if (!lv) return openSideQuestSelector();
    const q = Config.questById(lv.questId);
    nav.jenjang = q.jenjang; nav.quest = q.id;
    Progress.setLastJenjang(q.jenjang);
    $("#view-sidequest-selector").classList.remove("active");
    $("#view-gameplay").classList.add("active");

    Editor.setTools(Config.toolsOf(q, lv));
    loadLevel(q, lv);
    renderMission(lv);

    // Level contoh: blok sudah terisi. Level lain: mulai dari kosong.
    if (lv.isExample) Editor.setProgram(lv.sample); else Editor.clear();
    updateLiveBlockCounter();
    setTab("stage");
    setHash(`#level=${lv.id}`);

    const refresh = () => { Editor.resize(); View.drawField(); updateLiveBlockCounter(); };
    requestAnimationFrame(refresh);
    setTimeout(refresh, 60);
    syncKabiruUi();
  }

  // ===== MISI, MATERI, PETUNJUK =====
  function renderMission(lv) {
    hintsRevealed = levelsWithAllHintsRevealed.has(lv.id) ? lv.hints.length : 0;
    extraMode = null;
    $("#mission-card").hidden = !lv.mission;
    $("#mission-text").textContent = lv.mission || "";
    $("#mission-extra").hidden = true;
    $("#btn-learn").hidden = !lv.learn;
    $("#btn-hint").hidden = !(lv.hints && lv.hints.length);
    $("#btn-hint").textContent = "💡 Petunjuk";
  }
  function toggleLearn() {
    const box = $("#mission-extra");
    if (extraMode === "learn") { box.hidden = true; extraMode = null; return; }
    if (extraMode === "hint" && levelsWithAllHintsRevealed.has(curLevel.id)) {
      $("#btn-hint").textContent = "💡 Petunjuk";
    }
    extraMode = "learn";
    box.innerHTML = `<b>📘 Materi</b><p>${curLevel.learn}</p>`;
    box.hidden = false;
  }
  function nextHint() {
    const hints = curLevel.hints || [];
    if (!hints.length) return;
    const box = $("#mission-extra");
    const button = $("#btn-hint");
    const allRevealed = levelsWithAllHintsRevealed.has(curLevel.id);
    if (extraMode === "hint" && allRevealed) {
      box.hidden = true;
      extraMode = null;
      hintsRevealed = 0;
      levelsWithAllHintsRevealed.delete(curLevel.id);
      button.textContent = "💡 Petunjuk";
      return;
    }

    if (!allRevealed) hintsRevealed++;
    if (hintsRevealed >= hints.length) {
      hintsRevealed = hints.length;
      levelsWithAllHintsRevealed.add(curLevel.id);
    }
    extraMode = "hint";
    box.innerHTML = `<b>💡 Petunjuk ${hintsRevealed}/${hints.length}</b><ol>${hints.slice(0, hintsRevealed).map((hint) => `<li>${hint}</li>`).join("")}</ol>`;
    box.hidden = false;
    button.textContent = hintsRevealed < hints.length
      ? `💡 Petunjuk berikutnya (${hintsRevealed}/${hints.length})`
      : "Tutup petunjuk";
  }

  // ===== GAMEPLAY ENGINE =====
  function loadLevel(q, lv) {
    curQuest = q; curLevel = lv;
    Progress.setLastLevel(lv.id);

    ctx.halt = true;
    running = false;
    World.load(q, lv, gridSize);
    const j = jenjangOf(q.jenjang);
    View.showLevel(lv.title);
    $("#game-chip").textContent = `${j.icon} ${j.label} · ${q.icon} ${q.title}`;
    View.message(lv.mission ? "Tekan bendera hijau ▶ untuk menjalankan programmu." : lv.hint);
    View.showNext(false);
    View.setRunning(false);
    Editor.setLocked(false);
    View.drawField();

    updateLiveBlockCounter();
  }

  function reset() {
    stopRun();
    loadLevel(curQuest, curLevel);
    updateLiveBlockCounter();
  }

  function successMessage(q, lv, stars, blocksUsed) {
    const exp = calculateExp(stars);
    const feedback = stars === 5 ? "🏆 Kodemu ringkas sekali!" : `Coba ringkas programmu hingga ≤ ${lv.starThresholds[0]} blok untuk 5 bintang (${calculateExp(5)} EXP).`;
    return `✅ Misi selesai! ${lv.explain || ""} Kamu mendapat ${stars}/5 bintang (${blocksUsed} blok) · ${exp} EXP. ${feedback}`;
  }

  async function runProgram() {
    if (running) return;
    Petani.ActivityView.stopAudio();
    const audioReady = curQuest.engine === "musik" ? Petani.ActivityView.activateAudio() : null;
    setTab("stage"); // layar kecil: tampilkan arena agar pesan dan animasi terlihat
    const prog = Editor.getProgram();
    if (!prog) return View.message("Tambahkan blok \"ketika 🏁 diklik\" dari kategori Kejadian untuk memulai program.", "er");
    if (!prog.length) return View.message("Program masih kosong. Hubungkan blok aksi di bawah blok \"ketika diklik\".", "er");

    loadLevel(curQuest, curLevel);
    const mine = (ctx = { halt: false, hl: Editor.highlight });
    running = true;
    Editor.setLocked(true);
    View.setRunning(true);
    View.message("Menjalankan program...");

    let count = 0, won = false;
    const delay = () => 620 - +$("#spd").value * 55;

    try {
      await audioReady; // Do not drop the first note while the browser resumes its AudioContext.
      if (mine.halt || ctx !== mine) return;
      do {
        for (const step of Interpreter.run(prog, mine)) {
          if (++count > MAX_YIELDS) {
            mine.halt = true;
            View.message("Program terlalu panjang atau terjadi infinite loop. Periksa jumlah pengulangan dan kondisinya.", "er");
            break;
          }
          if (step) {
            View.drawField();
            if (World.failure()) { mine.halt = true; break; }
            if (World.isWon()) { won = true; break; }
            await sleep(delay());
          } else if (count % 250 === 0) {
            await sleep(0); // Let Stop/navigation interrupt even a loop with no actions.
          }
          if (mine.halt || ctx !== mine) break;
        }
        if (mine.halt || ctx !== mine || won) break;
        World.finishProgram();
        View.drawField();
        won = World.isWon();
        if (curQuest.engine === "lampu") await sleep(delay());
      } while (!mine.halt && ctx === mine && World.nextScenario());
    } catch (error) {
      if (ctx !== mine) return;
      mine.halt = true;
      View.message("Program tidak dapat dijalankan. Periksa susunan blok dan coba ulangi.", "er");
      console.error(error);
    }

    if (ctx !== mine || (mine.halt && !running)) return;
    Petani.ActivityView.stopAudio();
    View.drawField();
    won = won || World.isWon();
    running = false;
    Editor.setLocked(false);
    View.setRunning(false);

    const failure = World.failure();
    if (failure) {
      mine.halt = true;
      View.message("⚠️ " + failure, "er");
      return;
    }

    if (won) {
      mine.halt = true;
      const q = curQuest, lv = curLevel, nextLv = q.levels[lv.index + 1];

      if (lv.isExample) {
        View.message("Contoh berhasil dijalankan! Sekarang coba susun kodemu sendiri di Level 1.", "ok");
        View.showNext(!!nextLv);
      } else {
        const blocksUsed = Editor.getBlockCount();
        const starsEarned = calculateStars(lv, blocksUsed);
        Progress.recordCompletion(lv.id, starsEarned, blocksUsed);
        renderSelector();
        const fb = successMessage(q, lv, starsEarned, blocksUsed);
        View.message(nextLv ? fb : `${fb} Kamu menyelesaikan semua level di ${q.title}! ${q.icon}`, "ok");
        View.showNext(kabiruState.mode === "level" ? false : !!nextLv);

        if (hasKabiruSdk()) {
          const payload = computeKabiruPayload();
          try {
            if (typeof window.Kabiru.submitScore === "function") {
              window.Kabiru.submitScore(Math.round((payload.rawScore / payload.rawMax) * 100));
            }
          } catch {}
          if (kabiruState.mode === "level") {
            submitToKabiru({ rawScore: starsEarned, rawMax: 5, unit: "bintang" });
          } else if (kabiruState.mode === "quest") {
            const qs = Progress.summary(q);
            if (qs.done === qs.total) submitToKabiru(payload);
          }
        }
      }
    } else if (!mine.halt) {
      View.message(World.incomplete(), "er");
    }
  }

  // ===== EVENT LISTENER =====
  $("#btn-back-to-selector").onclick = () => openSideQuestSelector({ quest: curQuest && curQuest.id });
  $("#btn-back-quests").onclick = () => goNav(nav.jenjang, null);

  // Run / Reset / Next in Gameplay
  $("#run").onclick = runProgram;
  $("#rst").onclick = reset;
  $("#nx").onclick = () => {
    const nextLv = curQuest.levels[curLevel.index + 1];
    if (nextLv) openGameLevel(nextLv.id); else openSideQuestSelector({ quest: curQuest.id });
  };
  $("#clr").onclick = () => {
    Editor.clear();
    updateLiveBlockCounter();
  };
  $("#btn-learn").onclick = toggleLearn;
  $("#btn-hint").onclick = nextHint;
  $$(".mobile-tabs button").forEach((b) => { b.onclick = () => setTab(b.dataset.tab); });
  $("#btn-star-info").onclick = openStarInfo;
  $("#star-modal-close").onclick = closeStarInfo;
  $("#star-modal").onclick = (e) => { if (e.target.id === "star-modal") closeStarInfo(); };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeStarInfo(); });

  // Level Selector Action Buttons
  $("#btn-toggle-unlock").onclick = () => {
    Progress.setUnlockedAll(!Progress.unlockedAll);
    renderSelector();
    showToast(Progress.unlockedAll ? "🔓 Semua level sekarang terbuka!" : "🔒 Mode kunci bertahap aktif kembali.");
  };

  $("#btn-reset-progress").onclick = () => {
    if (confirm("Apakah kamu yakin ingin mereset seluruh progres bermain dan bintang?")) {
      Progress.reset();
      renderSelector();
      showToast("Progres dan bintang berhasil di-reset ke awal.");
    }
  };

  const kabiruSubmitBtn = $("#btn-kabiru-submit");
  if (kabiruSubmitBtn) kabiruSubmitBtn.onclick = () => submitToKabiru();
  const kabiruSubmitGameBtn = $("#btn-kabiru-submit-game");
  if (kabiruSubmitGameBtn) kabiruSubmitGameBtn.onclick = () => submitToKabiru();

  // URL Hash routing: #jenjang=<id> | #quest=<id> | #level=<quest>:<level>   (#level=<angka> = tautan lama Petani Blok)
  function handleRoute() {
    const hash = location.hash;
    let m;
    if ((m = /^#level=(.+)$/.exec(hash))) {
      let id = decodeURIComponent(m[1]);
      if (/^\d+$/.test(id)) id = "petani:" + (+id === 0 ? "contoh" : id);
      if (Config.levelById(id)) return openGameLevel(id);
    } else if ((m = /^#quest=(.+)$/.exec(hash)) && Config.questById(m[1])) {
      return openSideQuestSelector({ quest: m[1] });
    } else if ((m = /^#jenjang=(.+)$/.exec(hash)) && jenjangOf(m[1])) {
      return openSideQuestSelector({ jenjang: m[1] });
    }
    openSideQuestSelector(); // default: pemilih jenjang
  }

  window.addEventListener("hashchange", handleRoute);

  // ===== INITIALIZATION =====
  Progress.load();
  const lastLv = Progress.lastLevel && Config.levelById(Progress.lastLevel);
  nav.jenjang = (lastLv && Config.questById(lastLv.questId).jenjang) || Progress.lastJenjang || Config.JENJANG[0].id;
  if (!jenjangOf(nav.jenjang)) nav.jenjang = Config.JENJANG[0].id;
  Editor.init("#blockly", []);
  Editor.onChange((count) => updateLiveBlockCounter(count));

  if (window.__KABIRU_DEFAULT_CONFIG__ && typeof window.__KABIRU_DEFAULT_CONFIG__ === "object") {
    applyKabiruConfig(window.__KABIRU_DEFAULT_CONFIG__);
  } else {
    handleRoute();
  }

  if (hasKabiruSdk()) {
    syncKabiruUi();
    if (typeof window.Kabiru.onInit === "function") {
      window.Kabiru.onInit((payload) => applyKabiruConfig(payload && payload.config));
    }
    if (typeof window.Kabiru.onConfigUpdate === "function") {
      window.Kabiru.onConfigUpdate((payload) => applyKabiruConfig(payload && payload.config));
    }
  }
})();

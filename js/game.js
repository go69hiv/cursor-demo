(() => {
  const W = 960;
  const H = 540;
  const T = 48;
  const GRAVITY = 1700;
  const JUMP = -620;
  const MAX_SPEED = 220;
  const GROUND_ACCEL = 1500;
  const AIR_ACCEL = 980;
  const FRICTION = 1400;

  const canvas = document.getElementById("view");
  const ctx = canvas.getContext("2d");
  if (!canvas || !ctx) return;
  const titleEl = document.getElementById("title");
  const winEl = document.getElementById("win");
  const winCard = document.getElementById("win-card");
  const winText = document.getElementById("win-text");
  const bloomsEl = document.getElementById("blooms");
  const soundBtn = document.getElementById("sound");
  const toastEl = document.getElementById("toast");

  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reduceMotion = motionQuery.matches;
  motionQuery.addEventListener("change", (event) => {
    reduceMotion = event.matches;
  });
  const sway = () => (reduceMotion ? 0 : 1);

  const held = new Set();
  const touchHeld = { left: false, right: false };
  let state = "title";
  let soundOn = true;
  let audioCtx = null;
  let time = 0;
  let cameraX = 0;
  let walkPhase = 0;
  let keyAngle = 0;
  let toastTimer = 0;
  let winTimers = [];

  const player = {
    x: 80,
    y: 0,
    w: 40,
    h: 46,
    vx: 0,
    vy: 0,
    facing: 1,
    onGround: false,
    coyote: 0,
    jumpBuffer: 0,
    squash: 0,
  };

  function shelf(tx, ty, tw, kind, thick = false) {
    return {
      x: tx * T,
      y: ty * T,
      w: tw * T,
      h: thick ? 160 : 24,
      kind,
    };
  }

  // Most gaps are one or two tiles. A few shelves meet at an edge and step by one tile.
  const platforms = [
    shelf(0, 10, 13, "soil", true),
    shelf(15, 10, 5, "brass", true),
    shelf(21, 9, 3, "leaf"),
    shelf(25, 8, 3, "leaf"),
    shelf(30, 8, 4, "gear"),
    shelf(36, 9, 3, "leaf"),
    shelf(39, 10, 8, "soil", true),
    shelf(49, 10, 5, "brass", true),
    shelf(56, 9, 3, "gear"),
    shelf(61, 8, 4, "leaf"),
    shelf(67, 9, 3, "gear"),
    shelf(70, 10, 8, "soil", true),
    shelf(80, 9, 4, "brass"),
    shelf(85, 10, 14, "soil", true),
  ];

  const WORLD_W = platforms.reduce((max, plat) => Math.max(max, plat.x + plat.w), 0);
  const KILL_Y = Math.max(...platforms.map((plat) => plat.y)) + 180;

  function hash(n) {
    let a = n | 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const props = [];
  platforms.forEach((p, i) => {
    const count = p.kind === "soil" ? Math.max(2, Math.floor(p.w / 78)) : 1;
    for (let k = 0; k < count; k++) {
      const rand = hash(i * 97 + k * 13 + 4);
      props.push({
        x: p.x + 24 + rand() * (p.w - 48),
        y: p.y,
        scale: 0.75 + rand() * 0.55,
        phase: rand() * Math.PI * 2,
        petal: rand() > 0.55 ? "#e36a58" : rand() > 0.3 ? "#f0d38a" : "#f4efe4",
        kind: rand() > 0.35 ? "flower" : "tuft",
      });
    }
  });

  const vineSeeds = [180, 520, 980, 1400, 1900, 2500, 3100, 3700, 4300];

  function makeBlooms() {
    const spots = [
      [0, 0.36, 36],
      [0, 0.48, 40],
      [0, 0.74, 34],
      [1, 0.45, 42],
      [2, 0.5, 40],
      [3, 0.55, 86],
      [4, 0.5, 40],
      [6, 0.35, 36],
      [6, 0.72, 44],
      [8, 0.5, 40],
      [9, 0.62, 82],
      [11, 0.4, 38],
      [12, 0.5, 42],
      [13, 0.28, 36],
      [13, 0.62, 48],
    ];
    return spots.flatMap(([index, along, lift], n) => {
      const p = platforms[index];
      if (!p) return [];
      return [{
        x: p.x + p.w * along,
        y: p.y - lift,
        got: false,
        phase: n * 0.7,
      }];
    });
  }

  let blooms = makeBlooms();
  const particles = [];

  const goalShelf = platforms[platforms.length - 1];
  const goal = {
    x: goalShelf.x + goalShelf.w - 230,
    y: goalShelf.y - 128,
    w: 78,
    h: 128,
  };

  // Opening shelves stay clear. Each creature moves differently, and they
  // show up one stretch at a time: pace, swing, drift, snap, hop, then chase.
  const sting = {
    mite: "A mite turned you back",
    pendulum: "The pendulum brushed you back",
    moth: "A moth fluttered you back",
    hopper: "A hopper sprang you back",
    snap: "The blossom snapped shut",
    scout: "A scout hurried you back",
  };

  function makeEnemies() {
    const miteShelf = platforms[6];
    const swingLeft = platforms[7];
    const swingRight = platforms[8];
    const mothRight = platforms[9];
    const snapShelf = platforms[10];
    const hopShelf = platforms[11];
    const scoutShelf = platforms[13];
    const miteW = 36;
    const miteH = 28;
    const hopW = 34;
    const hopH = 30;
    const scoutW = 40;
    const scoutH = 26;
    return [
      {
        kind: "mite",
        x: miteShelf.x + 130,
        y: miteShelf.y - miteH,
        w: miteW,
        h: miteH,
        dir: 1,
        speed: 68,
        minX: miteShelf.x + 124,
        maxX: miteShelf.x + miteShelf.w - miteW - 20,
        phase: 0.4,
      },
      {
        kind: "pendulum",
        ax: (swingLeft.x + swingLeft.w + swingRight.x) / 2,
        ay: swingRight.y - 252,
        len: 150,
        amp: 1,
        rate: 1.15,
        phase: 0.4,
        w: 30,
        h: 30,
        x: swingLeft.x,
        y: swingRight.y - 80,
        theta: 0,
      },
      {
        kind: "moth",
        x: swingRight.x - 24,
        y: mothRight.y - 96,
        w: 42,
        h: 22,
        dir: 1,
        speed: 50,
        minX: swingRight.x - 24,
        maxX: swingRight.x + swingRight.w + 28,
        baseY: mothRight.y - 84,
        amp: 18,
        bob: 2.2,
        phase: 0.4,
      },
      {
        kind: "snap",
        x: snapShelf.x + snapShelf.w - 40,
        y: snapShelf.y - 40,
        w: 34,
        h: 40,
        open: 1.65,
        warn: 0.42,
        shut: 0.62,
        phase: 0.55,
      },
      {
        kind: "hopper",
        x: hopShelf.x + 204,
        y: hopShelf.y - hopH,
        w: hopW,
        h: hopH,
        dir: 1,
        minX: hopShelf.x + 204,
        maxX: hopShelf.x + 268,
        landX: hopShelf.x + 204,
        hopDist: 64,
        hopH: 86,
        ground: hopShelf.y,
        wait: 0.95,
        air: 0.52,
        timer: 0.2,
      },
      {
        kind: "scout",
        x: scoutShelf.x + 240,
        y: scoutShelf.y - scoutH,
        w: scoutW,
        h: scoutH,
        dir: -1,
        vx: 0,
        minX: scoutShelf.x + 120,
        maxX: scoutShelf.x + 350,
        homeX: scoutShelf.x + 240,
        accel: 520,
        maxSpeed: 120,
        alert: 0,
        phase: 1.1,
      },
    ];
  }

  const enemies = makeEnemies();

  function pingpong(enemy, dt) {
    enemy.x += enemy.dir * enemy.speed * dt;
    if (enemy.x <= enemy.minX) {
      enemy.x = enemy.minX;
      enemy.dir = 1;
    } else if (enemy.x >= enemy.maxX) {
      enemy.x = enemy.maxX;
      enemy.dir = -1;
    }
  }

  function updatePendulum(enemy) {
    enemy.theta = Math.sin(time * enemy.rate + enemy.phase) * enemy.amp;
    const cx = enemy.ax + Math.sin(enemy.theta) * enemy.len;
    const cy = enemy.ay + Math.cos(enemy.theta) * enemy.len;
    enemy.x = cx - enemy.w / 2;
    enemy.y = cy - enemy.h / 2;
  }

  function updateMoth(enemy, dt) {
    pingpong(enemy, dt);
    const cy = enemy.baseY + Math.sin(time * enemy.bob + enemy.phase) * enemy.amp;
    enemy.y = cy - enemy.h / 2;
  }

  function updateHopper(enemy, dt) {
    const wasAir = enemy.timer >= enemy.wait;
    enemy.timer += dt;
    if (enemy.timer >= enemy.wait + enemy.air) {
      enemy.timer -= enemy.wait + enemy.air;
      enemy.landX += enemy.dir * enemy.hopDist;
      const ahead = enemy.landX + enemy.dir * enemy.hopDist;
      if (ahead < enemy.minX || ahead > enemy.maxX) enemy.dir *= -1;
    }
    if (enemy.timer < enemy.wait) {
      enemy.x = enemy.landX;
      enemy.y = enemy.ground - enemy.h;
      if (wasAir && !reduceMotion) {
        burst(enemy.x + enemy.w / 2, enemy.ground, ["#c4a36a", "#efe2c4"], 4);
      }
      return;
    }
    const u = (enemy.timer - enemy.wait) / enemy.air;
    enemy.x = enemy.landX + enemy.dir * enemy.hopDist * u;
    enemy.y = enemy.ground - enemy.h - Math.sin(u * Math.PI) * enemy.hopH;
  }

  function updateScout(enemy, dt) {
    const feet = enemy.y + enemy.h;
    const dx = player.x + player.w / 2 - (enemy.x + enemy.w / 2);
    const see = state === "play"
      && Math.abs(player.y + player.h - feet) < 18
      && Math.abs(dx) < 220;
    if (see) {
      enemy.dir = Math.sign(dx) || enemy.dir;
      enemy.vx += enemy.dir * enemy.accel * dt;
      enemy.alert = 1;
    } else {
      enemy.alert = Math.max(0, enemy.alert - dt * 2);
      const homeDx = enemy.homeX - enemy.x;
      if (Math.abs(homeDx) > 6) {
        const homeDir = Math.sign(homeDx);
        enemy.vx += homeDir * enemy.accel * 0.4 * dt;
        enemy.dir = homeDir;
      } else {
        enemy.vx -= enemy.vx * Math.min(1, dt * 4);
      }
    }
    enemy.vx = clamp(enemy.vx, -enemy.maxSpeed, enemy.maxSpeed);
    enemy.x += enemy.vx * dt;
    if (enemy.x < enemy.minX) {
      enemy.x = enemy.minX;
      enemy.vx = Math.abs(enemy.vx) * 0.25;
    } else if (enemy.x > enemy.maxX) {
      enemy.x = enemy.maxX;
      enemy.vx = -Math.abs(enemy.vx) * 0.25;
    }
    enemy.phase += dt * 6;
  }

  function updateEnemies(dt) {
    for (const enemy of enemies) {
      if (enemy.kind === "mite") {
        pingpong(enemy, dt);
        enemy.phase += dt * 7;
      } else if (enemy.kind === "pendulum") updatePendulum(enemy);
      else if (enemy.kind === "moth") updateMoth(enemy, dt);
      else if (enemy.kind === "hopper") updateHopper(enemy, dt);
      else if (enemy.kind === "scout") updateScout(enemy, dt);
    }
  }

  function snapStage(enemy) {
    const span = enemy.open + enemy.warn + enemy.shut;
    let t = (time + enemy.phase) % span;
    if (t < 0) t += span;
    if (t < enemy.open) return "open";
    if (t < enemy.open + enemy.warn) return "warn";
    return "shut";
  }

  function threatens(enemy) {
    return enemy.kind !== "snap" || snapStage(enemy) === "shut";
  }

  function placePlayer(x, y) {
    player.x = x;
    player.y = y;
    player.vx = 0;
    player.vy = 0;
    player.onGround = true;
    player.coyote = 0.12;
    player.jumpBuffer = 0;
    player.squash = 0;
  }

  placePlayer(78, platforms[0].y - player.h);

  function overlaps(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function failSound() {
    soundOn = false;
    soundBtn.textContent = "Sound off";
    soundBtn.setAttribute("aria-pressed", "false");
  }

  function resumeAudio() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        failSound();
        return;
      }
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => failSound());
    } catch (err) {
      failSound();
    }
  }

  function tone(freq, dur, type, gain) {
    if (!soundOn || !(gain > 0)) return;
    resumeAudio();
    if (!audioCtx || !soundOn) return;
    try {
      const osc = audioCtx.createOscillator();
      const amp = audioCtx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      amp.gain.setValueAtTime(gain, audioCtx.currentTime);
      amp.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      osc.connect(amp);
      amp.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + dur);
    } catch (err) {
      failSound();
    }
  }

  function clearWinTimers() {
    for (const id of winTimers) clearTimeout(id);
    winTimers = [];
  }

  function toggleSound() {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? "Sound on" : "Sound off";
    soundBtn.setAttribute("aria-pressed", String(soundOn));
    if (!soundOn) {
      clearWinTimers();
      if (audioCtx && audioCtx.state === "running") audioCtx.suspend().catch(() => {});
      return;
    }
    resumeAudio();
    tone(560, 0.09, "sine", 0.04);
  }

  function toast(message) {
    toastEl.textContent = "";
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove("show");
      toastEl.textContent = "";
    }, 1100);
  }

  function updateHud() {
    const found = blooms.filter((b) => b.got).length;
    bloomsEl.textContent = `Bees ${found} / ${blooms.length}`;
    return found;
  }

  function burst(x, y, colors, count) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 30 + Math.random() * 130;
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 30,
        life: 0.45 + Math.random() * 0.4,
        age: 0,
        size: 2 + Math.random() * 3,
        color: colors[i % colors.length],
      });
    }
    if (particles.length > 120) particles.splice(0, particles.length - 120);
  }

  function axis() {
    const left = held.has("ArrowLeft") || held.has("a") || touchHeld.left;
    const right = held.has("ArrowRight") || held.has("d") || touchHeld.right;
    if (left === right) return 0;
    return right ? 1 : -1;
  }

  function focusPlay() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    canvas.focus({ preventScroll: true });
  }

  function start() {
    if (state !== "title") return;
    state = "play";
    titleEl.hidden = true;
    focusPlay();
    resumeAudio();
  }

  function restart() {
    clearWinTimers();
    placePlayer(78, platforms[0].y - player.h);
    player.facing = 1;
    blooms = makeBlooms();
    particles.length = 0;
    cameraX = 0;
    state = "play";
    titleEl.hidden = true;
    winEl.hidden = true;
    updateHud();
    focusPlay();
  }

  function onControl(event) {
    return event.target instanceof Element && !!event.target.closest("button, a, input, textarea, select");
  }

  function letter(event) {
    return typeof event.key === "string" && event.key.length === 1 ? event.key.toLowerCase() : "";
  }

  function onKeyDown(event) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const code = event.code;
    const key = letter(event);
    const onUi = onControl(event);

    if (key === "m") {
      if (event.repeat || onUi) return;
      event.preventDefault();
      toggleSound();
      return;
    }

    if (state === "title") {
      const card = event.target instanceof Element ? event.target.closest(".card") : null;
      const cardScrolls = card && card.scrollHeight > card.clientHeight + 1;
      if (!event.repeat && !onUi && !cardScrolls && (code === "Space" || code === "Enter")) {
        event.preventDefault();
        start();
      }
      return;
    }

    if (key === "r" && !event.repeat) {
      event.preventDefault();
      restart();
      return;
    }

    if (state === "won") {
      if (!event.repeat && !onUi && (code === "Space" || code === "Enter")) {
        event.preventDefault();
        restart();
      }
      return;
    }

    const move = code === "ArrowLeft" || code === "ArrowRight" || code === "ArrowUp" || code === "ArrowDown"
      || code === "Space" || key === "a" || key === "d" || key === "w";
    if (move && !onUi) event.preventDefault();
    if (event.repeat || onUi) return;
    if (key === "a" || key === "d" || key === "w") held.add(key);
    else if (code === "ArrowLeft" || code === "ArrowRight" || code === "ArrowUp" || code === "Space") held.add(code);
    if (code === "Space" || code === "ArrowUp" || key === "w") {
      player.jumpBuffer = 0.14;
      resumeAudio();
    }
  }

  function onKeyUp(event) {
    const key = letter(event);
    if (key === "a" || key === "d" || key === "w") held.delete(key);
    held.delete(event.code);
  }

  function bindHold(el, setDown) {
    let down = false;
    const release = () => {
      if (!down) return;
      down = false;
      setDown(false);
    };
    el.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      down = true;
      setDown(true);
      el.setPointerCapture(event.pointerId);
    });
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", release);
  }

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", () => {
    held.clear();
    touchHeld.left = false;
    touchHeld.right = false;
  });
  document.getElementById("begin").addEventListener("click", start);
  document.getElementById("again").addEventListener("click", restart);
  soundBtn.addEventListener("click", toggleSound);
  bindHold(document.getElementById("touch-left"), (down) => {
    touchHeld.left = down;
  });
  bindHold(document.getElementById("touch-right"), (down) => {
    touchHeld.right = down;
  });
  document.getElementById("touch-jump").addEventListener("pointerdown", (event) => {
    event.preventDefault();
    if (state !== "play") return;
    player.jumpBuffer = 0.14;
    resumeAudio();
  });
  document.getElementById("touch-restart").addEventListener("click", () => {
    if (state === "title") return;
    restart();
  });

  function update(dt) {
    time += dt;
    const moving = state === "play" ? axis() : 0;
    const accel = player.onGround ? GROUND_ACCEL : AIR_ACCEL;
    if (moving !== 0) {
      player.vx += moving * accel * dt;
      player.facing = moving;
    } else if (player.onGround) {
      const step = FRICTION * dt;
      if (Math.abs(player.vx) <= step) player.vx = 0;
      else player.vx -= Math.sign(player.vx) * step;
    }
    if (state === "won") player.vx *= Math.max(0, 1 - dt * 4);
    player.vx = clamp(player.vx, -MAX_SPEED, MAX_SPEED);
    player.vy = Math.min(player.vy + GRAVITY * dt, 860);

    if (player.jumpBuffer > 0) player.jumpBuffer -= dt;
    if (state === "play" && player.jumpBuffer > 0 && (player.onGround || player.coyote > 0)) {
      player.vy = JUMP;
      player.onGround = false;
      player.coyote = 0;
      player.jumpBuffer = 0;
      player.squash = 0.16;
      tone(470, 0.09, "sine", 0.045);
    }

    const prevX = player.x;
    player.x += player.vx * dt;
    for (const plat of platforms) {
      if (!overlaps(player, plat)) continue;
      if (prevX + player.w <= plat.x + 0.5) {
        player.x = plat.x - player.w;
        player.vx = 0;
      } else if (prevX >= plat.x + plat.w - 0.5) {
        player.x = plat.x + plat.w;
        player.vx = 0;
      }
    }
    player.x = clamp(player.x, 0, WORLD_W - player.w);

    const prevY = player.y;
    player.y += player.vy * dt;
    player.onGround = false;
    for (const plat of platforms) {
      if (!overlaps(player, plat)) continue;
      const feetWereAbove = prevY + player.h <= plat.y + 0.5;
      const headWasBelow = prevY >= plat.y + plat.h - 0.5;
      if (player.vy >= 0 && feetWereAbove) {
        if (player.vy > 280 && !reduceMotion) {
          player.squash = -0.18;
          burst(player.x + player.w / 2, plat.y, ["#c4a36a", "#efe2c4"], 6);
        } else if (player.vy > 280) {
          player.squash = -0.18;
        }
        player.y = plat.y - player.h;
        player.vy = 0;
        player.onGround = true;
      } else if (player.vy < 0 && headWasBelow) {
        player.y = plat.y + plat.h;
        player.vy = 0;
      }
    }
    pushOut();

    updateEnemies(dt);

    if (player.y > KILL_Y && state === "play") {
      const fallX = player.x + player.w / 2;
      const fallY = player.y + player.h;
      restart();
      burst(fallX, fallY, ["#e6c27a", "#f6e7c4"], 10);
      tone(180, 0.12, "triangle", 0.04);
      toast("Back to the start");
      return;
    }

    if (state === "play") {
      for (const enemy of enemies) {
        if (!threatens(enemy) || !overlaps(player, enemy)) continue;
        const hitX = player.x + player.w / 2;
        const hitY = player.y + player.h * 0.45;
        restart();
        burst(hitX, hitY, ["#e6c27a", "#e36a58", "#f6e7c4"], 12);
        tone(150, 0.14, "triangle", 0.05);
        toast(sting[enemy.kind]);
        return;
      }
    }

    if (player.onGround) player.coyote = 0.12;
    else player.coyote = Math.max(0, player.coyote - dt);

    player.squash += (0 - player.squash) * Math.min(1, dt * 8);
    if (player.onGround && !reduceMotion) walkPhase += dt * (5 + Math.abs(player.vx) / 22);
    if (!reduceMotion) keyAngle += dt * (1.1 + Math.abs(player.vx) / 38);

    if (!reduceMotion && player.onGround && Math.abs(player.vx) > 50 && Math.random() < dt * 16) {
      particles.push({
        x: player.x + player.w / 2 - player.facing * 8,
        y: player.y + player.h,
        vx: -player.facing * 20,
        vy: -16,
        life: 0.35,
        age: 0,
        size: 3,
        color: "rgba(90, 68, 40, 0.45)",
      });
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const speck = particles[i];
      speck.age += dt;
      speck.vy += 500 * dt;
      speck.x += speck.vx * dt;
      speck.y += speck.vy * dt;
      if (speck.age >= speck.life) particles.splice(i, 1);
    }

    if (state === "play") {
      const cx = player.x + player.w / 2;
      const cy = player.y + player.h * 0.45;
      for (const bloom of blooms) {
        if (bloom.got) continue;
        const dx = cx - bloom.x;
        const dy = cy - bloom.y;
        if (dx * dx + dy * dy < 34 * 34) {
          bloom.got = true;
          burst(bloom.x, bloom.y, ["#f0d38a", "#1c1916", "#f4efe4"], 16);
          tone(660, 0.07, "sine", 0.04);
          tone(880, 0.12, "triangle", 0.03);
          updateHud();
        }
      }
      if (overlaps(player, goal)) {
        state = "won";
        const found = updateHud();
        winText.textContent = found === blooms.length
          ? `All ${blooms.length} bees came along, and the music box answered.`
          : `You gathered ${found} of ${blooms.length} bees. The music box plays either way.`;
        winEl.hidden = false;
        winCard.focus({ preventScroll: true });
        tone(523, 0.14, "triangle", 0.05);
        clearWinTimers();
        winTimers = [
          setTimeout(() => tone(659, 0.16, "triangle", 0.045), 120),
          setTimeout(() => tone(784, 0.28, "sine", 0.04), 240),
        ];
        burst(goal.x + goal.w / 2, goal.y + 20, ["#f0d7a2", "#e36a58", "#f4efe4"], 28);
      }
    }

    if (!reduceMotion && state !== "title" && Math.random() < dt * 1.4) {
      particles.push({
        x: goal.x + 30 + Math.random() * 20,
        y: goal.y + 36,
        vx: -10 + Math.random() * 20,
        vy: -40 - Math.random() * 30,
        life: 1.1,
        age: 0,
        size: 2.5,
        color: "rgba(255, 236, 190, 0.85)",
      });
    }

    const look = state === "title" ? 0 : player.facing * 56;
    const target = clamp(player.x + player.w / 2 - W / 2 + look, 0, Math.max(0, WORLD_W - W));
    if (reduceMotion) cameraX = target;
    else cameraX += (target - cameraX) * Math.min(1, dt * 3.2);
    window.__garden = {
      x: player.x,
      y: player.y,
      vx: player.vx,
      vy: player.vy,
      state,
      onGround: player.onGround,
      got: blooms.filter((bloom) => bloom.got).length,
      time,
      enemies: enemies.map((enemy) => ({
        kind: enemy.kind,
        x: enemy.x,
        y: enemy.y,
        w: enemy.w,
        h: enemy.h,
        dir: enemy.dir || 0,
        threat: threatens(enemy),
      })),
    };
  }

  function pushOut() {
    for (let pass = 0; pass < 4; pass++) {
      let hit = false;
      for (const plat of platforms) {
        if (!overlaps(player, plat)) continue;
        const left = player.x + player.w - plat.x;
        const right = plat.x + plat.w - player.x;
        const top = player.y + player.h - plat.y;
        const bottom = plat.y + plat.h - player.y;
        const minPen = Math.min(left, right, top, bottom);
        if (minPen === top) {
          player.y -= top;
          if (player.vy > 0) player.vy = 0;
          player.onGround = true;
        } else if (minPen === bottom) {
          player.y += bottom;
          if (player.vy < 0) player.vy = 0;
        } else if (minPen === left) {
          player.x -= left;
          if (player.vx > 0) player.vx = 0;
        } else {
          player.x += right;
          if (player.vx < 0) player.vx = 0;
        }
        hit = true;
      }
      if (!hit) break;
    }
  }

  function roundRect(x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function gearPath(radius, teeth) {
    ctx.beginPath();
    const steps = teeth * 2;
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 === 0 ? radius : radius * 0.78;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function drawGear(x, y, radius, teeth, rotation, color, hole) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.fillStyle = color;
    gearPath(radius, teeth);
    ctx.fill();
    ctx.fillStyle = hole;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawFlower(x, y, scale, petal, phase) {
    ctx.save();
    ctx.translate(x, y + Math.sin(time * 1.6 + phase) * 1.6 * sway());
    ctx.scale(scale, scale);
    ctx.fillStyle = "#2c241c";
    ctx.fillRect(-1, 0, 2, 10);
    for (let i = 0; i < 5; i++) {
      ctx.rotate((Math.PI * 2) / 5);
      ctx.fillStyle = petal;
      ctx.beginPath();
      ctx.ellipse(0, -7, 3.1, 5.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#e6c27a";
    ctx.beginPath();
    ctx.arc(0, 0, 2.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawBackground() {
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#14383f");
    sky.addColorStop(0.42, "#3f7d76");
    sky.addColorStop(0.72, "#e7b56a");
    sky.addColorStop(1, "#f3d7a4");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    const sun = ctx.createRadialGradient(W * 0.78, 150, 10, W * 0.78, 160, 180);
    sun.addColorStop(0, "rgba(255, 236, 196, 0.95)");
    sun.addColorStop(1, "rgba(255, 236, 196, 0)");
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(-cameraX * 0.12, 0);
    for (let i = 0; i < 6; i++) {
      const x = 200 + i * 820;
      const gearSpin = reduceMotion ? 0 : time * 0.08 * (i % 2 ? 1 : -1);
      drawGear(x, 150 + (i % 2) * 40, 70 + (i % 3) * 16, 10, gearSpin, "rgba(90, 58, 28, 0.16)", "rgba(243, 215, 164, 0.15)");
      ctx.strokeStyle = "rgba(255, 248, 234, 0.18)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x - 180, 210, 34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - 180, 210);
      const hand = reduceMotion ? i : time * 0.2 + i;
      ctx.lineTo(x - 180 + Math.cos(hand) * 16, 210 + Math.sin(hand) * 16);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.translate(-cameraX * 0.22, 0);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 7;
    const span = 300;
    const first = Math.floor((cameraX * 0.22) / span) - 1;
    for (let i = first; i < first + 8; i++) {
      const x = i * span;
      ctx.beginPath();
      ctx.moveTo(x, H);
      ctx.lineTo(x, 210);
      ctx.quadraticCurveTo(x + span / 2, 36, x + span, 210);
      ctx.lineTo(x + span, H);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.translate(-cameraX * 0.4, 20);
    ctx.fillStyle = "#1c4a3c";
    ctx.beginPath();
    ctx.moveTo(-200, H);
    for (let x = -200; x < WORLD_W * 0.5; x += 28) {
      ctx.lineTo(x, 390 + Math.sin(x * 0.01) * 26 + Math.sin(x * 0.004) * 18);
    }
    ctx.lineTo(WORLD_W, H);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(-cameraX * 0.55, 0);
    ctx.strokeStyle = "#163c30";
    ctx.lineWidth = 3;
    for (const seed of vineSeeds) {
      if (seed < cameraX * 0.55 - 80 || seed > cameraX * 0.55 + W + 80) continue;
      ctx.beginPath();
      ctx.moveTo(seed, -10);
      for (let y = 0; y <= 320; y += 16) {
        const x = seed + Math.sin(y * 0.03 + seed + time * sway()) * 12 * sway();
        ctx.lineTo(x, y);
      }
      ctx.stroke();
      for (let y = 30; y <= 260; y += 48) {
        const x = seed + Math.sin(y * 0.03 + seed + time * sway()) * 12 * sway();
        ctx.fillStyle = "#1f5a40";
        ctx.beginPath();
        ctx.ellipse(x + 8, y, 9, 4, 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawPlatform(plat) {
    if (plat.kind === "soil") {
      ctx.fillStyle = "#3a2a22";
      ctx.fillRect(plat.x, plat.y + 16, plat.w, plat.h);
      ctx.fillStyle = "#2f6b45";
      ctx.beginPath();
      ctx.moveTo(plat.x, plat.y + 18);
      for (let x = 0; x <= plat.w; x += 12) {
        ctx.lineTo(plat.x + x, plat.y + Math.sin((plat.x + x) * 0.08) * 3);
      }
      ctx.lineTo(plat.x + plat.w, plat.y + 28);
      ctx.lineTo(plat.x, plat.y + 28);
      ctx.fill();
      ctx.fillStyle = "#4e9a62";
      for (let x = 8; x < plat.w; x += 14) {
        ctx.fillRect(plat.x + x, plat.y - 6 - (x % 28 === 8 ? 3 : 0), 2, 8);
      }
      ctx.fillStyle = "#d7a441";
      ctx.fillRect(plat.x, plat.y + 18, 8, 8);
      ctx.fillRect(plat.x + plat.w - 8, plat.y + 18, 8, 8);
      return;
    }

    if (plat.kind === "leaf") {
      const grad = ctx.createLinearGradient(plat.x, plat.y, plat.x, plat.y + plat.h);
      grad.addColorStop(0, "#8fce7a");
      grad.addColorStop(1, "#2f7a49");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(plat.x + plat.w / 2, plat.y + plat.h / 2, Math.max(8, plat.w / 2 - 2), plat.h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 248, 220, 0.45)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(plat.x + 10, plat.y + 12);
      ctx.quadraticCurveTo(plat.x + plat.w / 2, plat.y + 4, plat.x + plat.w - 10, plat.y + 12);
      ctx.stroke();
      return;
    }

    if (plat.kind === "gear") {
      drawGear(plat.x + plat.w / 2, plat.y + 28, Math.min(34, plat.w * 0.28), 8, reduceMotion ? 0 : time * 0.4, "#c9842f", "#6d4a22");
      const metal = ctx.createLinearGradient(plat.x, plat.y, plat.x, plat.y + plat.h);
      metal.addColorStop(0, "#f0d7a2");
      metal.addColorStop(1, "#a8752e");
      ctx.fillStyle = metal;
      roundRect(plat.x, plat.y, plat.w, plat.h, 6);
      ctx.fill();
      return;
    }

    if (plat.h > 40) {
      ctx.fillStyle = "#6d4a22";
      ctx.fillRect(plat.x, plat.y + 24, plat.w, plat.h);
    }
    const metal = ctx.createLinearGradient(plat.x, plat.y, plat.x, plat.y + 36);
    metal.addColorStop(0, "#f3e0b4");
    metal.addColorStop(0.45, "#d7a441");
    metal.addColorStop(1, "#8a6230");
    ctx.fillStyle = metal;
    roundRect(plat.x, plat.y, plat.w, 32, 7);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 248, 230, 0.35)";
    ctx.fillRect(plat.x + 8, plat.y + 4, plat.w - 16, 3);
    ctx.fillStyle = "#6d4a22";
    for (let x = 16; x < plat.w - 8; x += 22) {
      ctx.beginPath();
      ctx.arc(plat.x + x, plat.y + 16, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawBloom(bloom) {
    if (bloom.got) return;
    const bob = Math.sin(time * 2.2 + bloom.phase) * 5 * sway();
    const flap = reduceMotion ? 0.45 : 0.35 + Math.abs(Math.sin(time * 16 + bloom.phase)) * 0.65;
    ctx.save();
    ctx.translate(bloom.x, bloom.y + bob);
    ctx.rotate(Math.sin(time * 1.4 + bloom.phase) * 0.15);

    ctx.fillStyle = "#1c1916";
    ctx.beginPath();
    ctx.ellipse(4, 1, 12, 7.2, 0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f0d38a";
    ctx.beginPath();
    ctx.ellipse(5, 1, 8, 5.4, 0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(5, 1, 8, 5.4, 0.05, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = "#1c1916";
    ctx.fillRect(0, -6, 2.3, 14);
    ctx.fillRect(4.2, -6, 2.3, 14);
    ctx.fillRect(8.2, -6, 2.1, 14);
    ctx.restore();

    ctx.fillStyle = "#2a2118";
    ctx.beginPath();
    ctx.moveTo(14, 1);
    ctx.lineTo(18, 0);
    ctx.lineTo(14, 3);
    ctx.fill();

    ctx.fillStyle = "#2a2118";
    ctx.beginPath();
    ctx.arc(-7, 0, 5.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f7f1e4";
    ctx.beginPath();
    ctx.arc(-6.2, -0.8, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1c1916";
    ctx.beginPath();
    ctx.arc(-5.8, -0.8, 0.85, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "#2a2118";
    ctx.lineWidth = 1.3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-10, -3);
    ctx.quadraticCurveTo(-15, -11, -13, -14);
    ctx.moveTo(-8, -4);
    ctx.quadraticCurveTo(-11, -12, -8, -15);
    ctx.stroke();
    ctx.fillStyle = "#1c1916";
    ctx.beginPath();
    ctx.arc(-13, -14, 1.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-8, -15, 1.15, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255, 248, 230, 0.78)";
    ctx.beginPath();
    ctx.ellipse(-4, -9, 11, 5.4 * flap, -0.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(2, 8, 9, 4 * flap, 0.55, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    ctx.fillStyle = "rgba(60, 40, 20, 0.18)";
    ctx.beginPath();
    ctx.ellipse(bloom.x, bloom.y + 18, 9, 3, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function groundShadow(x, y, rx) {
    ctx.fillStyle = "rgba(28, 18, 12, 0.22)";
    ctx.beginPath();
    ctx.ellipse(x, y, rx, rx * 0.32, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawMite(enemy) {
    const cx = enemy.x + enemy.w / 2;
    const foot = enemy.y + enemy.h;
    groundShadow(cx, foot + 2, 12);
    ctx.save();
    ctx.translate(cx, foot);
    ctx.scale(enemy.dir, 1);
    const step = Math.sin(enemy.phase) * 3;
    ctx.strokeStyle = "#5c4030";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    for (let i = 0; i < 3; i++) {
      const hip = -8 + i * 7;
      ctx.beginPath();
      ctx.moveTo(hip, -10);
      ctx.lineTo(hip + step, -2);
      ctx.stroke();
    }
    const shell = ctx.createLinearGradient(-14, -24, 12, -6);
    shell.addColorStop(0, "#a8752e");
    shell.addColorStop(1, "#f0d7a2");
    ctx.fillStyle = shell;
    ctx.beginPath();
    ctx.ellipse(-1, -14, 13, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#4a3018";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    drawGear(2, -18, 5.5, 6, enemy.phase * 0.5, "#e6c27a", "#6d4a22");
    ctx.fillStyle = "#1c1916";
    ctx.beginPath();
    ctx.arc(10, -15, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f7f1e4";
    ctx.beginPath();
    ctx.arc(10.7, -15.3, 0.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawPendulum(enemy) {
    const cx = enemy.x + enemy.w / 2;
    const cy = enemy.y + enemy.h / 2;
    ctx.strokeStyle = "#6d4a22";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(enemy.ax, enemy.ay);
    ctx.lineTo(cx, cy);
    ctx.stroke();
    const links = 5;
    for (let i = 1; i < links; i++) {
      const t = i / links;
      ctx.fillStyle = i % 2 ? "#d7a441" : "#8a6230";
      ctx.beginPath();
      ctx.arc(enemy.ax + (cx - enemy.ax) * t, enemy.ay + (cy - enemy.ay) * t, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#5c4030";
    ctx.beginPath();
    ctx.arc(enemy.ax, enemy.ay, 4, 0, Math.PI * 2);
    ctx.fill();
    groundShadow(cx, cy + enemy.h * 0.7, 10);
    drawGear(cx, cy, 14, 7, enemy.theta, "#c9842f", "#3a2414");
    ctx.fillStyle = "#f0d7a2";
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawHopper(enemy) {
    const cx = enemy.x + enemy.w / 2;
    const foot = enemy.y + enemy.h;
    const charging = enemy.timer > enemy.wait - 0.22 && enemy.timer < enemy.wait;
    groundShadow(cx, enemy.ground + 2, charging ? 14 : 11);
    ctx.save();
    ctx.translate(cx, foot);
    ctx.scale(enemy.dir, 1);
    if (charging) ctx.scale(1.16, 0.78);
    ctx.strokeStyle = "#d7a441";
    ctx.lineWidth = 2;
    ctx.beginPath();
    const coils = 18;
    for (let i = 0; i <= coils; i++) {
      const t = i / coils;
      const px = Math.sin(t * Math.PI * 4) * 5;
      const py = -2 - t * 12;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.fillStyle = "#1f6a4c";
    ctx.beginPath();
    ctx.ellipse(0, -18, 11, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#8fce7a";
    ctx.beginPath();
    ctx.ellipse(-2, -21, 6, 3.2, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f7f1e4";
    ctx.beginPath();
    ctx.arc(7, -19, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1c1916";
    ctx.beginPath();
    ctx.arc(7.6, -19, 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawMothEnemy(enemy) {
    const cx = enemy.x + enemy.w / 2;
    const cy = enemy.y + enemy.h / 2;
    const flap = reduceMotion ? 0.7 : 0.45 + Math.abs(Math.sin(time * 14 + enemy.phase)) * 0.55;
    groundShadow(cx, cy + 28, 10);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(enemy.dir, 1);
    ctx.fillStyle = "rgba(244, 239, 228, 0.9)";
    ctx.beginPath();
    ctx.ellipse(-6, -1, 16, 9 * flap, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(231, 181, 106, 0.95)";
    ctx.beginPath();
    ctx.ellipse(6, 2, 14, 7 * flap, 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(109, 74, 34, 0.7)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-16, -1);
    ctx.lineTo(-2, 0);
    ctx.moveTo(4, 2);
    ctx.lineTo(16, 3);
    ctx.stroke();
    ctx.fillStyle = "#6d4a22";
    ctx.beginPath();
    ctx.ellipse(0, 0, 7, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f0d7a2";
    ctx.fillRect(-1, -1, 2, 4);
    ctx.strokeStyle = "#2a2118";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(4, -3);
    ctx.quadraticCurveTo(12, -8, 14, -12);
    ctx.moveTo(2, -3);
    ctx.quadraticCurveTo(8, -9, 8, -13);
    ctx.stroke();
    ctx.restore();
  }

  function drawSnap(enemy) {
    const stage = snapStage(enemy);
    const cx = enemy.x + enemy.w / 2;
    const foot = enemy.y + enemy.h;
    groundShadow(cx, foot + 2, 11);
    ctx.save();
    ctx.translate(cx, foot);
    ctx.strokeStyle = "#2c241c";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.lineTo(0, -16);
    ctx.stroke();
    ctx.fillStyle = "#c9842f";
    ctx.beginPath();
    ctx.moveTo(-8, -14);
    ctx.lineTo(0, -20);
    ctx.lineTo(8, -14);
    ctx.lineTo(5, -10);
    ctx.lineTo(-5, -10);
    ctx.closePath();
    ctx.fill();
    if (stage === "shut") {
      ctx.fillStyle = "#8a3a32";
      ctx.beginPath();
      ctx.ellipse(0, -24, 12, 10, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#e7b56a";
      ctx.beginPath();
      ctx.ellipse(0, -24, 7, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#f4efe4";
      ctx.lineWidth = 1.4;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 3.2, -28);
        ctx.lineTo(i * 4.2, -33);
        ctx.stroke();
      }
    } else {
      const shake = stage === "warn" && !reduceMotion ? Math.sin(time * 42) * 1.6 : 0;
      const petal = stage === "warn" ? "#e36a58" : "#f4efe4";
      ctx.translate(shake, 0);
      ctx.fillStyle = "#2f6b45";
      ctx.beginPath();
      ctx.ellipse(0, -22, 5, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 6; i++) {
        const angle = (i / 6) * Math.PI * 2 + time * 0.2;
        ctx.fillStyle = petal;
        ctx.beginPath();
        ctx.ellipse(Math.cos(angle) * 9, -24 + Math.sin(angle) * 7, 4.2, 6.2, angle, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = stage === "warn" ? "#a8752e" : "#e6c27a";
      ctx.beginPath();
      ctx.arc(0, -24, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawScout(enemy) {
    const cx = enemy.x + enemy.w / 2;
    const foot = enemy.y + enemy.h;
    groundShadow(cx, foot + 2, 13);
    ctx.save();
    ctx.translate(cx, foot);
    ctx.scale(enemy.dir || 1, 1);
    const lean = Math.sin(enemy.phase) * Math.min(Math.abs(enemy.vx) / 80, 2);
    ctx.translate(0, lean);
    ctx.fillStyle = "#8a6230";
    ctx.beginPath();
    ctx.moveTo(-16, -6);
    ctx.lineTo(12, -8);
    ctx.lineTo(18, -12);
    ctx.lineTo(10, -16);
    ctx.lineTo(-14, -16);
    ctx.closePath();
    ctx.fill();
    const body = ctx.createLinearGradient(-16, -20, 16, -4);
    body.addColorStop(0, "#f3e0b4");
    body.addColorStop(1, "#c9842f");
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(-14, -10);
    ctx.lineTo(8, -12);
    ctx.lineTo(16, -15);
    ctx.lineTo(6, -20);
    ctx.lineTo(-12, -20);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#5c4030";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-6, -8);
    ctx.lineTo(-8, -1);
    ctx.moveTo(4, -9);
    ctx.lineTo(7, -1);
    ctx.stroke();
    const eye = enemy.alert > 0.2 ? 3.1 : 2.2;
    ctx.fillStyle = enemy.alert > 0.2 ? "#e36a58" : "#1c1916";
    ctx.beginPath();
    ctx.arc(8, -16, eye, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f7f1e4";
    ctx.beginPath();
    ctx.arc(8.8, -16.4, 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawEnemies() {
    for (const enemy of enemies) {
      const left = enemy.kind === "pendulum" ? Math.min(enemy.x, enemy.ax) : enemy.x;
      const right = enemy.kind === "pendulum" ? Math.max(enemy.x + enemy.w, enemy.ax) : enemy.x + enemy.w;
      if (right < cameraX - 80 || left > cameraX + W + 80) continue;
      if (enemy.kind === "mite") drawMite(enemy);
      else if (enemy.kind === "pendulum") drawPendulum(enemy);
      else if (enemy.kind === "moth") drawMothEnemy(enemy);
      else if (enemy.kind === "hopper") drawHopper(enemy);
      else if (enemy.kind === "snap") drawSnap(enemy);
      else if (enemy.kind === "scout") drawScout(enemy);
    }
  }

  function drawGoal() {
    const pulse = 0.55 + Math.sin(time * 2) * 0.15;
    const glow = ctx.createRadialGradient(goal.x + 36, goal.y + 30, 8, goal.x + 36, goal.y + 40, 160);
    glow.addColorStop(0, `rgba(255, 220, 150, ${0.45 * pulse})`);
    glow.addColorStop(1, "rgba(255, 220, 150, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(goal.x - 140, goal.y - 80, 340, 280);

    ctx.fillStyle = "#8a6230";
    roundRect(goal.x + 8, goal.y + 48, 62, 78, 6);
    ctx.fill();
    const box = ctx.createLinearGradient(goal.x, goal.y + 48, goal.x + 70, goal.y + 120);
    box.addColorStop(0, "#f3e0b4");
    box.addColorStop(1, "#c9842f");
    ctx.fillStyle = box;
    roundRect(goal.x + 12, goal.y + 52, 54, 70, 5);
    ctx.fill();
    ctx.fillStyle = "#6d4a22";
    ctx.fillRect(goal.x + 18, goal.y + 64, 42, 4);
    ctx.fillRect(goal.x + 18, goal.y + 78, 42, 4);
    ctx.fillRect(goal.x + 18, goal.y + 92, 42, 4);

    ctx.save();
    ctx.translate(goal.x + 70, goal.y + 78);
    ctx.rotate(reduceMotion ? 0.6 : time * (state === "won" ? 3 : 0.8));
    ctx.strokeStyle = "#f0d7a2";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(16, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(18, 0, 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    drawFlower(goal.x + 38, goal.y + 36, 2.1, "#f4efe4", 0.2);
    ctx.fillStyle = "#e36a58";
    ctx.beginPath();
    ctx.arc(goal.x + 38, goal.y + 34, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  function platformUnder(x, feet) {
    let found = null;
    for (const plat of platforms) {
      if (x < plat.x || x > plat.x + plat.w) continue;
      if (plat.y < feet - 2) continue;
      if (!found || plat.y < found.y) found = plat;
    }
    return found;
  }

  function drawPlayer() {
    const footX = player.x + player.w / 2;
    const footY = player.y + player.h;
    const ground = platformUnder(footX, footY);
    if (ground) {
      const dist = Math.max(0, ground.y - footY);
      const scale = clamp(1 - dist / 200, 0.35, 1);
      ctx.fillStyle = `rgba(28, 18, 12, ${0.25 * scale})`;
      ctx.beginPath();
      ctx.ellipse(footX, ground.y + 3, 16 * scale, 5 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(footX, footY);
    ctx.scale(player.facing, 1);
    ctx.scale(1 - player.squash * 0.45, 1 + player.squash);
    const bob = !reduceMotion && player.onGround ? Math.abs(Math.sin(walkPhase)) * Math.min(Math.abs(player.vx) / 90, 2.4) : 0;
    ctx.translate(0, -bob);

    const stride = player.onGround ? clamp(Math.abs(player.vx) / MAX_SPEED, 0, 1) * 9 : 3;
    const air = player.onGround ? 0 : -7;

    function limb(side, index, color) {
      const phase = walkPhase + (side < 0 ? Math.PI : 0) + index * 0.65;
      const step = Math.cos(phase) * stride;
      const lift = Math.max(0, Math.sin(phase)) * stride * 0.7;
      const hip = -8 + index * 8;
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(hip, -14);
      ctx.lineTo(hip + step * 0.35, -8 - lift + air * 0.3);
      ctx.lineTo(hip + step, air);
      ctx.stroke();
    }

    for (let i = 0; i < 3; i++) limb(-1, i, "#5c4030");

    ctx.fillStyle = "#f3ddc0";
    ctx.beginPath();
    ctx.ellipse(-1, -16, 13, 9, 0, 0, Math.PI * 2);
    ctx.fill();

    const shell = ctx.createLinearGradient(-18, -40, 16, -8);
    shell.addColorStop(0, "#146b4e");
    shell.addColorStop(0.55, "#2f9a6e");
    shell.addColorStop(1, "#d7b15e");
    ctx.fillStyle = shell;
    ctx.beginPath();
    ctx.ellipse(-1, -24, 17, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#10241c";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.strokeStyle = "rgba(240, 215, 162, 0.8)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-16, -22);
    ctx.quadraticCurveTo(-1, -30, 14, -20);
    ctx.stroke();
    ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
    ctx.beginPath();
    ctx.ellipse(-6, -30, 6, 3, -0.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#1f6a4c";
    ctx.beginPath();
    ctx.arc(13, -22, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#10241c";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#f7f1e4";
    ctx.beginPath();
    ctx.arc(16, -23, 3.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1c1916";
    ctx.beginPath();
    ctx.arc(17.1, -23, 1.6, 0, Math.PI * 2);
    ctx.fill();

    const nod = Math.sin(time * 3) * 3 * sway();
    ctx.strokeStyle = "#17382c";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(12, -28);
    ctx.quadraticCurveTo(22, -40 + nod, 26, -46 + nod);
    ctx.stroke();
    ctx.fillStyle = "#e36a58";
    ctx.beginPath();
    ctx.arc(26, -46 + nod, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(10, -26);
    ctx.quadraticCurveTo(18, -34 - nod, 20, -40 - nod);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(20, -40 - nod, 1.8, 0, Math.PI * 2);
    ctx.fill();

    for (let i = 0; i < 3; i++) limb(1, i, "#3d2a22");

    ctx.save();
    ctx.translate(-4, -36);
    ctx.rotate(keyAngle);
    ctx.fillStyle = "#f0d7a2";
    ctx.fillRect(-2.2, -2, 4.4, 16);
    ctx.beginPath();
    ctx.arc(0, -6, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#6d4a22";
    ctx.beginPath();
    ctx.arc(0, -6, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f0d7a2";
    ctx.fillRect(-2, 10, 7, 2.4);
    ctx.restore();

    if (blooms.every((bloom) => bloom.got)) {
      ctx.strokeStyle = "rgba(240, 215, 162, 0.9)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(-4, -36, 12 + (reduceMotion ? 0 : Math.sin(time * 4) * 1.5), 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawParticles() {
    for (const speck of particles) {
      const fade = 1 - speck.age / speck.life;
      ctx.globalAlpha = Math.max(0, fade);
      ctx.fillStyle = speck.color;
      ctx.beginPath();
      ctx.arc(speck.x, speck.y, speck.size * fade, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function draw() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.lineCap = "butt";
    ctx.lineJoin = "miter";
    ctx.lineWidth = 1;
    ctx.clearRect(0, 0, W, H);
    drawBackground();

    const cam = Math.round(cameraX);
    ctx.save();
    ctx.translate(-cam, 0);
    const glow = ctx.createRadialGradient(goal.x, goal.y, 20, goal.x, goal.y + 40, 460);
    glow.addColorStop(0, "rgba(255, 214, 140, 0.28)");
    glow.addColorStop(1, "rgba(255, 214, 140, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(goal.x - 500, 0, 1000, H);

    for (const plat of platforms) drawPlatform(plat);
    for (const prop of props) {
      if (prop.x < cam - 40 || prop.x > cam + W + 40) continue;
      if (prop.kind === "flower") drawFlower(prop.x, prop.y - 2, prop.scale, prop.petal, prop.phase);
      else {
        ctx.fillStyle = "#246b42";
        ctx.beginPath();
        ctx.ellipse(prop.x, prop.y - 2, 7 * prop.scale, 4 * prop.scale, 0, Math.PI, 0);
        ctx.fill();
      }
    }
    for (const bloom of blooms) {
      if (bloom.x < cam - 30 || bloom.x > cam + W + 30) continue;
      drawBloom(bloom);
    }
    drawEnemies();
    drawGoal();
    drawPlayer();
    drawParticles();
    ctx.restore();

    const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.72);
    vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
    vignette.addColorStop(1, "rgba(10, 16, 18, 0.28)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
  }

  updateHud();

  let last = 0;
  function frame(now) {
    const dt = Math.min(0.033, last ? (now - last) / 1000 : 0.016);
    last = now;
    try {
      update(dt);
      draw();
    } catch (err) {
      console.error(err);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();

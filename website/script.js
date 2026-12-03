(function () {
  const root = document.documentElement;

  const language = root.lang === "en" ? "en" : root.lang === "ja" ? "ja" : "zh-Hant";
  // Language menu: close on outside click or Escape.
  const lang = document.querySelector(".lang");
  if (lang) {
    document.addEventListener("click", (e) => { if (lang.open && !lang.contains(e.target)) lang.open = false; });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && lang.open) { lang.open = false; lang.querySelector("summary").focus(); } });
  }

  // GitHub star count: shown only once there is at least one star; cached per browser session.
  const gh = document.querySelector(".gh[data-repo]");
  if (gh) {
    const key = `stars:${gh.dataset.repo}`;
    const showStars = (n) => {
      if (typeof n !== "number" || n < 1) return;
      const stars = gh.querySelector(".stars");
      stars.querySelector("b").textContent = n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
      stars.hidden = false;
    };
    let cached = null;
    try { cached = sessionStorage.getItem(key); } catch (e) {}
    if (cached !== null) showStars(Number(cached));
    else {
      fetch(`https://api.github.com/repos/${gh.dataset.repo}`)
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((repo) => {
          try { sessionStorage.setItem(key, String(repo.stargazers_count)); } catch (e) {}
          showStars(repo.stargazers_count);
        })
        .catch(() => {});
    }
  }

  // ---------- Time of day: match the hero to the visitor's clock, like the app does ----------
  const copy = {
    "zh-Hant": {
      periods: { day: "白天", dusk: "黃昏", night: "夜晚" },
      clock: (period) => `現在是你所在地的${period}`,
      room: (period) => `${period}的房間`,
      play: "播放一天",
      pause: "暫停",
    },
    en: {
      periods: { day: "daytime", dusk: "dusk", night: "night" },
      clock: (period) => `It’s ${period} where you are`,
      room: (period) => `${period[0].toUpperCase()}${period.slice(1)} in her room`,
      play: "Play a day",
      pause: "Pause",
    },
    ja: {
      periods: { day: "日中", dusk: "夕暮れ", night: "夜" },
      clock: (period) => `あなたのいる場所はいま${period}です`,
      room: (period) => `${period}の部屋`,
      play: "1日を再生",
      pause: "一時停止",
    },
  }[language];
  const clock = document.getElementById("clock");
  const buttons = document.querySelectorAll(".dial button");
  const periodFor = (h) => (h >= 6 && h < 17 ? "day" : h >= 17 && h < 19 ? "dusk" : "night");

  function show(period, fromClock) {
    document.body.dataset.time = period;
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.set === period)));
    clock.textContent = fromClock ? copy.clock(copy.periods[period]) : copy.room(copy.periods[period]);
  }

  show(periodFor(new Date().getHours()), true);
  buttons.forEach((b) => b.addEventListener("click", () => show(b.dataset.set, false)));

  const miku = document.getElementById("miku-wrap");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  miku.addEventListener("click", () => {
    if (reduceMotion.matches) return;
    miku.classList.remove("poked");
    void miku.offsetWidth;
    miku.classList.add("poked");
  });
  miku.addEventListener("animationend", (event) => {
    if (event.animationName === "poke") miku.classList.remove("poked");
  });

  // ---------- Live background demo (the app's ambience engine in an iframe) ----------
  const frame = document.getElementById("live-demo");
  if (frame) {
    const slider = document.getElementById("live-hour");
    const out = document.getElementById("live-clock");
    const play = document.getElementById("live-play");
    const send = (m) => frame.contentWindow && frame.contentWindow.postMessage({ type: "miku-demo-set", ...m }, window.location.origin);
    const fmt = (h) => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.floor((h % 1) * 60)).padStart(2, "0")}`;
    const setHourUI = (h) => { slider.value = h.toFixed(2); out.textContent = fmt(h); };
    const now = new Date();
    let hour = now.getHours() + now.getMinutes() / 60;
    let demoPaused = true;
    setHourUI(hour);

    const setPlaying = (on) => { play.setAttribute("aria-pressed", String(on)); play.textContent = on ? copy.pause : copy.play; send({ playing: on }); };

    document.querySelectorAll(".live .chips").forEach((group) => {
      group.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        group.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        send({ [group.dataset.key]: b.dataset.value });
      });
    });
    slider.addEventListener("input", () => { hour = Number(slider.value); out.textContent = fmt(hour); setPlaying(false); send({ hour }); });
    play.addEventListener("click", () => setPlaying(play.getAttribute("aria-pressed") !== "true"));

    window.addEventListener("message", (e) => {
      if (e.source !== frame.contentWindow || e.origin !== window.location.origin || !e.data) return;
      if (e.data.type === "miku-demo-ready") {
        const pressed = (key) => document.querySelector(`.live .chips[data-key="${key}"] [aria-pressed="true"]`).dataset.value;
        send({ scene: pressed("scene"), weather: pressed("weather"), hour, playing: play.getAttribute("aria-pressed") === "true", paused: demoPaused });
      } else if (e.data.type === "miku-demo") { hour = e.data.hour; setHourUI(hour); }
    });
    // Only animate while the demo is on screen.
    new IntersectionObserver(([en]) => {
      demoPaused = !en.isIntersecting;
      send({ paused: demoPaused });
    }).observe(frame);
  }
})();

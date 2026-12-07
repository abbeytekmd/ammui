// Christmas theme: from 6 December to 31 December the page gets festive colours, a string of fairy
// lights along the top and snow settled on the slideshow's panels and buttons. Everything it styles
// hangs off body.xmas (style.css).
//
// Snow falling across the whole app is a 1 in 4 chance, rolled afresh at the top of every hour. The
// roll comes from the date and hour, so every screen in the house agrees on whether it's snowing.
//
// To try it out of season or turn it off, add ?xmas=1 / ?xmas=0 to the URL; ?snow=1 / ?snow=0 does
// the same for the falling snow. Both are remembered on this device; =auto goes back to normal.

(function () {
    const THEME_KEY = 'xmasTheme';
    const SNOW_KEY = 'xmasSnow';

    function readPref(param, key) {
        try {
            const q = new URLSearchParams(location.search).get(param);
            if (q === '1' || q === 'on') localStorage.setItem(key, 'on');
            else if (q === '0' || q === 'off') localStorage.setItem(key, 'off');
            else if (q === 'auto') localStorage.removeItem(key);
            return localStorage.getItem(key);
        } catch (e) {
            return null;   // storage blocked: just follow the date
        }
    }
    const themePref = readPref('xmas', THEME_KEY);
    const snowPref = readPref('snow', SNOW_KEY);

    function themeOn(now) {
        if (themePref === 'off') return false;
        return themePref === 'on' || (now.getMonth() === 11 && now.getDate() >= 6);
    }

    // The same answer on every device for a given hour: a small hash of the date and hour
    function snowingThisHour(now) {
        if (snowPref === 'on') return true;
        if (snowPref === 'off') return false;
        const s = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}`;
        let h = 2166136261;
        for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
        h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
        return ((h >>> 0) % 4) === 0;
    }

    const reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    // ---- Fairy lights hung across the very top of the screen ----
    let lights = null;
    function addLights() {
        lights = document.createElement('div');
        lights.className = 'xmas-lights';
        lights.setAttribute('aria-hidden', 'true');
        const bulbCount = Math.ceil(Math.max(window.screen.width, window.screen.height) / 36) + 2;
        for (let i = 0; i < bulbCount; i++) lights.appendChild(document.createElement('i'));
        document.body.appendChild(lights);
    }

    // ---- Falling snow: a canvas over the page that lets clicks through ----
    let canvas = null, ctx = null, w = 0, h = 0, dpr = 1;
    let flakes = [], snowing = false, running = false, last = 0;
    let videoPlaying = false;   // the snow stops (and the lights hold still) while any video plays

    function makeFlake() {
        const r = 0.8 + Math.random() * 2.4;   // bigger flakes are nearer, so fall faster and drift more
        return {
            x: Math.random() * w,
            y: -5 - Math.random() * h * 0.5,   // spread above the top, so it starts falling gradually
            r,
            vy: 0.25 + r * 0.22,
            sway: 0.3 + Math.random() * 0.8,
            phase: Math.random() * Math.PI * 2,
            alpha: 0.35 + Math.random() * 0.5,
            gone: false,
        };
    }

    function wantedFlakes() {
        return Math.round(Math.min(140, (w * h) / 14000));   // a light flurry, scaled to the screen
    }

    function resize() {
        if (!canvas) return;
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        w = window.innerWidth;
        h = window.innerHeight;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (snowing) {
            const want = wantedFlakes();
            while (flakes.length < want) flakes.push(makeFlake());
            flakes.length = want;
        }
    }

    function frame(t) {
        if (videoPlaying) {
            running = false;
            canvas.hidden = true;
            return;
        }
        const dt = Math.min(3, (t - last) / 16.67);   // in 60fps frames; capped so a stalled tab doesn't jump
        last = t;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#fff';
        let live = 0;
        for (const f of flakes) {
            if (f.gone) continue;
            f.phase += 0.01 * dt;
            f.y += f.vy * dt;
            f.x += Math.sin(f.phase) * f.sway * 0.4 * dt;
            if (f.y > h + 5) {
                // While it's snowing a flake that lands starts again at the top; once it stops they run out
                if (snowing) { Object.assign(f, makeFlake()); f.y = -5; }
                else { f.gone = true; continue; }
            }
            if (f.x < -5) f.x = w + 5; else if (f.x > w + 5) f.x = -5;
            live++;
            ctx.globalAlpha = f.alpha;
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;
        if (live === 0 && !snowing) {
            running = false;
            flakes = [];
            canvas.hidden = true;
            return;
        }
        requestAnimationFrame(frame);
    }

    function startSnow() {
        if (snowing || reducedMotion) return;
        snowing = true;
        document.body.classList.add('xmas-snowing');
        if (!canvas) {
            canvas = document.createElement('canvas');
            canvas.className = 'xmas-snow';
            canvas.setAttribute('aria-hidden', 'true');
            document.body.appendChild(canvas);
            ctx = canvas.getContext('2d');
            window.addEventListener('resize', resize);
        }
        resize();
        for (const f of flakes) f.gone = false;
        runSnow();
    }

    function runSnow() {
        if (running || videoPlaying || !canvas || (!snowing && !flakes.length)) return;
        running = true;
        canvas.hidden = false;
        last = performance.now();
        requestAnimationFrame(frame);
    }

    // ---- Keep out of the way of video: a canvas redrawing over a playing video makes it stutter ----
    function checkVideo() {
        let playing = false;
        for (const v of document.querySelectorAll('video')) {
            if (!v.paused && !v.ended) { playing = true; break; }
        }
        if (playing === videoPlaying) return;
        videoPlaying = playing;
        document.body.classList.toggle('xmas-video', playing);
        if (!playing) runSnow();   // frame() notices videoPlaying itself and stops the loop
    }
    for (const ev of ['playing', 'pause', 'ended', 'emptied']) {
        document.addEventListener(ev, checkVideo, true);   // media events don't bubble, but they do capture
    }
    // ---- The slideshow covers the lights; hide them then, so the browser stops animating them ----
    const ssOverlay = document.getElementById('screensaver-overlay');
    function checkSlideshow() {
        document.body.classList.toggle('xmas-slideshow', !!ssOverlay && ssOverlay.classList.contains('active'));
    }
    if (ssOverlay) {
        new MutationObserver(checkSlideshow).observe(ssOverlay, { attributes: true, attributeFilter: ['class'] });
        checkSlideshow();
    }

    // A playing video that's removed from the page fires nothing, so look again now and then
    setInterval(() => { if (videoPlaying) checkVideo(); }, 3000);

    function stopSnow() {
        if (!snowing) return;
        snowing = false;   // the flakes already falling finish their fall, then the loop stops
        document.body.classList.remove('xmas-snowing');
    }

    // ---- Check the date and roll for snow now, then again at the top of each hour ----
    function update() {
        const now = new Date();
        if (themeOn(now)) {
            document.body.classList.add('xmas');
            if (!lights) addLights();
            if (snowingThisHour(now)) startSnow(); else stopSnow();
        } else {
            document.body.classList.remove('xmas');
            if (lights) { lights.remove(); lights = null; }
            stopSnow();
        }
        const next = new Date(now);
        next.setHours(now.getHours() + 1, 0, 1, 0);   // a second past the hour
        setTimeout(update, next - now);
    }

    update();
})();

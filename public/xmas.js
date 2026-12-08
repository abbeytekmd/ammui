// Christmas theme: from 6 December to 31 December the page gets festive colours, a string of fairy
// lights along the top with tinsel and baubles draped under it (and across the slideshow's side
// panel when there's room), and snow settled on the slideshow's panels and buttons. Everything it styles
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

    // ---- Tinsel and baubles, drawn as static SVG: nothing in them animates, so they cost nothing
    // while video plays ----
    const SVG_NS = 'http://www.w3.org/2000/svg';
    // [colour, the darker shade at its edge]
    const BAUBLES = [['#dc2626', '#7f1d1d'], ['#16a34a', '#14532d'], ['#2563eb', '#1e3a8a'],
        ['#d4d4d8', '#52525b'], ['#a21caf', '#581c87'], ['#eab308', '#854d0e']];

    // An <svg> of the given size, with a function adding elements to it. Each one gets its own
    // bauble gradients under `prefix` (an id in a hidden SVG can't be used by another).
    function makeSvg(width, height, prefix) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('width', width);
        svg.setAttribute('height', height);
        const el = (name, attrs, parent = svg) => {
            const n = document.createElementNS(SVG_NS, name);
            for (const k in attrs) n.setAttribute(k, attrs[k]);
            parent.appendChild(n);
            return n;
        };
        // A shine on each bauble: a light spot up and to the left, darkening to the edge
        const defs = el('defs', {});
        BAUBLES.forEach(([c, dark], i) => {
            const g = el('radialGradient', { id: `${prefix}-${i}`, cx: '35%', cy: '30%', r: '75%' }, defs);
            el('stop', { offset: '0', 'stop-color': '#fff', 'stop-opacity': '0.9' }, g);
            el('stop', { offset: '0.25', 'stop-color': c }, g);
            el('stop', { offset: '1', 'stop-color': dark }, g);
        });
        return { svg, el, prefix };
    }

    // Swags of tinsel from x0, each `swag` wide, hung at `top` and sagging `dip` in the middle.
    // Returns the point at fraction t along swag i, for hanging baubles from.
    function drawGarland({ el }, { x0 = 0, count, swag, top, dip }) {
        let d = '';
        for (let i = 0; i < count; i++) {
            const x = x0 + i * swag;
            d += `M${x},${top} Q${x + swag / 2},${top + dip * 2} ${x + swag},${top} `;
        }
        // A core with thick dashed strokes over it, whose dashes stand out across the line like
        // strands of tinsel, in two golds offset from each other
        el('path', { d, fill: 'none', stroke: '#a16207', 'stroke-width': 4 });
        el('path', { d, fill: 'none', stroke: '#eab308', 'stroke-width': 13, 'stroke-dasharray': '1.2 1.6' });
        el('path', { d, fill: 'none', stroke: '#fef08a', 'stroke-width': 10, 'stroke-dasharray': '0.8 2', 'stroke-dashoffset': 1.4 });
        el('path', { d, fill: 'none', stroke: '#fff', 'stroke-width': 6, 'stroke-dasharray': '0.5 6', 'stroke-dashoffset': 3, opacity: 0.8 });
        return (i, t) => ({ x: x0 + i * swag + swag * t, y: top + 4 * dip * t * (1 - t) });
    }

    // A bauble on a thread `drop` long, hanging from (x, y)
    function hangBauble({ el, prefix }, x, y, drop, r, colour) {
        const capY = y + drop;
        el('line', { x1: x, y1: y, x2: x, y2: capY, stroke: '#d4d4d8', 'stroke-width': 1 });
        el('rect', { x: x - r / 3, y: capY, width: r * 2 / 3, height: Math.max(3, r * 0.4), rx: 1, fill: '#d4af37' });
        el('circle', { cx: x, cy: capY + r * 0.35 + r, r, fill: `url(#${prefix}-${colour % BAUBLES.length})` });
    }

    // Draped under the lights along the top of the page, a bauble from the bottom of each swag
    let tinsel = null;
    function addTinsel() {
        const SWAG = 150;
        const count = Math.ceil(Math.max(window.screen.width, window.screen.height) / SWAG) + 1;
        const s = makeSvg(count * SWAG, 52, 'xmas-bauble-top');
        const at = drawGarland(s, { count, swag: SWAG, top: 4, dip: 14 });
        for (let i = 0; i < count; i++) {
            const p = at(i, 0.5);
            hangBauble(s, p.x, p.y, 6, i % 2 ? 6 : 7.5, i);
        }
        tinsel = document.createElement('div');
        tinsel.className = 'xmas-tinsel';
        tinsel.setAttribute('aria-hidden', 'true');
        tinsel.appendChild(s.svg);
        document.body.appendChild(tinsel);
    }

    // In the slideshow's side panel (landscape), in the spare room between what's at the top and
    // what's at the bottom: a swag across the panel with baubles hanging on threads of different
    // lengths. It takes the place of the panel's spacer (style.css), and is redrawn to fit as that
    // room grows and shrinks; with too little room it's just empty space.
    let panelDecor = null, panelObserver = null, panelSize = '';
    function drawPanelDecor() {
        const W = Math.floor(panelDecor.clientWidth), H = Math.floor(panelDecor.clientHeight);
        const size = `${W}x${H}`;
        if (size === panelSize) return;
        panelSize = size;
        panelDecor.replaceChildren();
        if (W < 120 || H < 80) return;
        const MARGIN = 14, DIP = 16;
        const count = Math.max(1, Math.round((W - MARGIN * 2) / 170));
        const swag = (W - MARGIN * 2) / count;
        const dh = Math.min(H, 200);                 // in a tall space it sits in the middle
        const top = Math.round((H - dh) / 2) + 10;
        const maxR = 10;
        const maxDrop = Math.max(4, dh - 10 - DIP - maxR * 2.5 - 10);
        const s = makeSvg(W, H, 'xmas-bauble-panel');
        const at = drawGarland(s, { x0: MARGIN, count, swag, top, dip: DIP });
        const DROPS = [0.4, 1, 0.65, 0.25, 0.85, 0.5];
        const RADII = [8, 10, 9];
        let n = 0;
        for (let i = 0; i < count; i++) {
            for (const t of [0.22, 0.5, 0.78]) {
                const p = at(i, t);
                hangBauble(s, p.x, p.y, 4 + DROPS[n % DROPS.length] * maxDrop, RADII[n % RADII.length], n);
                n++;
            }
        }
        // A gold pin at each end of each swag, where it's hung from
        for (let i = 0; i <= count; i++) {
            s.el('circle', { cx: MARGIN + i * swag, cy: top, r: 3.5, fill: '#d4af37', stroke: '#854d0e', 'stroke-width': 1 });
        }
        panelDecor.appendChild(s.svg);
    }

    function addPanelDecor() {
        const panel = document.getElementById('ss-side-panel');
        if (!panel) return;
        panelDecor = document.createElement('div');
        panelDecor.className = 'xmas-panel-decor';
        panelDecor.setAttribute('aria-hidden', 'true');
        panel.prepend(panelDecor);
        panelSize = '';
        if (window.ResizeObserver) {
            panelObserver = new ResizeObserver(drawPanelDecor);
            panelObserver.observe(panelDecor);
        }
    }

    function removePanelDecor() {
        if (panelObserver) { panelObserver.disconnect(); panelObserver = null; }
        if (panelDecor) { panelDecor.remove(); panelDecor = null; }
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
            if (!tinsel) addTinsel();
            if (!panelDecor) addPanelDecor();
            if (snowingThisHour(now)) startSnow(); else stopSnow();
        } else {
            document.body.classList.remove('xmas');
            if (lights) { lights.remove(); lights = null; }
            if (tinsel) { tinsel.remove(); tinsel = null; }
            removePanelDecor();
            stopSnow();
        }
        const next = new Date(now);
        next.setHours(now.getHours() + 1, 0, 1, 0);   // a second past the hour
        setTimeout(update, next - now);
    }

    update();
})();

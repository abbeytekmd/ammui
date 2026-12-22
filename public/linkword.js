// Games tab → Linkword: a new grid of letters each day, joined by links. Find words of four letters or
// more by tracing along the links (drag, or tap letter after letter and tap the last again). A link
// fades once every word that uses it has been found, and a letter once all its links have. The
// longest word gets a star. Any other real word traced is a bonus word: it doesn't count towards
// finishing, but it's kept and shown.
//
// Like Daily Word, every device makes the same puzzle for the same day without asking anyone: the
// words are the commonest of the same pinned SCOWL English and British lists (UK spellings), and the
// grid is laid out by a fixed-seed shuffle. Only the words each player has found are kept on the
// server, so their progress follows them between devices, and everyone's counts show in the results.
const LINKWORD_SIZES = [10, 20];   // the commonest words: every one that can be traced counts
const LINKWORD_ROWS = 4;
const LINKWORD_COLS = 4;
const LINKWORD_MIN = 4;            // letters in a word
const LINKWORD_MAX = 9;
const LINKWORD_WORDS = [12, 30];   // how many words a puzzle may have
const LINKWORD_RESULTS_MS = 60 * 1000;
const LINKWORD_LIST_VERSION = 3;   // changed when the words picked from the lists change, so browsers make it again
// Common, but not wanted in a family puzzle (also their plurals and the like)
const LINKWORD_BLOCKED = ['bitch', 'chink', 'enema', 'horny', 'lynch', 'paddy', 'penis', 'prick', 'pussy', 'queer', 'semen',
    'spunk', 'whore', 'nigger', 'nigga', 'faggot', 'retard', 'cunt', 'dyke', 'slut', 'twat', 'wank', 'wanker', 'fuck', 'shit',
    'piss', 'rape', 'rapist', 'spic', 'kike', 'tits', 'boob', 'dick', 'cock', 'arse', 'arsehole', 'asshole', 'bastard', 'damn',
    'crap', 'porn', 'sexy', 'nazi', 'anal', 'anus', 'vagina', 'orgasm', 'sperm', 'erotic', 'nude', 'naked', 'kill', 'killer',
    'murder', 'suicide'];

const linkword = {
    dict: null,      // { words: [...sorted], trie, longs, mids }
    puzzle: null,    // { day, grid, edges: Set of 'a-b', words: Map word -> Set of edge keys, longest, total }
    found: [],       // the words found, in the order they were
    bonus: [],       // real words found that aren't the puzzle's
    stats: null,
    saving: false,
    loadToken: 0,
    trace: [],       // the cells being traced
    tapping: false,  // tracing by taps: the trace waits for the next tap
    resultsTimer: null,
    resultsLast: null,
    messageTimer: null
};

const linkwordEdge = (a, b) => a < b ? `${a}-${b}` : `${b}-${a}`;
const linkwordRC = i => [Math.floor(i / LINKWORD_COLS), i % LINKWORD_COLS];

// The words, downloaded the first time and kept in localStorage. Must come out the same on every device.
async function loadLinkwordDict() {
    let cached = null;
    try {
        cached = JSON.parse(localStorage.getItem('linkwordList'));
        if (cached?.source !== WORD_SOURCE || cached.version !== LINKWORD_LIST_VERSION) cached = null;
    } catch { cached = null; }
    if (!cached) {
        // The same lists as Daily Word's guesses: the commonest make the puzzle, any of them is a bonus word
        const lists = await Promise.all(WORD_GUESS_SIZES.flatMap(size => ['english', 'british'].map(async kind => {
            const res = await fetch(`${WORD_SOURCE}/${kind}-words-${size}.json`);
            if (!res.ok) throw new Error(`${kind}-words-${size}: ${res.statusText}`);
            return { size, words: await res.json() };
        })));
        const blocked = w => LINKWORD_BLOCKED.some(b => w === b || ['s', 'es', 'ed', 'ing', 'er', 'ers'].some(end => w === b + end));
        const all = new Set(lists.flatMap(l => l.words));
        // No plurals, -s verbs or past tenses of another word: "roles" (role), "boxes" (box), "stories" (story),
        // "shined" (shine), "rested" (rest), "stopped" (stop), "carried" (carry)
        const plural = w => w.endsWith('s') && !w.endsWith('ss') && (all.has(w.slice(0, -1))
            || (w.endsWith('es') && all.has(w.slice(0, -2))) || (w.endsWith('ies') && all.has(w.slice(0, -3) + 'y')));
        const base = b => b.length >= 4 && all.has(b);
        const past = w => w.endsWith('ed') && (base(w.slice(0, -1)) || base(w.slice(0, -2))
            || (w.endsWith('ied') && base(w.slice(0, -3) + 'y')) || (w.at(-3) === w.at(-4) && base(w.slice(0, -3))));
        const pattern = new RegExp(`^[a-z]{${LINKWORD_MIN},${LINKWORD_MAX}}$`);
        const words = [...new Set(lists.filter(l => LINKWORD_SIZES.includes(l.size)).flatMap(l => l.words)
            .filter(w => pattern.test(w) && !blocked(w) && !plural(w) && !past(w)))].sort();
        const bonus = [...all].filter(w => /^[a-z]{4,16}$/.test(w) && !blocked(w)).sort();
        cached = { source: WORD_SOURCE, version: LINKWORD_LIST_VERSION, words: words.join(' '), bonus: bonus.join(' ') };
        try { localStorage.setItem('linkwordList', JSON.stringify(cached)); } catch { }
    }
    const words = cached.words.split(' ');
    const trie = {};
    for (const w of words) {
        let node = trie;
        for (const ch of w) node = node[ch] ||= {};
        node.$ = w;
    }
    // The long word each puzzle is built round: not an -ing word either (those make poor stars)
    const inflected = w => (w.endsWith('s') && !w.endsWith('ss')) || w.endsWith('ed') || w.endsWith('ing');
    return {
        words, trie, bonus: new Set(cached.bonus.split(' ')),
        longs: words.filter(w => w.length >= 7 && !inflected(w)), mids: words.filter(w => w.length <= 6)
    };
}

// --- Making the day's puzzle ---

const LINKWORD_NEAR = Array.from({ length: LINKWORD_ROWS * LINKWORD_COLS }, (_, i) => {
    const [r, c] = linkwordRC(i);
    const out = [];
    for (let j = 0; j < LINKWORD_ROWS * LINKWORD_COLS; j++) {
        const [jr, jc] = linkwordRC(j);
        if (j !== i && Math.abs(jr - r) <= 1 && Math.abs(jc - c) <= 1) out.push(j);
    }
    return out;
});

// The other diagonal of the same square: the two would cross
function linkwordCrossing(a, b) {
    const [ar, ac] = linkwordRC(a), [br, bc] = linkwordRC(b);
    if (ar === br || ac === bc) return null;
    return linkwordEdge(ar * LINKWORD_COLS + bc, br * LINKWORD_COLS + ac);
}

function linkwordRandom(seed) {
    return () => {
        seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

function linkwordShuffled(list, rand) {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

// Lays a word along a path of cells, each empty or already that letter, each step a link that doesn't
// cross another. After the first word, each must share a cell with those before and add one of its own.
function linkwordPlace(grid, edges, word, rand, first) {
    let steps = 0;
    const path = [];
    const go = (i, k) => {
        if (++steps > 4000) return false;
        if (grid[i] !== null && grid[i] !== word[k]) return false;
        path.push(i);
        if (k === word.length - 1) {
            const shared = path.filter(p => grid[p] !== null).length;
            if (first || (shared >= 1 && shared < path.length)) return true;
        } else {
            for (const j of linkwordShuffled(LINKWORD_NEAR[i], rand)) {
                if (path.includes(j)) continue;
                const crossing = linkwordCrossing(i, j);
                if (crossing && edges.has(crossing)) continue;
                if (go(j, k + 1)) return true;
            }
        }
        path.pop();
        return false;
    };
    for (const start of linkwordShuffled([...grid.keys()], rand)) {
        if (go(start, 0)) {
            path.forEach((p, k) => { grid[p] = word[k]; });
            for (let k = 1; k < path.length; k++) edges.add(linkwordEdge(path[k - 1], path[k]));
            return true;
        }
    }
    return false;
}

// Every word that can be traced along the links: Map word -> Set of the links its paths use
function linkwordSolve(grid, edges, trie) {
    const next = grid.map(() => []);
    for (const e of edges) {
        const [a, b] = e.split('-').map(Number);
        next[a].push(b);
        next[b].push(a);
    }
    const words = new Map();
    const path = [];
    const go = (i, node) => {
        node = node[grid[i]];
        if (!node) return;
        path.push(i);
        if (node.$) {
            const used = words.get(node.$) || new Set();
            for (let k = 1; k < path.length; k++) used.add(linkwordEdge(path[k - 1], path[k]));
            words.set(node.$, used);
        }
        for (const j of next[i]) if (!path.includes(j)) go(j, node);
        path.pop();
    };
    grid.forEach((letter, i) => { if (letter !== null) go(i, trie); });
    return words;
}

// Which puzzle it is, from its letters and links (FNV-1a), so words found in a different one for the
// same day (from before a change to how puzzles are made) aren't taken as this one's
function linkwordPuzzleId(grid, edges) {
    let h = 0x811c9dc5;
    for (const ch of grid.map(l => l || '.').join('') + [...edges].sort().join()) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
    return (h >>> 0).toString(36);
}

// One long word, then a few shorter ones crossing it, tried again until there's a fair number of words
// and the long one is the longest
function makeLinkwordPuzzle(day, dict) {
    const rand = linkwordRandom(Math.imul(day, 2654435761));
    let best = null;
    for (let attempt = 0; attempt < 200; attempt++) {
        const grid = Array(LINKWORD_ROWS * LINKWORD_COLS).fill(null), edges = new Set();
        const long = dict.longs[Math.floor(rand() * dict.longs.length)];
        if (!linkwordPlace(grid, edges, long, rand, true)) continue;
        const more = 3 + Math.floor(rand() * 3);
        for (let tries = 0, placed = 0; tries < 60 && placed < more; tries++) {
            if (linkwordPlace(grid, edges, dict.mids[Math.floor(rand() * dict.mids.length)], rand, false)) placed++;
        }
        const words = linkwordSolve(grid, edges, dict.trie);
        const longest = Math.max(...[...words.keys()].map(w => w.length));
        const puzzle = { day, grid, edges, words, longest, total: words.size, id: linkwordPuzzleId(grid, edges) };
        const fits = words.size <= LINKWORD_WORDS[1] && longest === long.length;
        if (fits && words.size >= LINKWORD_WORDS[0]) return puzzle;
        // None fits: the one with the most words, without too many, and its long word the longest
        if (fits && (!best || words.size > best.total)) best = puzzle;
        best ||= puzzle;
    }
    return best;
}

// --- Showing it ---

async function showLinkword() {
    const token = ++linkword.loadToken;
    try {
        if (!linkword.dict) {
            linkwordMessage('Loading words...', 0);
            linkword.dict = await loadLinkwordDict();
        }
        const res = await fetch('/api/games/players');
        if (!res.ok) throw new Error(res.statusText);
        gamePlayers = await res.json();
    } catch (err) {
        if (token === linkword.loadToken) linkwordMessage(`Couldn't load the game: ${err.message}`, 0);
        return;
    }
    if (token !== linkword.loadToken) return;
    if (!gamePlayers.some(u => u.id === gamePlayerId)) gamePlayerId = null;
    await loadLinkwordGame();
    if (!gamePlayerId) loadLinkwordResults();
}

const linkwordShowing = () => appView === 'games' && gameChoice === 'linkword';
const linkwordDone = () => !!linkword.puzzle && linkword.found.length >= linkword.puzzle.total;
// A puzzle is on screen for someone and not finished: the idle slideshow mustn't cover it
const linkwordInProgress = () => linkwordShowing() && !!gamePlayerId && !!linkword.puzzle && !linkwordDone();

// The day's puzzle and what the selected player has found in it
async function loadLinkwordGame() {
    const token = ++linkword.loadToken;
    const day = wordToday();
    if (linkword.puzzle?.day !== day) {
        linkword.puzzle = makeLinkwordPuzzle(day, linkword.dict);
        buildLinkwordBoard();
    }
    linkword.found = [];
    linkword.bonus = [];
    linkword.stats = null;
    linkwordClearTrace();
    linkwordMessage('', 0);
    renderLinkword();
    renderLinkwordResults();
    if (!gamePlayerId) return;
    try {
        const res = await fetch(`/api/games/players/${encodeURIComponent(gamePlayerId)}/linkword?day=${day}&puzzle=${linkword.puzzle.id}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        if (token !== linkword.loadToken) return;
        linkword.found = data.found.filter(w => linkword.puzzle.words.has(w));
        linkword.bonus = data.bonus || [];
        linkword.stats = data.stats;
        renderLinkword();
        loadLinkwordResults();
    } catch (err) {
        if (token === linkword.loadToken) linkwordMessage(`Couldn't load the game: ${err.message}`, 0);
    }
}

function linkwordMessage(text, ms = 2000) {
    const el = document.getElementById('linkword-message');
    el.textContent = text;
    clearTimeout(linkword.messageTimer);
    linkword.messageTimer = ms ? setTimeout(() => { el.textContent = linkwordEndText(); }, ms) : null;
}

function linkwordEndText() {
    if (!linkwordDone() || !gamePlayerId) return '';
    return `All ${linkword.puzzle.total} found! A new puzzle tomorrow.`;
}

// The links some word not yet found still needs
function linkwordNeeded() {
    const found = new Set(linkword.found);
    const needed = new Set();
    for (const [word, used] of linkword.puzzle.words) if (!found.has(word)) for (const e of used) needed.add(e);
    return needed;
}

// The board's elements, made once a puzzle; renderLinkword only changes their classes, so links fade out
function buildLinkwordBoard() {
    const svg = document.getElementById('linkword-board');
    const { grid, edges } = linkword.puzzle;
    const used = grid.map((l, i) => i).filter(i => grid[i] !== null);
    const rows = used.map(i => linkwordRC(i)[0]), cols = used.map(i => linkwordRC(i)[1]);
    const r0 = Math.min(...rows), c0 = Math.min(...cols);
    const height = Math.max(...rows) - r0 + 1, width = Math.max(...cols) - c0 + 1;
    svg.setAttribute('viewBox', `${c0 * 100} ${r0 * 100} ${width * 100} ${height * 100}`);
    svg.style.setProperty('--linkword-ratio', `${width} / ${height}`);
    svg.style.setProperty('--linkword-ratio-n', width / height);
    const centre = i => {
        const [r, c] = linkwordRC(i);
        return [c * 100 + 50, r * 100 + 50];
    };
    const links = [...edges].map(e => {
        const [a, b] = e.split('-').map(Number);
        const [x1, y1] = centre(a), [x2, y2] = centre(b);
        return `<line class="linkword-link" data-edge="${e}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"></line>`;
    }).join('');
    const cells = used.map(i => {
        const [x, y] = centre(i);
        return `<g class="linkword-cell" data-cell="${i}"><circle cx="${x}" cy="${y}" r="33"></circle>
            <text x="${x}" y="${y}" dy="0.36em">${grid[i].toUpperCase()}</text></g>`;
    }).join('');
    svg.innerHTML = `<g class="linkword-links">${links}</g>${cells}`;
}

function renderLinkword() {
    if (!linkword.puzzle || !linkwordShowing()) return;
    if (slideshow) slideshow.resetIdleTimer(); // re-arm once the puzzle's finished
    renderGamePlayers();
    const p = linkword.puzzle;
    document.getElementById('linkword-number').textContent = `#${p.day - WORD_FIRST_DAY + 1}`;
    document.getElementById('games-view').classList.toggle('no-player', !gamePlayerId);
    if (!gamePlayerId && gamePlayers.length) linkwordMessage('Pick who\'s playing to start.', 0);
    else if (linkwordDone()) linkwordMessage(linkwordEndText(), 0);

    // Links and letters still needed, and the trace
    const needed = linkwordNeeded();
    const traced = new Set();
    for (let k = 1; k < linkword.trace.length; k++) traced.add(linkwordEdge(linkword.trace[k - 1], linkword.trace[k]));
    const live = new Set();
    for (const line of document.querySelectorAll('#linkword-board .linkword-link')) {
        const e = line.dataset.edge;
        line.classList.toggle('gone', !needed.has(e));
        line.classList.toggle('on', traced.has(e));
        if (needed.has(e)) for (const i of e.split('-')) live.add(Number(i));
    }
    for (const cell of document.querySelectorAll('#linkword-board .linkword-cell')) {
        const i = Number(cell.dataset.cell);
        cell.classList.toggle('gone', !live.has(i));
        cell.classList.toggle('on', linkword.trace.includes(i));
    }
    document.getElementById('linkword-trace').textContent = linkword.trace.map(i => p.grid[i]).join('').toUpperCase();

    // The words found, longest first, with how many of each length there are. Once they're all found
    // only the counts stay, so whoever plays next on this screen doesn't see the answers
    const hideWords = linkwordDone();
    const byLength = new Map();
    for (const w of p.words.keys()) byLength.set(w.length, (byLength.get(w.length) || 0) + 1);
    document.getElementById('linkword-found').innerHTML = `
        <div class="linkword-count">${linkword.found.length} of ${p.total} words${
            linkword.bonus.length ? ` · ${linkword.bonus.length} bonus` : ''}</div>
        ${[...byLength.keys()].sort((a, b) => b - a).map(len => {
            const words = linkword.found.filter(w => w.length === len).sort();
            const star = len === p.longest ? '<span class="linkword-star" title="The longest">★</span>' : '';
            return `<div class="linkword-group">
                <div class="linkword-group-label">${star}${len} letters <span>${words.length}/${byLength.get(len)}</span></div>
                ${hideWords ? '' : `<div class="linkword-words">${words.map(w => `<span class="linkword-word${len === p.longest ? ' star' : ''}">${w}</span>`).join('')}</div>`}
            </div>`;
        }).join('')}
        ${linkword.bonus.length ? `<div class="linkword-group">
            <div class="linkword-group-label">Bonus <span>${linkword.bonus.length}</span></div>
            ${hideWords ? '' : `<div class="linkword-words">${[...linkword.bonus].sort().map(w => `<span class="linkword-word bonus">${w}</span>`).join('')}</div>`}
        </div>` : ''}`;

    const s = linkword.stats;
    document.getElementById('linkword-stats').textContent = s?.played
        ? `Played ${s.played} · Finished ${s.done} · Streak ${s.streak} · Best ${s.best}`
        : '';
}

// --- Tracing ---

function linkwordClearTrace() {
    linkword.trace = [];
    linkword.tapping = false;
}

// The cell under a point on the screen, if near enough its middle (a little closer when dragging,
// so cutting a corner doesn't pick up the letter beside it)
function linkwordCellAt(clientX, clientY, reach) {
    const svg = document.getElementById('linkword-board');
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    const c = Math.floor(pt.x / 100), r = Math.floor(pt.y / 100);
    if (r < 0 || c < 0 || r >= LINKWORD_ROWS || c >= LINKWORD_COLS) return null;
    if (Math.hypot(pt.x - (c * 100 + 50), pt.y - (r * 100 + 50)) > reach) return null;
    const i = r * LINKWORD_COLS + c;
    return linkword.puzzle.grid[i] !== null ? i : null;
}

const linkwordCanPlay = () => !!linkword.puzzle && !!gamePlayerId && !linkword.saving && !linkwordDone();

// Onto a cell: back one if it's the one before, on if it's linked to the last by a link still needed
function linkwordStep(i, needed) {
    const t = linkword.trace;
    if (t.length >= 2 && i === t[t.length - 2]) {
        t.pop();
        return true;
    }
    if (t.includes(i) || !needed.has(linkwordEdge(t[t.length - 1], i))) return false;
    t.push(i);
    return true;
}

async function linkwordSubmit() {
    const p = linkword.puzzle;
    const word = linkword.trace.map(i => p.grid[i]).join('');
    const cells = [...linkword.trace];
    linkwordClearTrace();
    if (word.length < 2) return renderLinkword();
    if (word.length < LINKWORD_MIN) {
        renderLinkword();
        return linkwordMessage(`Words have ${LINKWORD_MIN} letters or more`);
    }
    if (linkword.found.includes(word) || linkword.bonus.includes(word)) {
        renderLinkword();
        return linkwordMessage(`${word.toUpperCase()}: already found`);
    }
    const isBonus = !p.words.has(word);
    if (isBonus && !linkword.dict.bonus.has(word)) {
        renderLinkword();
        linkwordShake(cells);
        return linkwordMessage(`${word.toUpperCase()}: not a word`);
    }
    renderLinkword();
    linkwordFlash(cells);
    const found = isBonus ? linkword.found : [...linkword.found, word];
    const bonus = isBonus ? [...linkword.bonus, word] : linkword.bonus;
    const star = found.some(w => w.length === p.longest);
    const playerId = gamePlayerId;
    linkword.saving = true;
    try {
        const res = await fetch(`/api/games/players/${encodeURIComponent(playerId)}/linkword`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ day: p.day, puzzle: p.id, found, bonus, total: p.total, star })
        });
        const data = await res.json();
        if (playerId !== gamePlayerId || p !== linkword.puzzle) return; // switched meanwhile
        if (res.status === 409) {
            // Played on another device meanwhile: carry on from there
            linkword.found = data.found.filter(w => p.words.has(w));
            linkword.bonus = data.bonus || [];
            linkword.stats = data.stats;
            renderLinkword();
            return linkwordMessage('Updated from another device');
        }
        if (!res.ok) throw new Error(data.error || res.statusText);
        linkword.found = found;
        linkword.bonus = bonus;
        linkword.stats = data.stats;
        renderLinkword();
        if (isBonus) linkwordMessage(`${word.toUpperCase()}: bonus word!`);
        else if (linkwordDone()) linkwordMessage(linkwordEndText(), 0);
        else linkwordMessage(word.length === p.longest ? `★ ${word.toUpperCase()}: the longest!` : `${word.toUpperCase()}`);
        loadLinkwordResults();
    } catch (err) {
        linkwordMessage(`Couldn't save the word: ${err.message}`, 4000);
    } finally {
        linkword.saving = false;
    }
}

function linkwordCellEls(cells) {
    return cells.map(i => document.querySelector(`#linkword-board .linkword-cell[data-cell="${i}"]`)).filter(Boolean);
}

function linkwordFlash(cells) {
    for (const el of linkwordCellEls(cells)) {
        el.classList.remove('hit');
        void el.getBoundingClientRect();
        el.classList.add('hit');
        setTimeout(() => el.classList.remove('hit'), 700);
    }
}

function linkwordShake(cells) {
    for (const el of linkwordCellEls(cells)) {
        el.classList.remove('miss');
        void el.getBoundingClientRect();
        el.classList.add('miss');
        setTimeout(() => el.classList.remove('miss'), 500);
    }
}

// A new day while the tab was left open: on to its puzzle
function linkwordStale() {
    if (linkword.puzzle && linkword.puzzle.day !== wordToday()) {
        loadLinkwordGame();
        return true;
    }
    return false;
}

(() => {
    const svg = document.getElementById('linkword-board');
    if (!svg) return;
    let dragging = false, moved = false;
    svg.addEventListener('pointerdown', e => {
        if (!linkwordCanPlay() || linkwordStale()) return;
        e.preventDefault();
        const i = linkwordCellAt(e.clientX, e.clientY, 50);
        const t = linkword.trace;
        if (i === null) {
            linkwordClearTrace();
            return renderLinkword();
        }
        const needed = linkwordNeeded();
        if (linkword.tapping && t.length) {
            // Tracing by taps: the last letter again enters the word, the one before goes back, a linked one goes on
            if (i === t[t.length - 1]) return linkwordSubmit();
            if (!linkwordStep(i, needed)) linkword.trace = [i];
        } else {
            linkword.trace = [i];
        }
        // A letter with no links left can't start anything
        if (linkword.trace.length === 1 && ![...needed].some(edge => edge.split('-').map(Number).includes(i))) {
            linkwordClearTrace();
            return renderLinkword();
        }
        dragging = true;
        moved = false;
        svg.setPointerCapture?.(e.pointerId);
        renderLinkword();
    });
    svg.addEventListener('pointermove', e => {
        if (!dragging || !linkword.trace.length) return;
        const i = linkwordCellAt(e.clientX, e.clientY, 36);
        if (i === null || i === linkword.trace[linkword.trace.length - 1]) return;
        if (linkwordStep(i, linkwordNeeded())) {
            moved = true;
            renderLinkword();
        }
    });
    const end = () => {
        if (!dragging) return;
        dragging = false;
        if (moved) return linkwordSubmit();
        linkword.tapping = true; // a tap: the trace waits for the next one
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', () => {
        dragging = false;
        linkwordClearTrace();
        renderLinkword();
    });
})();

// Keys: Enter enters a tapped word, Backspace takes off the last letter, Escape clears it
document.addEventListener('keydown', e => {
    if (!linkwordShowing() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.matches?.('input, textarea, select, [contenteditable]')) return;
    if (typeof slideshow !== 'undefined' && slideshow?.isActive) return;
    if ([...document.querySelectorAll('[id$="-modal"]')].some(m => m.style.display === 'flex')) return;
    if (!linkword.trace.length || !linkwordCanPlay()) return;
    if (e.key === 'Enter') {
        e.preventDefault();
        linkwordSubmit();
    } else if (e.key === 'Backspace') {
        e.preventDefault();
        linkword.trace.pop();
        if (!linkword.trace.length) linkword.tapping = false;
        renderLinkword();
    } else if (e.key === 'Escape') {
        linkwordClearTrace();
        renderLinkword();
    }
});

// --- Everyone's progress today: counts only, so nobody's words are given away ---

async function loadLinkwordResults() {
    clearTimeout(linkword.resultsTimer);
    if (!linkwordShowing() || !linkword.puzzle) return;
    const day = linkword.puzzle.day;
    try {
        const res = await fetch(`/api/games/linkword/today?day=${day}`);
        if (res.ok) renderLinkwordResults((await res.json()).players);
    } catch { /* tried again shortly */ }
    if (linkwordShowing()) linkword.resultsTimer = setTimeout(loadLinkwordResults, LINKWORD_RESULTS_MS);
}

// This server's players are buttons that pick who's playing, as on Daily Word
function renderLinkwordResults(players = linkword.resultsLast) {
    const el = document.getElementById('linkword-results');
    linkword.resultsLast = players;
    if (!players) return;
    el.hidden = !players.length;
    if (el.hidden) return;
    const score = p => (p.done ? `All ${p.total}` : p.started ? `${p.found}/${p.total}` : 'Not yet') + (p.bonus ? ` +${p.bonus}` : '');
    const sorted = [...players].sort((a, b) => (!!a.server - !!b.server) || (a.server || '').localeCompare(b.server || '')
        || (b.done - a.done) || (b.found - a.found));
    el.innerHTML = sorted.map(p => {
        const inner = `
            <div class="linkword-result-bar"><i style="width:${p.total ? Math.round(100 * p.found / p.total) : 0}%"></i></div>
            <div class="word-result-name">${escapeHtml(p.name)}</div>
            ${p.server ? `<div class="word-result-server">${escapeHtml(p.server)}</div>` : ''}
            <div class="word-result-score${p.done ? ' won' : ''}">${p.star ? '★ ' : ''}${score(p)}</div>`;
        const mine = !p.server && p.id === gamePlayerId;
        const cls = `word-result${mine ? ' mine' : ''}${p.server ? ' linked' : ''}`;
        return p.server
            ? `<div class="${cls}" title="${escapeHtml(p.name)} (plays on ${escapeHtml(p.server)}): ${score(p)}">${inner}</div>`
            : `<button type="button" class="${cls}" aria-pressed="${mine}"
                title="${escapeHtml(p.name)}: ${score(p)}${mine ? '' : '. Click to play as them.'}"
                onclick="selectGamePlayer('${escapeHtml(p.id)}')">${inner}</button>`;
    }).join('');
}

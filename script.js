/* ═══════════════════════════════════════════════════════════
   Cricket Scorer Pro — Application Logic
   Vanilla JavaScript · LocalStorage Persistence
   ═══════════════════════════════════════════════════════════ */

// ─── Constants ───
const STORAGE_KEY = 'cricket_scorer_pro_state';
const MAX_WICKETS = 10;

const DISMISSAL_TYPES = [
    'Bowled', 'Caught', 'LBW', 'Run Out', 'Stumped',
    'Hit Wicket', 'Retired Hurt', 'Handled Ball',
    'Obstructing Field', 'Hit Ball Twice', 'Timed Out'
];

const ADDITIONAL_OPTIONS = [
    'Free Hit', 'Review Taken', 'Penalty Runs',
    'Dead Ball', 'Overthrow'
];

// ─── Default State ───
function createDefaultState() {
    return {
        phase: 'setup',             // 'setup' | 'batting' | 'innings_break' | 'completed'
        team1Name: '',
        team2Name: '',
        totalOvers: null,           // null = unlimited
        tossWinner: '',
        batFirst: '',
        currentInnings: 0,          // 0 = first, 1 = second
        innings: [null, null],
        currentBall: createDefaultBall(),
        undoStack: []               // array of serialized innings snapshots
    };
}

function createDefaultBall() {
    return {
        runs: 0,
        isWide: false,
        isNoBall: false,
        isBye: false,
        isLegBye: false,
        extraRuns: 0,
        isWicket: false,
        dismissalType: '',
        runoutRuns: 0,
        freeHit: false,
        review: false,
        penalty: false,
        deadBall: false,
        overthrow: false
    };
}

function createInnings(battingTeamName, bowlingTeamName, target) {
    return {
        battingTeam: battingTeamName,
        bowlingTeam: bowlingTeamName,
        totalRuns: 0,
        totalWickets: 0,
        totalBalls: 0,              // legal deliveries only
        target: target,
        batsmen: [],                // {name, runs, balls, fours, sixes, isOut, dismissal, order}
        bowlers: [],                // {name, balls, maidens, runs, wickets, currentOverRuns, currentOverBalls}
        strikerIdx: 0,
        nonStrikerIdx: 1,
        currentBowlerIdx: 0,
        extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalties: 0 },
        deliveries: [],             // array of delivery objects
        currentOverDeliveries: [],
        completedOvers: [],         // array of { deliveries: [], runs: number, bowlerName }
        partnerships: [],
        currentPartnership: { runs: 0, balls: 0 },
        fallOfWickets: [],          // { score: '45/2', batsman, overs }
        lastBowlerName: ''          // bowler of previous over (can't bowl consecutive)
    };
}

// ─── Global State ───
let state = createDefaultState();

// ═══════════════════════════════════════════════════════════
// LOCAL STORAGE
// ═══════════════════════════════════════════════════════════

function saveState() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
        console.warn('Failed to save state:', e);
    }
}

function loadState() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            state = parsed;
            // Ensure currentBall exists
            if (!state.currentBall) state.currentBall = createDefaultBall();
            if (!state.undoStack) state.undoStack = [];
            return true;
        }
    } catch (e) {
        console.warn('Failed to load state:', e);
    }
    return false;
}

function clearState() {
    localStorage.removeItem(STORAGE_KEY);
    state = createDefaultState();
}

// ═══════════════════════════════════════════════════════════
// UTILITY HELPERS
// ═══════════════════════════════════════════════════════════

/** Overs string from ball count, e.g. 30 → "5.0", 33 → "5.3" */
function formatOvers(balls) {
    return Math.floor(balls / 6) + '.' + (balls % 6);
}

/** Calculate run rate */
function calcRunRate(runs, balls) {
    if (balls === 0) return 0;
    return (runs / (balls / 6));
}

/** Strike rate */
function calcSR(runs, balls) {
    if (balls === 0) return 0;
    return (runs / balls) * 100;
}

/** Economy */
function calcEcon(runs, balls) {
    if (balls === 0) return 0;
    return runs / (balls / 6);
}

/** Deep clone */
function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
}

/** Current innings shortcut */
function inn() {
    return state.innings[state.currentInnings];
}

/** Get striker */
function striker() {
    return inn().batsmen[inn().strikerIdx];
}

/** Get non-striker */
function nonStriker() {
    return inn().batsmen[inn().nonStrikerIdx];
}

/** Get current bowler */
function bowler() {
    return inn().bowlers[inn().currentBowlerIdx];
}

// ═══════════════════════════════════════════════════════════
// SETUP SCREEN LOGIC
// ═══════════════════════════════════════════════════════════

function initSetupScreen() {
    const team1 = document.getElementById('team1-input');
    const team2 = document.getElementById('team2-input');
    const oversInput = document.getElementById('overs-input');
    const tossSelect = document.getElementById('toss-select');
    const batFirstSelect = document.getElementById('bat-first-select');

    // Update dropdowns when team names change
    function updateDropdowns() {
        const t1 = team1.value.trim() || 'Team 1';
        const t2 = team2.value.trim() || 'Team 2';

        // Preserve current selections
        const currentToss = tossSelect.value;
        const currentBat = batFirstSelect.value;

        tossSelect.innerHTML = `
            <option value="">Select winner</option>
            <option value="${t1}">${t1}</option>
            <option value="${t2}">${t2}</option>
        `;
        batFirstSelect.innerHTML = `
            <option value="">Who bats first?</option>
            <option value="${t1}">${t1}</option>
            <option value="${t2}">${t2}</option>
        `;

        // Restore selection if still valid
        if ([t1, t2].includes(currentToss)) tossSelect.value = currentToss;
        if ([t1, t2].includes(currentBat)) batFirstSelect.value = currentBat;
    }

    team1.addEventListener('input', updateDropdowns);
    team2.addEventListener('input', updateDropdowns);

    // Skip overs button
    document.getElementById('skip-overs-btn').addEventListener('click', () => {
        oversInput.value = '';
        oversInput.placeholder = '∞ Unlimited';
    });

    // Start match button
    document.getElementById('start-match-btn').addEventListener('click', () => {
        const t1 = team1.value.trim();
        const t2 = team2.value.trim();
        const overs = oversInput.value ? parseInt(oversInput.value) : null;
        const toss = tossSelect.value;
        const batFirst = batFirstSelect.value;

        if (!t1 || !t2) return showToast('Please enter both team names');
        if (!toss) return showToast('Please select the toss winner');
        if (!batFirst) return showToast('Please select who bats first');

        state.team1Name = t1;
        state.team2Name = t2;
        state.totalOvers = overs;
        state.tossWinner = toss;
        state.batFirst = batFirst;
        state.currentInnings = 0;

        const bowlingTeam = batFirst === t1 ? t2 : t1;
        state.innings[0] = createInnings(batFirst, bowlingTeam, null);

        saveState();
        showOpeningPlayersModal();
    });
}

// ═══════════════════════════════════════════════════════════
// MODALS
// ═══════════════════════════════════════════════════════════

function showModal(htmlContent) {
    const overlay = document.getElementById('modal-overlay');
    const card = document.getElementById('modal-card');
    card.innerHTML = htmlContent;
    overlay.classList.remove('hidden');
}

function hideModal() {
    document.getElementById('modal-overlay').classList.add('hidden');
}

/** Opening batsmen + bowler modal */
function showOpeningPlayersModal() {
    showModal(`
        <h2>🏏 Opening Players</h2>
        <div class="form-group">
            <label for="modal-bat1">Striker</label>
            <input type="text" id="modal-bat1" placeholder="Batsman 1 name" maxlength="30" autocomplete="off">
        </div>
        <div class="form-group">
            <label for="modal-bat2">Non-Striker</label>
            <input type="text" id="modal-bat2" placeholder="Batsman 2 name" maxlength="30" autocomplete="off">
        </div>
        <div class="form-group">
            <label for="modal-bowler">Opening Bowler</label>
            <input type="text" id="modal-bowler" placeholder="Bowler name" maxlength="30" autocomplete="off">
        </div>
        <div class="modal-actions">
            <button class="btn btn-primary btn-lg" id="modal-confirm-players">Let's Go!</button>
        </div>
    `);

    document.getElementById('modal-confirm-players').addEventListener('click', () => {
        const b1 = document.getElementById('modal-bat1').value.trim() || 'Batsman 1';
        const b2 = document.getElementById('modal-bat2').value.trim() || 'Batsman 2';
        const bw = document.getElementById('modal-bowler').value.trim() || 'Bowler 1';

        const innings = inn();
        innings.batsmen.push({ name: b1, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, dismissal: '', order: 1 });
        innings.batsmen.push({ name: b2, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, dismissal: '', order: 2 });
        innings.bowlers.push({ name: bw, balls: 0, maidens: 0, runs: 0, wickets: 0, currentOverRuns: 0, currentOverBalls: 0, currentOverMaiden: true });
        innings.strikerIdx = 0;
        innings.nonStrikerIdx = 1;
        innings.currentBowlerIdx = 0;
        innings.currentPartnership = { runs: 0, balls: 0 };

        state.phase = 'batting';
        saveState();
        hideModal();
        switchToScoringScreen();
    });
}

/** New batsman modal (after wicket) */
function showNewBatsmanModal() {
    const innings = inn();
    const battedCount = innings.batsmen.length;

    showModal(`
        <h2>🏏 New Batsman</h2>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin-bottom: 16px; text-align: center;">
            ${innings.totalRuns}/${innings.totalWickets} — Wicket ${innings.totalWickets}
        </p>
        <div class="form-group">
            <label for="modal-new-bat">Batsman Name</label>
            <input type="text" id="modal-new-bat" placeholder="New batsman name" maxlength="30" autocomplete="off">
        </div>
        <div class="modal-actions">
            <button class="btn btn-primary" id="modal-confirm-newbat">Send to Crease</button>
        </div>
    `);

    document.getElementById('modal-confirm-newbat').addEventListener('click', () => {
        const name = document.getElementById('modal-new-bat').value.trim() || `Batsman ${battedCount + 1}`;
        const newIdx = innings.batsmen.length;
        innings.batsmen.push({ name, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, dismissal: '', order: battedCount + 1 });

        // The dismissed batsman's index was either strikerIdx or nonStrikerIdx
        // Replace whichever one is out
        if (innings.batsmen[innings.strikerIdx].isOut) {
            innings.strikerIdx = newIdx;
        } else if (innings.batsmen[innings.nonStrikerIdx].isOut) {
            innings.nonStrikerIdx = newIdx;
        }

        // Reset partnership
        innings.currentPartnership = { runs: 0, balls: 0 };

        saveState();
        hideModal();
        renderAll();

        // Check if over is complete after wicket processing
        checkOverComplete();
    });
}

/** New bowler modal (after over ends) */
function showNewBowlerModal() {
    const innings = inn();
    const lastBowlerName = innings.lastBowlerName;

    let bowlerListHtml = '';
    innings.bowlers.forEach((b, i) => {
        const isLast = b.name === lastBowlerName;
        const disabled = isLast ? 'disabled-bowler' : '';
        const statsStr = `${formatOvers(b.balls)}-${b.maidens}-${b.runs}-${b.wickets}`;
        bowlerListHtml += `
            <button class="bowler-select-btn ${disabled}" data-bowler-idx="${i}" ${isLast ? 'disabled' : ''}>
                <span>${b.name}</span>
                <span class="bowler-stats-mini">${statsStr}</span>
            </button>`;
    });

    showModal(`
        <h2>🎯 Select Bowler</h2>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin-bottom: 16px; text-align: center;">
            Over ${Math.floor(innings.totalBalls / 6) + 1}
        </p>
        ${bowlerListHtml ? '<div class="bowler-select-list">' + bowlerListHtml + '</div>' : ''}
        <div class="form-group">
            <label for="modal-new-bowler">Or enter new bowler</label>
            <input type="text" id="modal-new-bowler" placeholder="New bowler name" maxlength="30" autocomplete="off">
        </div>
        <div class="modal-actions">
            <button class="btn btn-primary" id="modal-confirm-bowler">Confirm Bowler</button>
        </div>
    `);

    // Select existing bowler
    document.querySelectorAll('.bowler-select-btn:not(.disabled-bowler)').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = parseInt(btn.dataset.bowlerIdx);
            innings.currentBowlerIdx = idx;
            // Reset current over tracking for this bowler
            innings.bowlers[idx].currentOverRuns = 0;
            innings.bowlers[idx].currentOverBalls = 0;
            innings.bowlers[idx].currentOverMaiden = true;
            saveState();
            hideModal();
            renderAll();
        });
    });

    // Confirm new bowler
    document.getElementById('modal-confirm-bowler').addEventListener('click', () => {
        const name = document.getElementById('modal-new-bowler').value.trim();
        if (!name) return showToast('Enter bowler name or select existing');
        const newIdx = innings.bowlers.length;
        innings.bowlers.push({ name, balls: 0, maidens: 0, runs: 0, wickets: 0, currentOverRuns: 0, currentOverBalls: 0, currentOverMaiden: true });
        innings.currentBowlerIdx = newIdx;
        saveState();
        hideModal();
        renderAll();
    });
}

/** Innings break modal */
function showInningsBreakModal() {
    const firstInnings = state.innings[0];
    const battingTeam = firstInnings.battingTeam;
    const score = `${firstInnings.totalRuns}/${firstInnings.totalWickets}`;
    const overs = formatOvers(firstInnings.totalBalls);
    const rr = calcRunRate(firstInnings.totalRuns, firstInnings.totalBalls).toFixed(2);
    const target = firstInnings.totalRuns + 1;

    showModal(`
        <div class="modal-result">
            <span class="modal-result-icon">🏏</span>
            <h3>Innings Break</h3>
            <p>${battingTeam}: ${score} (${overs} ov)</p>
        </div>
        <div class="modal-summary">
            <div class="modal-summary-item">
                <span class="modal-summary-val">${firstInnings.totalRuns}</span>
                <span class="modal-summary-lbl">Runs</span>
            </div>
            <div class="modal-summary-item">
                <span class="modal-summary-val">${firstInnings.totalWickets}</span>
                <span class="modal-summary-lbl">Wickets</span>
            </div>
            <div class="modal-summary-item">
                <span class="modal-summary-val">${rr}</span>
                <span class="modal-summary-lbl">Run Rate</span>
            </div>
            <div class="modal-summary-item">
                <span class="modal-summary-val">${target}</span>
                <span class="modal-summary-lbl">Target</span>
            </div>
        </div>
        <div class="modal-actions">
            <button class="btn btn-primary btn-lg" id="modal-start-2nd">Start 2nd Innings</button>
        </div>
    `);

    document.getElementById('modal-start-2nd').addEventListener('click', () => {
        // Setup second innings
        state.currentInnings = 1;
        const bowlingTeam = firstInnings.battingTeam;
        const newBattingTeam = firstInnings.bowlingTeam;
        state.innings[1] = createInnings(newBattingTeam, bowlingTeam, target);

        saveState();
        hideModal();
        showOpeningPlayersModal();
    });
}

/** Match completed modal */
function showMatchResultModal(resultText) {
    const i1 = state.innings[0];
    const i2 = state.innings[1];

    let summary2 = '';
    if (i2) {
        summary2 = `
        <p style="color: var(--text-secondary); font-size: 0.88rem; margin-top: 4px;">
            ${i2.battingTeam}: ${i2.totalRuns}/${i2.totalWickets} (${formatOvers(i2.totalBalls)} ov)
        </p>`;
    }

    showModal(`
        <div class="modal-result">
            <span class="modal-result-icon">🏆</span>
            <h3>${resultText}</h3>
            <p style="color: var(--text-secondary); font-size: 0.88rem;">
                ${i1.battingTeam}: ${i1.totalRuns}/${i1.totalWickets} (${formatOvers(i1.totalBalls)} ov)
            </p>
            ${summary2}
        </div>
        <div class="modal-actions">
            <button class="btn btn-primary" id="modal-new-match">New Match</button>
            <button class="btn btn-secondary" id="modal-close-result">Close</button>
        </div>
    `);

    document.getElementById('modal-new-match').addEventListener('click', () => {
        clearState();
        hideModal();
        switchToSetupScreen();
    });

    document.getElementById('modal-close-result').addEventListener('click', hideModal);
}

/** Settings modal */
function showSettingsModal() {
    showModal(`
        <h2>⚙ Settings</h2>
        <div class="settings-list">
            <button class="settings-btn" id="settings-swap-strike">🔄 Swap Strike</button>
            <button class="settings-btn" id="settings-retire-batsman">🚶 Retire Batsman</button>
            <button class="settings-btn danger-text" id="settings-new-match">🗑 New Match</button>
            <button class="settings-btn" id="settings-close">✕ Close</button>
        </div>
    `);

    document.getElementById('settings-swap-strike').addEventListener('click', () => {
        if (state.phase !== 'batting') return;
        const innings = inn();
        [innings.strikerIdx, innings.nonStrikerIdx] = [innings.nonStrikerIdx, innings.strikerIdx];
        saveState();
        hideModal();
        renderAll();
    });

    document.getElementById('settings-retire-batsman').addEventListener('click', () => {
        if (state.phase !== 'batting') return;
        const innings = inn();
        striker().isOut = true;
        striker().dismissal = 'Retired';
        innings.totalWickets++;
        innings.fallOfWickets.push({
            score: `${innings.totalRuns}/${innings.totalWickets}`,
            batsman: striker().name,
            overs: formatOvers(innings.totalBalls)
        });
        saveState();
        hideModal();
        if (innings.totalWickets >= MAX_WICKETS) {
            handleInningsEnd();
        } else {
            showNewBatsmanModal();
        }
    });

    document.getElementById('settings-new-match').addEventListener('click', () => {
        if (confirm('Start a new match? All current match data will be lost.')) {
            clearState();
            hideModal();
            switchToSetupScreen();
        }
    });

    document.getElementById('settings-close').addEventListener('click', hideModal);
}

/** Previous ball detail modal */
function showPreviousBallModal() {
    const innings = inn();
    if (!innings || innings.deliveries.length === 0) {
        return showToast('No previous deliveries');
    }
    const d = innings.deliveries[innings.deliveries.length - 1];
    showBallDetailModal(d);
}

function showBallDetailModal(d) {
    let extrasStr = 'None';
    const parts = [];
    if (d.isWide) parts.push('Wide');
    if (d.isNoBall) parts.push('No Ball');
    if (d.isBye) parts.push('Bye');
    if (d.isLegBye) parts.push('Leg Bye');
    if (parts.length) extrasStr = parts.join(', ');
    if (d.extraRuns > 0) extrasStr += ` +${d.extraRuns}`;

    showModal(`
        <h2>📋 Ball Detail</h2>
        <div style="padding: 8px 0;">
            <div class="ball-detail-popup" style="position:relative; margin: 0 auto;">
                <div class="detail-row"><span class="detail-label">Batsman</span><span class="detail-value">${d.batsmanName || '—'}</span></div>
                <div class="detail-row"><span class="detail-label">Bowler</span><span class="detail-value">${d.bowlerName || '—'}</span></div>
                <div class="detail-row"><span class="detail-label">Batsman Runs</span><span class="detail-value">${d.batsmanRuns}</span></div>
                <div class="detail-row"><span class="detail-label">Extras</span><span class="detail-value">${extrasStr}</span></div>
                <div class="detail-row"><span class="detail-label">Total</span><span class="detail-value">${d.totalRuns}</span></div>
                <div class="detail-row"><span class="detail-label">Legal Ball</span><span class="detail-value">${d.isLegal ? 'Yes' : 'No'}</span></div>
                <div class="detail-row"><span class="detail-label">Wicket</span><span class="detail-value">${d.isWicket ? d.dismissalType : 'No'}</span></div>
                ${d.freeHit ? '<div class="detail-row"><span class="detail-label">Free Hit</span><span class="detail-value">Yes</span></div>' : ''}
            </div>
        </div>
        <div class="modal-actions">
            <button class="btn btn-secondary" onclick="hideModal()">Close</button>
        </div>
    `);
}

/** Simple toast notification */
function showToast(msg) {
    let toast = document.getElementById('toast-container');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'toast-container';
        toast.style.cssText = `
            position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
            z-index: 2000; padding: 12px 24px; border-radius: 12px;
            background: rgba(239, 68, 68, 0.9); color: white; font-family: var(--font);
            font-size: 0.85rem; font-weight: 600; backdrop-filter: blur(8px);
            box-shadow: 0 4px 20px rgba(0,0,0,0.3); transition: opacity 0.3s; pointer-events: none;
        `;
        document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.opacity = '1';
    setTimeout(() => { toast.style.opacity = '0'; }, 2500);
}

// ═══════════════════════════════════════════════════════════
// SCREEN NAVIGATION
// ═══════════════════════════════════════════════════════════

function switchToSetupScreen() {
    document.getElementById('setup-screen').classList.remove('hidden');
    document.getElementById('scoring-screen').classList.add('hidden');
}

function switchToScoringScreen() {
    document.getElementById('setup-screen').classList.add('hidden');
    document.getElementById('scoring-screen').classList.remove('hidden');
    buildDynamicUI();
    renderAll();
}

// ═══════════════════════════════════════════════════════════
// DYNAMIC UI BUILDING
// ═══════════════════════════════════════════════════════════

function buildDynamicUI() {
    buildRunsGrid();
    buildExtrasGrid();
    buildExtraRunsGrid();
    buildDismissalGrid();
    buildRunoutRunsGrid();
    buildAdditionalGrid();
}

function buildRunsGrid() {
    const grid = document.getElementById('runs-grid');
    grid.innerHTML = '';
    for (let i = 0; i <= 6; i++) {
        const btn = document.createElement('button');
        btn.className = `run-btn run-${i}`;
        btn.textContent = i;
        btn.dataset.runs = i;
        if (i === 0) btn.classList.add('selected');
        btn.addEventListener('click', () => selectRuns(i));
        grid.appendChild(btn);
    }
}

function buildExtrasGrid() {
    const grid = document.getElementById('extras-grid');
    grid.innerHTML = '';
    const extras = ['Wide', 'No Ball', 'Bye', 'Leg Bye'];
    extras.forEach(name => {
        const btn = document.createElement('button');
        btn.className = 'extra-btn';
        btn.textContent = name;
        btn.dataset.extra = name;
        btn.addEventListener('click', () => toggleExtra(name));
        grid.appendChild(btn);
    });
}

function buildExtraRunsGrid() {
    const grid = document.getElementById('extra-runs-grid');
    grid.innerHTML = '';
    for (let i = 0; i <= 5; i++) {
        const btn = document.createElement('button');
        btn.className = 'extra-run-btn';
        btn.textContent = `+${i}`;
        btn.dataset.extraRuns = i;
        if (i === 0) btn.classList.add('selected');
        btn.addEventListener('click', () => selectExtraRuns(i));
        grid.appendChild(btn);
    }
}

function buildDismissalGrid() {
    const grid = document.getElementById('dismissal-grid');
    grid.innerHTML = '';
    DISMISSAL_TYPES.forEach(type => {
        const btn = document.createElement('button');
        btn.className = 'dismissal-btn';
        btn.textContent = type;
        btn.dataset.dismissal = type;
        btn.addEventListener('click', () => selectDismissal(type));
        grid.appendChild(btn);
    });
}

function buildRunoutRunsGrid() {
    const grid = document.getElementById('runout-runs-grid');
    grid.innerHTML = '';
    for (let i = 0; i <= 3; i++) {
        const btn = document.createElement('button');
        btn.className = 'runout-run-btn';
        btn.textContent = i;
        btn.dataset.runoutRuns = i;
        if (i === 0) btn.classList.add('selected');
        btn.addEventListener('click', () => selectRunoutRuns(i));
        grid.appendChild(btn);
    }
}

function buildAdditionalGrid() {
    const grid = document.getElementById('additional-grid');
    grid.innerHTML = '';
    ADDITIONAL_OPTIONS.forEach(name => {
        const btn = document.createElement('button');
        btn.className = 'additional-btn';
        btn.innerHTML = `<span class="checkbox-icon"></span> ${name}`;
        btn.dataset.option = name;
        btn.addEventListener('click', () => toggleAdditional(name));
        grid.appendChild(btn);
    });
}

// ═══════════════════════════════════════════════════════════
// BALL ENTRY LOGIC
// ═══════════════════════════════════════════════════════════

function selectRuns(r) {
    state.currentBall.runs = r;
    document.querySelectorAll('.run-btn').forEach(b => b.classList.remove('selected'));
    document.querySelector(`.run-btn[data-runs="${r}"]`).classList.add('selected');
    updateBallSummary();
}

function toggleExtra(name) {
    const ball = state.currentBall;
    const btn = document.querySelector(`.extra-btn[data-extra="${name}"]`);
    const isSelected = btn.classList.contains('selected');

    // Deselect
    if (isSelected) {
        btn.classList.remove('selected');
        switch (name) {
            case 'Wide': ball.isWide = false; break;
            case 'No Ball': ball.isNoBall = false; break;
            case 'Bye': ball.isBye = false; break;
            case 'Leg Bye': ball.isLegBye = false; break;
        }
    } else {
        // Enforce rules
        if (name === 'Wide') {
            ball.isWide = true;
            ball.isNoBall = false;
            ball.isBye = false;
            ball.isLegBye = false;
        } else if (name === 'No Ball') {
            ball.isNoBall = true;
            ball.isWide = false;
            // NB can combine with Bye or LegBye
        } else if (name === 'Bye') {
            ball.isBye = true;
            ball.isLegBye = false;
            ball.isWide = false;
        } else if (name === 'Leg Bye') {
            ball.isLegBye = true;
            ball.isBye = false;
            ball.isWide = false;
        }
    }

    // Update button states
    updateExtraButtons();
    updateExtraRunsVisibility();
    updateBallSummary();
}

function updateExtraButtons() {
    const ball = state.currentBall;
    document.querySelectorAll('.extra-btn').forEach(btn => {
        const name = btn.dataset.extra;
        btn.classList.remove('selected');
        btn.disabled = false;

        if (name === 'Wide' && ball.isWide) btn.classList.add('selected');
        if (name === 'No Ball' && ball.isNoBall) btn.classList.add('selected');
        if (name === 'Bye' && ball.isBye) btn.classList.add('selected');
        if (name === 'Leg Bye' && ball.isLegBye) btn.classList.add('selected');

        // Disable invalid combos
        if (ball.isWide && name !== 'Wide') btn.disabled = true;
        if (ball.isNoBall && (name === 'Wide')) btn.disabled = true;
        if (ball.isNoBall && ball.isBye && name === 'Leg Bye') btn.disabled = true;
        if (ball.isNoBall && ball.isLegBye && name === 'Bye') btn.disabled = true;
        if (ball.isBye && (name === 'Wide' || name === 'Leg Bye')) btn.disabled = true;
        if (ball.isLegBye && (name === 'Wide' || name === 'Bye')) btn.disabled = true;
    });
}

function updateExtraRunsVisibility() {
    const ball = state.currentBall;
    const card = document.getElementById('extra-runs-card');
    if (ball.isWide || ball.isNoBall || ball.isBye || ball.isLegBye) {
        card.classList.remove('hidden');
    } else {
        card.classList.add('hidden');
        ball.extraRuns = 0;
        // Reset extra runs selection
        document.querySelectorAll('.extra-run-btn').forEach(b => b.classList.remove('selected'));
        const zeroBtn = document.querySelector('.extra-run-btn[data-extra-runs="0"]');
        if (zeroBtn) zeroBtn.classList.add('selected');
    }
}

function selectExtraRuns(n) {
    state.currentBall.extraRuns = n;
    document.querySelectorAll('.extra-run-btn').forEach(b => b.classList.remove('selected'));
    document.querySelector(`.extra-run-btn[data-extra-runs="${n}"]`).classList.add('selected');
    updateBallSummary();
}

function selectDismissal(type) {
    state.currentBall.dismissalType = type;
    document.querySelectorAll('.dismissal-btn').forEach(b => b.classList.remove('selected'));
    document.querySelector(`.dismissal-btn[data-dismissal="${type}"]`).classList.add('selected');

    // Show run-out runs if run out
    const runoutContainer = document.getElementById('runout-runs-container');
    if (type === 'Run Out') {
        runoutContainer.classList.remove('hidden');
    } else {
        runoutContainer.classList.add('hidden');
        state.currentBall.runoutRuns = 0;
    }

    updateBallSummary();
}

function selectRunoutRuns(n) {
    state.currentBall.runoutRuns = n;
    document.querySelectorAll('.runout-run-btn').forEach(b => b.classList.remove('selected'));
    document.querySelector(`.runout-run-btn[data-runout-runs="${n}"]`).classList.add('selected');
    updateBallSummary();
}

function toggleAdditional(name) {
    const ball = state.currentBall;
    const btn = document.querySelector(`.additional-btn[data-option="${name}"]`);
    const wasSelected = btn.classList.contains('selected');

    btn.classList.toggle('selected');
    const val = !wasSelected;

    switch (name) {
        case 'Free Hit': ball.freeHit = val; break;
        case 'Review Taken': ball.review = val; break;
        case 'Penalty Runs': ball.penalty = val; break;
        case 'Dead Ball': ball.deadBall = val; break;
        case 'Overthrow': ball.overthrow = val; break;
    }
    updateBallSummary();
}

// ═══════════════════════════════════════════════════════════
// BALL CALCULATION
// ═══════════════════════════════════════════════════════════

/**
 * Calculate the outcome of the current ball setup.
 * Returns an object with all computed values.
 */
function calculateBall() {
    const b = state.currentBall;
    let batsmanRuns = 0;
    let totalRuns = 0;
    let isLegal = true;
    let extrasBreakdown = { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalties: 0 };

    if (b.deadBall) {
        // Dead ball: nothing counts
        return { batsmanRuns: 0, totalRuns: 0, isLegal: false, extrasBreakdown, swapStrike: false };
    }

    if (b.isWide) {
        // Wide: 1 auto + extra runs, all wide extras
        totalRuns = 1 + b.extraRuns;
        extrasBreakdown.wides = totalRuns;
        batsmanRuns = 0;
        isLegal = false;
    } else if (b.isNoBall) {
        if (b.isBye) {
            // NB + Bye
            totalRuns = 1 + b.extraRuns;
            extrasBreakdown.noBalls = 1;
            extrasBreakdown.byes = b.extraRuns;
            batsmanRuns = 0;
        } else if (b.isLegBye) {
            // NB + Leg Bye
            totalRuns = 1 + b.extraRuns;
            extrasBreakdown.noBalls = 1;
            extrasBreakdown.legByes = b.extraRuns;
            batsmanRuns = 0;
        } else {
            // NB + batsman runs
            batsmanRuns = b.runs;
            totalRuns = 1 + batsmanRuns + b.extraRuns;
            extrasBreakdown.noBalls = 1 + b.extraRuns;
        }
        isLegal = false;
    } else if (b.isBye) {
        totalRuns = b.extraRuns;
        extrasBreakdown.byes = b.extraRuns;
        batsmanRuns = 0;
        isLegal = true;
    } else if (b.isLegBye) {
        totalRuns = b.extraRuns;
        extrasBreakdown.legByes = b.extraRuns;
        batsmanRuns = 0;
        isLegal = true;
    } else {
        // Normal delivery
        batsmanRuns = b.runs;
        totalRuns = batsmanRuns;
        isLegal = true;
    }

    // Penalty runs
    if (b.penalty) {
        totalRuns += 5;
        extrasBreakdown.penalties += 5;
    }

    // Handle run out completed runs
    let runoutCompletedRuns = 0;
    if (b.isWicket && b.dismissalType === 'Run Out') {
        runoutCompletedRuns = b.runoutRuns;
        // For run outs, the completed runs count
        if (!b.isWide && !b.isNoBall && !b.isBye && !b.isLegBye) {
            batsmanRuns = runoutCompletedRuns;
            totalRuns = runoutCompletedRuns;
        }
    }

    // Determine strike rotation
    let swapStrike = false;
    if (b.isWide) {
        swapStrike = (b.extraRuns % 2 === 1);
    } else if (b.isBye || b.isLegBye) {
        swapStrike = (b.extraRuns % 2 === 1);
    } else if (b.isNoBall && (b.isBye || b.isLegBye)) {
        swapStrike = (b.extraRuns % 2 === 1);
    } else {
        swapStrike = (batsmanRuns % 2 === 1);
    }

    return { batsmanRuns, totalRuns, isLegal, extrasBreakdown, swapStrike, runoutCompletedRuns };
}

// ═══════════════════════════════════════════════════════════
// LIVE BALL SUMMARY
// ═══════════════════════════════════════════════════════════

function updateBallSummary() {
    const calc = calculateBall();
    const b = state.currentBall;

    document.getElementById('sum-bat-runs').textContent = calc.batsmanRuns;

    let extrasStr = 'None';
    const parts = [];
    if (b.isWide) parts.push('Wide');
    if (b.isNoBall) parts.push('No Ball');
    if (b.isBye) parts.push('Bye');
    if (b.isLegBye) parts.push('Leg Bye');
    if (parts.length > 0) {
        extrasStr = parts.join(', ');
        if (b.extraRuns > 0) extrasStr += ` +${b.extraRuns}`;
    }
    if (b.penalty) extrasStr += (extrasStr === 'None' ? '' : ', ') + 'Penalty +5';
    document.getElementById('sum-extras').textContent = extrasStr;

    document.getElementById('sum-total').textContent = calc.totalRuns;
    document.getElementById('sum-legal').textContent = calc.isLegal ? 'Yes' : 'No';
    document.getElementById('sum-legal').style.color = calc.isLegal ? 'var(--accent)' : 'var(--warning)';
    document.getElementById('sum-wicket').textContent = b.isWicket ? (b.dismissalType || 'Yes') : 'No';
    document.getElementById('sum-wicket').style.color = b.isWicket ? 'var(--danger)' : 'var(--text)';
}

// ═══════════════════════════════════════════════════════════
// SAVE DELIVERY
// ═══════════════════════════════════════════════════════════

function saveDelivery() {
    if (state.phase !== 'batting') return;

    const innings = inn();
    const ball = state.currentBall;
    const calc = calculateBall();

    // Dead ball — do nothing
    if (ball.deadBall) {
        showToast('Dead ball — no action taken');
        resetBallEntry();
        return;
    }

    // Wicket validation
    if (ball.isWicket && !ball.dismissalType) {
        showToast('Please select a dismissal type');
        return;
    }

    // Save undo snapshot
    state.undoStack.push(deepClone(innings));
    if (state.undoStack.length > 15) state.undoStack.shift();

    // ─── Apply to innings ───

    // Total score
    innings.totalRuns += calc.totalRuns;

    // Legal ball counter
    if (calc.isLegal) {
        innings.totalBalls++;
    }

    // Batsman stats
    const s = striker();
    s.runs += calc.batsmanRuns;
    if (calc.isLegal || ball.isNoBall) {
        s.balls++; // No balls count as balls faced by batsman
    }
    if (calc.batsmanRuns === 4) s.fours++;
    if (calc.batsmanRuns === 6) s.sixes++;

    // Bowler stats
    const bw = bowler();
    bw.runs += calc.totalRuns - (calc.extrasBreakdown.penalties || 0);
    // Don't charge byes/legbyes to bowler
    if (ball.isBye || ball.isLegBye) {
        bw.runs -= (ball.isBye ? calc.extrasBreakdown.byes : calc.extrasBreakdown.legByes);
    }
    if (calc.isLegal) {
        bw.balls++;
        bw.currentOverBalls++;
    }
    bw.currentOverRuns += calc.totalRuns - (calc.extrasBreakdown.byes || 0) - (calc.extrasBreakdown.legByes || 0) - (calc.extrasBreakdown.penalties || 0);
    if (calc.totalRuns > 0 || ball.isWide || ball.isNoBall) {
        bw.currentOverMaiden = false;
    }

    // Extras
    innings.extras.wides += calc.extrasBreakdown.wides;
    innings.extras.noBalls += calc.extrasBreakdown.noBalls;
    innings.extras.byes += calc.extrasBreakdown.byes;
    innings.extras.legByes += calc.extrasBreakdown.legByes;
    innings.extras.penalties += calc.extrasBreakdown.penalties;

    // Partnership
    innings.currentPartnership.runs += calc.totalRuns;
    if (calc.isLegal) innings.currentPartnership.balls++;

    // Build delivery record
    const delivery = {
        batsmanName: s.name,
        bowlerName: bw.name,
        batsmanRuns: calc.batsmanRuns,
        totalRuns: calc.totalRuns,
        isLegal: calc.isLegal,
        isWide: ball.isWide,
        isNoBall: ball.isNoBall,
        isBye: ball.isBye,
        isLegBye: ball.isLegBye,
        extraRuns: ball.extraRuns,
        isWicket: ball.isWicket,
        dismissalType: ball.dismissalType,
        freeHit: ball.freeHit,
        review: ball.review,
        penalty: ball.penalty,
        overthrow: ball.overthrow,
        overNumber: Math.floor((innings.totalBalls - (calc.isLegal ? 1 : 0)) / 6) + 1,
        ballInOver: calc.isLegal ? (innings.totalBalls % 6 === 0 ? 6 : innings.totalBalls % 6) : null
    };
    innings.deliveries.push(delivery);
    innings.currentOverDeliveries.push(delivery);

    // Handle wicket
    if (ball.isWicket) {
        innings.totalWickets++;

        // Which batsman is out?
        if (ball.dismissalType === 'Run Out') {
            // Run out: could be either batsman. For simplicity, the striker is out
            // unless odd completed runs (then non-striker is out)
            if (ball.runoutRuns % 2 === 1) {
                // Non-striker is run out
                nonStriker().isOut = true;
                nonStriker().dismissal = `Run Out (${bw.name})`;
            } else {
                striker().isOut = true;
                striker().dismissal = `Run Out (${bw.name})`;
            }
        } else {
            striker().isOut = true;
            if (ball.dismissalType === 'Caught') {
                striker().dismissal = `c & b ${bw.name}`;
            } else if (ball.dismissalType === 'Bowled') {
                striker().dismissal = `b ${bw.name}`;
            } else if (ball.dismissalType === 'LBW') {
                striker().dismissal = `lbw b ${bw.name}`;
            } else if (ball.dismissalType === 'Stumped') {
                striker().dismissal = `st b ${bw.name}`;
            } else {
                striker().dismissal = `${ball.dismissalType} b ${bw.name}`;
            }
        }

        // Bowler wickets (not for run out unless bowler dismissal)
        if (!['Run Out', 'Retired Hurt', 'Obstructing Field', 'Handled Ball', 'Timed Out', 'Hit Ball Twice'].includes(ball.dismissalType)) {
            bw.wickets++;
        }

        // Fall of wickets
        innings.fallOfWickets.push({
            score: `${innings.totalRuns}/${innings.totalWickets}`,
            batsman: ball.dismissalType === 'Run Out' && ball.runoutRuns % 2 === 1 ? nonStriker().name : striker().name,
            overs: formatOvers(innings.totalBalls)
        });

        // Save partnership
        innings.partnerships.push({ ...innings.currentPartnership });
    }

    // Strike rotation
    if (calc.swapStrike && !ball.isWicket) {
        [innings.strikerIdx, innings.nonStrikerIdx] = [innings.nonStrikerIdx, innings.strikerIdx];
    }

    // Reset ball entry and save
    resetBallEntry();
    saveState();
    renderAll();

    // Check innings end conditions
    if (ball.isWicket && innings.totalWickets >= MAX_WICKETS) {
        handleInningsEnd();
        return;
    }

    // Target check (second innings)
    if (innings.target && innings.totalRuns >= innings.target) {
        handleMatchWon();
        return;
    }

    // Overs check
    if (state.totalOvers && innings.totalBalls >= state.totalOvers * 6) {
        handleInningsEnd();
        return;
    }

    // Wicket: need new batsman
    if (ball.isWicket && innings.totalWickets < MAX_WICKETS) {
        showNewBatsmanModal();
        return;
    }

    // Check if over is complete
    checkOverComplete();
}

function checkOverComplete() {
    const innings = inn();
    if (innings.totalBalls > 0 && innings.totalBalls % 6 === 0) {
        // Check if we already processed this over
        const expectedCompletedOvers = Math.floor(innings.totalBalls / 6);
        if (innings.completedOvers.length < expectedCompletedOvers) {
            completeOver();
        }
    }
}

function completeOver() {
    const innings = inn();
    const bw = bowler();

    // Maiden check
    if (bw.currentOverMaiden && bw.currentOverBalls === 6) {
        bw.maidens++;
    }

    // Calculate runs in this over
    let overRuns = 0;
    innings.currentOverDeliveries.forEach(d => { overRuns += d.totalRuns; });

    // Save completed over
    innings.completedOvers.push({
        deliveries: [...innings.currentOverDeliveries],
        runs: overRuns,
        bowlerName: bw.name
    });

    // Track last bowler (can't bowl consecutive overs)
    innings.lastBowlerName = bw.name;

    // Clear current over
    innings.currentOverDeliveries = [];

    // Swap strike at end of over
    [innings.strikerIdx, innings.nonStrikerIdx] = [innings.nonStrikerIdx, innings.strikerIdx];

    saveState();
    renderAll();

    // Check if match/innings should end
    if (state.totalOvers && innings.totalBalls >= state.totalOvers * 6) {
        handleInningsEnd();
        return;
    }

    // Ask for new bowler
    showNewBowlerModal();
}

// ═══════════════════════════════════════════════════════════
// UNDO DELIVERY
// ═══════════════════════════════════════════════════════════

function undoLastBall() {
    if (state.phase !== 'batting') return;
    if (!state.undoStack || state.undoStack.length === 0) {
        showToast('Nothing to undo');
        return;
    }

    const previousInnings = state.undoStack.pop();
    state.innings[state.currentInnings] = previousInnings;
    saveState();
    renderAll();
    showToast('Last delivery undone');
}

// ═══════════════════════════════════════════════════════════
// END OF INNINGS / MATCH
// ═══════════════════════════════════════════════════════════

function handleInningsEnd() {
    if (state.currentInnings === 0) {
        // First innings over — show break modal
        state.phase = 'innings_break';
        saveState();
        showInningsBreakModal();
    } else {
        // Second innings over — match complete
        determineResult();
    }
}

function handleMatchWon() {
    state.phase = 'completed';
    const innings = inn();
    const wicketsLeft = MAX_WICKETS - innings.totalWickets;
    const resultText = `${innings.battingTeam} won by ${wicketsLeft} wicket${wicketsLeft !== 1 ? 's' : ''}`;
    saveState();
    showMatchResultModal(resultText);
}

function determineResult() {
    state.phase = 'completed';
    const i1 = state.innings[0];
    const i2 = state.innings[1];

    let resultText;
    if (i2.totalRuns > i1.totalRuns) {
        const wicketsLeft = MAX_WICKETS - i2.totalWickets;
        resultText = `${i2.battingTeam} won by ${wicketsLeft} wicket${wicketsLeft !== 1 ? 's' : ''}`;
    } else if (i1.totalRuns > i2.totalRuns) {
        const margin = i1.totalRuns - i2.totalRuns;
        resultText = `${i1.battingTeam} won by ${margin} run${margin !== 1 ? 's' : ''}`;
    } else {
        resultText = 'Match Tied!';
    }

    saveState();
    showMatchResultModal(resultText);
}

function endInnings() {
    if (state.phase !== 'batting') return;
    if (!confirm('End the current innings?')) return;

    // Complete current over if any balls bowled
    const innings = inn();

    // Save any partial over
    if (innings.currentOverDeliveries.length > 0) {
        let overRuns = 0;
        innings.currentOverDeliveries.forEach(d => { overRuns += d.totalRuns; });
        innings.completedOvers.push({
            deliveries: [...innings.currentOverDeliveries],
            runs: overRuns,
            bowlerName: bowler().name
        });
        innings.currentOverDeliveries = [];
    }

    handleInningsEnd();
}

// ═══════════════════════════════════════════════════════════
// RESET BALL ENTRY UI
// ═══════════════════════════════════════════════════════════

function resetBallEntry() {
    state.currentBall = createDefaultBall();

    // Reset runs selection
    document.querySelectorAll('.run-btn').forEach(b => b.classList.remove('selected'));
    const zeroRun = document.querySelector('.run-btn[data-runs="0"]');
    if (zeroRun) zeroRun.classList.add('selected');

    // Reset extras
    document.querySelectorAll('.extra-btn').forEach(b => {
        b.classList.remove('selected');
        b.disabled = false;
    });

    // Hide extra runs
    document.getElementById('extra-runs-card').classList.add('hidden');
    document.querySelectorAll('.extra-run-btn').forEach(b => b.classList.remove('selected'));
    const zeroExtra = document.querySelector('.extra-run-btn[data-extra-runs="0"]');
    if (zeroExtra) zeroExtra.classList.add('selected');

    // Reset wicket toggle
    const wicketToggle = document.getElementById('wicket-toggle');
    if (wicketToggle) wicketToggle.checked = false;
    document.getElementById('wicket-toggle-label').textContent = 'No Wicket';
    document.getElementById('dismissal-grid').classList.add('hidden');
    document.getElementById('runout-runs-container').classList.add('hidden');
    document.querySelectorAll('.dismissal-btn').forEach(b => b.classList.remove('selected'));
    document.querySelectorAll('.runout-run-btn').forEach(b => b.classList.remove('selected'));
    const zeroRunout = document.querySelector('.runout-run-btn[data-runout-runs="0"]');
    if (zeroRunout) zeroRunout.classList.add('selected');

    // Reset additional options
    document.querySelectorAll('.additional-btn').forEach(b => b.classList.remove('selected'));

    updateBallSummary();
}

// ═══════════════════════════════════════════════════════════
// RENDERING
// ═══════════════════════════════════════════════════════════

function renderAll() {
    if (state.phase === 'setup') return;
    const innings = inn();
    if (!innings) return;

    renderScoreHeader(innings);
    renderBatsmen(innings);
    renderBowler(innings);
    renderPartnership(innings);
    renderCurrentOver(innings);
    renderRecentOvers(innings);
    renderStatistics(innings);
    renderScorecard(innings);
    renderLastSixBalls(innings);
}

function renderScoreHeader(innings) {
    document.getElementById('batting-team-name').textContent = innings.battingTeam;
    document.getElementById('innings-badge').textContent = state.currentInnings === 0 ? '1st Innings' : '2nd Innings';

    const runsEl = document.getElementById('hdr-runs');
    runsEl.textContent = innings.totalRuns;
    runsEl.classList.add('score-flash');
    setTimeout(() => runsEl.classList.remove('score-flash'), 600);

    document.getElementById('hdr-wickets').textContent = innings.totalWickets;
    document.getElementById('hdr-overs').textContent = formatOvers(innings.totalBalls);

    const crr = calcRunRate(innings.totalRuns, innings.totalBalls);
    document.getElementById('hdr-crr').textContent = crr.toFixed(2);

    // Target & RRR
    if (innings.target) {
        document.getElementById('target-container').style.display = '';
        document.getElementById('hdr-target').textContent = innings.target;

        const remaining = innings.target - innings.totalRuns;
        const ballsLeft = state.totalOvers ? (state.totalOvers * 6 - innings.totalBalls) : null;

        document.getElementById('rrr-container').style.display = '';
        if (ballsLeft && ballsLeft > 0) {
            const rrr = (remaining / (ballsLeft / 6));
            document.getElementById('hdr-rrr').textContent = rrr.toFixed(2);
        } else {
            document.getElementById('hdr-rrr').textContent = '—';
        }
    } else {
        document.getElementById('target-container').style.display = 'none';
        document.getElementById('rrr-container').style.display = 'none';
    }

    // Match status
    let status = '';
    if (state.phase === 'completed') {
        status = 'Match Completed';
    } else if (innings.target) {
        const need = innings.target - innings.totalRuns;
        if (need > 0) {
            const ballsLeft = state.totalOvers ? (state.totalOvers * 6 - innings.totalBalls) : null;
            status = `${innings.battingTeam} need ${need} run${need !== 1 ? 's' : ''}`;
            if (ballsLeft) status += ` from ${ballsLeft} ball${ballsLeft !== 1 ? 's' : ''}`;
        }
    } else {
        if (state.totalOvers) {
            const ballsLeft = state.totalOvers * 6 - innings.totalBalls;
            status = `${innings.battingTeam} — ${formatOvers(innings.totalBalls)}/${state.totalOvers} overs`;
        } else {
            status = `${innings.battingTeam} batting`;
        }
    }
    document.getElementById('match-status').textContent = status;
}

function renderBatsmen(innings) {
    if (innings.batsmen.length < 2) return;

    const s = innings.batsmen[innings.strikerIdx];
    const ns = innings.batsmen[innings.nonStrikerIdx];

    document.getElementById('striker-name').textContent = s.name;
    document.getElementById('striker-runs').textContent = s.runs;
    document.getElementById('striker-balls').textContent = s.balls;
    document.getElementById('striker-fours').textContent = s.fours;
    document.getElementById('striker-sixes').textContent = s.sixes;
    document.getElementById('striker-sr').textContent = calcSR(s.runs, s.balls).toFixed(1);

    document.getElementById('non-striker-name').textContent = ns.name;
    document.getElementById('ns-runs').textContent = ns.runs;
    document.getElementById('ns-balls').textContent = ns.balls;
    document.getElementById('ns-fours').textContent = ns.fours;
    document.getElementById('ns-sixes').textContent = ns.sixes;
    document.getElementById('ns-sr').textContent = calcSR(ns.runs, ns.balls).toFixed(1);
}

function renderBowler(innings) {
    if (innings.bowlers.length === 0) return;
    const bw = innings.bowlers[innings.currentBowlerIdx];

    document.getElementById('bowler-name').textContent = bw.name;
    document.getElementById('bowler-overs').textContent = formatOvers(bw.balls);
    document.getElementById('bowler-runs').textContent = bw.runs;
    document.getElementById('bowler-wickets').textContent = bw.wickets;
    document.getElementById('bowler-maidens').textContent = bw.maidens;
    document.getElementById('bowler-econ').textContent = calcEcon(bw.runs, bw.balls).toFixed(2);
}

function renderPartnership(innings) {
    document.getElementById('partnership-runs').textContent = innings.currentPartnership.runs;
    document.getElementById('partnership-balls').textContent = innings.currentPartnership.balls;
}

function renderLastSixBalls(innings) {
    const container = document.getElementById('last-six-balls');
    container.innerHTML = '';
    const allDeliveries = innings.deliveries;
    const lastSix = allDeliveries.slice(-6);

    lastSix.forEach(d => {
        container.appendChild(createBallChip(d));
    });
}

function renderCurrentOver(innings) {
    const container = document.getElementById('current-over-timeline');
    container.innerHTML = '';

    if (innings.currentOverDeliveries.length === 0) {
        container.innerHTML = '<span class="empty-over-msg">No deliveries yet</span>';
        return;
    }

    innings.currentOverDeliveries.forEach((d, i) => {
        const chip = createBallChip(d);
        chip.addEventListener('click', () => showBallDetailModal(d));
        container.appendChild(chip);
    });
}

function renderRecentOvers(innings) {
    const container = document.getElementById('recent-overs-list');
    container.innerHTML = '';

    if (innings.completedOvers.length === 0) {
        container.innerHTML = '<span class="empty-over-msg">No completed overs</span>';
        return;
    }

    // Show most recent first
    for (let i = innings.completedOvers.length - 1; i >= 0; i--) {
        const over = innings.completedOvers[i];
        const overNum = i + 1;

        const accordion = document.createElement('div');
        accordion.className = 'over-accordion';

        const header = document.createElement('div');
        header.className = 'over-accordion-header';
        header.innerHTML = `
            <span class="over-accordion-label">Over ${overNum}</span>
            <span class="over-accordion-summary">
                <span>${over.bowlerName}</span>
                <span class="over-accordion-runs">${over.runs} runs</span>
                <span class="over-accordion-arrow">▼</span>
            </span>
        `;
        header.addEventListener('click', () => accordion.classList.toggle('open'));

        const body = document.createElement('div');
        body.className = 'over-accordion-body';
        const chips = document.createElement('div');
        chips.className = 'over-accordion-chips';
        over.deliveries.forEach(d => {
            const chip = createBallChip(d);
            chip.addEventListener('click', (e) => {
                e.stopPropagation();
                showBallDetailModal(d);
            });
            chips.appendChild(chip);
        });
        body.appendChild(chips);

        accordion.appendChild(header);
        accordion.appendChild(body);
        container.appendChild(accordion);
    }
}

function renderStatistics(innings) {
    document.getElementById('stat-runs').textContent = innings.totalRuns;
    document.getElementById('stat-wickets').textContent = innings.totalWickets;
    document.getElementById('stat-overs').textContent = formatOvers(innings.totalBalls);
    document.getElementById('stat-rr').textContent = calcRunRate(innings.totalRuns, innings.totalBalls).toFixed(2);

    // Boundaries: count fours and sixes
    let fours = 0, sixes = 0, dots = 0;
    innings.deliveries.forEach(d => {
        if (d.batsmanRuns === 4 && !d.isBye && !d.isLegBye) fours++;
        if (d.batsmanRuns === 6 && !d.isBye && !d.isLegBye) sixes++;
        if (d.totalRuns === 0 && d.isLegal) dots++;
    });
    document.getElementById('stat-boundaries').textContent = `${fours}×4, ${sixes}×6`;
    document.getElementById('stat-dots').textContent = dots;

    const totalExtras = innings.extras.wides + innings.extras.noBalls + innings.extras.byes + innings.extras.legByes + innings.extras.penalties;
    document.getElementById('stat-extras').textContent = totalExtras;
    document.getElementById('stat-partnership').textContent = innings.currentPartnership.runs;
}

function renderScorecard(innings) {
    // Batting
    const battingBody = document.getElementById('sc-batting-body');
    battingBody.innerHTML = '';
    innings.batsmen.forEach(b => {
        const tr = document.createElement('tr');
        tr.className = b.isOut ? 'batsman-out' : 'batsman-not-out';
        tr.innerHTML = `
            <td class="col-name">${b.name}${!b.isOut ? ' *' : ''}</td>
            <td>${b.runs}</td>
            <td>${b.balls}</td>
            <td>${b.fours}</td>
            <td>${b.sixes}</td>
            <td>${calcSR(b.runs, b.balls).toFixed(1)}</td>
            <td class="col-dismissal">${b.isOut ? b.dismissal : 'not out'}</td>
        `;
        battingBody.appendChild(tr);
    });

    // Bowling
    const bowlingBody = document.getElementById('sc-bowling-body');
    bowlingBody.innerHTML = '';
    innings.bowlers.forEach(b => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td class="col-name">${b.name}</td>
            <td>${formatOvers(b.balls)}</td>
            <td>${b.maidens}</td>
            <td>${b.runs}</td>
            <td>${b.wickets}</td>
            <td>${calcEcon(b.runs, b.balls).toFixed(2)}</td>
        `;
        bowlingBody.appendChild(tr);
    });

    // Extras
    document.getElementById('sc-wides').textContent = innings.extras.wides;
    document.getElementById('sc-noballs').textContent = innings.extras.noBalls;
    document.getElementById('sc-byes').textContent = innings.extras.byes;
    document.getElementById('sc-legbyes').textContent = innings.extras.legByes;
    document.getElementById('sc-penalties').textContent = innings.extras.penalties;
    const totalExtras = innings.extras.wides + innings.extras.noBalls + innings.extras.byes + innings.extras.legByes + innings.extras.penalties;
    document.getElementById('sc-total-extras').textContent = totalExtras;

    // Fall of Wickets
    const fowList = document.getElementById('fow-list');
    fowList.innerHTML = '';
    if (innings.fallOfWickets.length === 0) {
        fowList.innerHTML = '<span class="empty-over-msg">No wickets fallen</span>';
    } else {
        innings.fallOfWickets.forEach((fow, i) => {
            const item = document.createElement('div');
            item.className = 'fow-item';
            item.innerHTML = `
                <span class="fow-score">${fow.score}</span>
                <span class="fow-batsman">${fow.batsman}</span>
                <span class="fow-over">${fow.overs} ov</span>
            `;
            fowList.appendChild(item);
        });
    }
}

// ─── Ball Chip Creator ───
function createBallChip(delivery) {
    const chip = document.createElement('span');
    chip.className = 'ball-chip';

    let label = '';
    let cssClass = '';

    if (delivery.isWicket) {
        label = 'W';
        cssClass = 'wicket';
    } else if (delivery.isWide) {
        label = 'WD';
        cssClass = 'wide';
        if (delivery.extraRuns > 0) label = `WD+${delivery.extraRuns}`;
    } else if (delivery.isNoBall) {
        label = 'NB';
        cssClass = 'noball';
        const total = delivery.batsmanRuns + delivery.extraRuns;
        if (total > 0) label = `NB+${total}`;
    } else if (delivery.isLegBye) {
        label = `LB`;
        cssClass = 'legbye';
        if (delivery.extraRuns > 0) label = `${delivery.extraRuns}LB`;
    } else if (delivery.isBye) {
        label = `BY`;
        cssClass = 'bye';
        if (delivery.extraRuns > 0) label = `${delivery.extraRuns}BY`;
    } else if (delivery.batsmanRuns === 0) {
        label = '0';
        cssClass = 'dot';
    } else {
        label = delivery.batsmanRuns.toString();
        cssClass = `run-${delivery.batsmanRuns}`;
    }

    chip.textContent = label;
    chip.classList.add(cssClass);

    return chip;
}

// ═══════════════════════════════════════════════════════════
// SCORECARD TABS
// ═══════════════════════════════════════════════════════════

function initScorecardTabs() {
    document.querySelectorAll('.sc-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            document.querySelectorAll('.sc-tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.sc-pane').forEach(p => p.classList.remove('active'));
            tab.classList.add('active');
            document.getElementById(`sc-${tab.dataset.tab}`).classList.add('active');
        });
    });
}

// ═══════════════════════════════════════════════════════════
// EVENT LISTENERS
// ═══════════════════════════════════════════════════════════

function initEventListeners() {
    // Wicket toggle
    document.getElementById('wicket-toggle').addEventListener('change', (e) => {
        state.currentBall.isWicket = e.target.checked;
        const label = document.getElementById('wicket-toggle-label');
        const grid = document.getElementById('dismissal-grid');

        if (e.target.checked) {
            label.textContent = 'WICKET!';
            label.style.color = 'var(--danger)';
            grid.classList.remove('hidden');
        } else {
            label.textContent = 'No Wicket';
            label.style.color = 'var(--text-secondary)';
            grid.classList.add('hidden');
            document.getElementById('runout-runs-container').classList.add('hidden');
            state.currentBall.dismissalType = '';
            state.currentBall.runoutRuns = 0;
            document.querySelectorAll('.dismissal-btn').forEach(b => b.classList.remove('selected'));
        }
        updateBallSummary();
    });

    // Bottom bar buttons
    document.getElementById('save-btn').addEventListener('click', saveDelivery);
    document.getElementById('undo-btn').addEventListener('click', undoLastBall);
    document.getElementById('end-innings-btn').addEventListener('click', endInnings);
    document.getElementById('prev-ball-btn').addEventListener('click', showPreviousBallModal);
    document.getElementById('settings-btn').addEventListener('click', showSettingsModal);

    // Close modal on overlay click (outside the card)
    document.getElementById('modal-overlay').addEventListener('click', (e) => {
        if (e.target === document.getElementById('modal-overlay')) {
            // Only allow closing modals that aren't critical
            if (state.phase === 'batting') {
                hideModal();
            }
        }
    });
}

// ═══════════════════════════════════════════════════════════
// INITIALIZATION
// ═══════════════════════════════════════════════════════════

document.addEventListener('DOMContentLoaded', () => {
    initSetupScreen();
    initEventListeners();
    initScorecardTabs();

    // Try to restore from localStorage
    const hasState = loadState();

    if (hasState && state.phase !== 'setup') {
        switchToScoringScreen();
    } else {
        state = createDefaultState();
        switchToSetupScreen();
    }
});

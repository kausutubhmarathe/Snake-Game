/**
 * script.js  —  Snake Game  |  Full Game Logic
 * ============================================================
 * Sections:
 *   1.  Configuration Constants
 *   2.  Game State
 *   3.  DOM Reference Cache
 *   4.  Canvas Setup & Resize
 *   5.  Grid & Background Renderer
 *   6.  Snake Renderer
 *   7.  Food Renderer (with glow + particle burst)
 *   8.  Particle System
 *   9.  Snake Logic (spawn, move, grow, collision)
 *   10. Food Logic (spawn, eat)
 *   11. Score & Level Logic
 *   12. Game State Machine (IDLE → RUNNING → PAUSED → GAME_OVER)
 *   13. Game Loop (requestAnimationFrame-based with fixed timestep)
 *   14. HUD Updaters
 *   15. Overlay Helpers
 *   16. Keyboard Input
 *   17. Touch / Swipe Input
 *   18. Window Resize Handler
 *   19. Initialisation
 * ============================================================
 */

'use strict';

/* ============================================================
   1. CONFIGURATION CONSTANTS
   ============================================================ */
const CONFIG = {
  GRID_COLS:        20,           // number of columns
  GRID_ROWS:        20,           // number of rows

  CANVAS_BG:        '#0a0a14',   // board background
  GRID_LINE_COLOR:  'rgba(255,255,255,0.025)',

  // Snake colours
  SNAKE_HEAD:       '#22d87a',
  SNAKE_BODY_START: '#1db866',   // gradient start (near head)
  SNAKE_BODY_END:   '#0d6e3a',   // gradient end   (tail)
  SNAKE_STROKE:     '#0a0a14',   // gap between segments
  SNAKE_RADIUS:     4,           // corner radius of each segment (px)

  // Eye details
  EYE_WHITE:        '#e8f8ef',
  EYE_PUPIL:        '#0a2e1a',

  // Food colours
  FOOD_FILL:        '#ff5f6d',
  FOOD_GLOW:        'rgba(255, 95, 109, 0.55)',
  FOOD_INNER:       '#ffaaae',

  // Speed: ms per tick (lower = faster)
  SPEED_BASE:       180,         // Level 1 speed
  SPEED_MIN:        60,          // fastest possible (Level 10+)
  SPEED_STEP:       12,          // ms removed per level

  // Scoring
  POINTS_PER_FOOD:  10,
  FOOD_PER_LEVEL:   5,           // foods eaten before levelling up

  // Particles
  PARTICLE_COUNT:   14,
  PARTICLE_LIFE:    700,         // ms particles live

  // localStorage key
  LS_HIGH_SCORE:    'snakeHighScore',
};

/* Speed formula: clamp between SPEED_MIN and SPEED_BASE */
function speedForLevel(level) {
  return Math.max(CONFIG.SPEED_MIN, CONFIG.SPEED_BASE - (level - 1) * CONFIG.SPEED_STEP);
}

/* ============================================================
   2. GAME STATE
   Single mutable object — mutate in-place, never reassign.
   ============================================================ */
const STATE = {
  // State machine
  phase: 'IDLE',          // 'IDLE' | 'RUNNING' | 'PAUSED' | 'GAME_OVER'

  // Snake
  snake:    [],           // [{x, y}, …]  head is index 0
  dir:      { x: 1, y: 0 },
  nextDir:  { x: 1, y: 0 },  // queued direction (applied on next tick)

  // Food
  food:     { x: 0, y: 0 },

  // Scoring
  score:    0,
  best:     0,
  level:    1,
  foodEaten: 0,           // counter within current level

  // Timing
  lastTick:  0,           // timestamp of last snake move
  tickSpeed: CONFIG.SPEED_BASE,

  // Particles
  particles: [],

  // Food pulse animation
  foodPulse: 0,           // 0..1 oscillates with time

  // Touch tracking
  touchStartX: 0,
  touchStartY: 0,
};

/* ============================================================
   3. DOM REFERENCE CACHE
   ============================================================ */
const DOM = {
  canvas:       /** @type {HTMLCanvasElement} */ (document.getElementById('game-canvas')),
  overlay:      document.getElementById('game-overlay'),
  overlayTitle: document.getElementById('overlay-title'),
  overlayMsg:   document.getElementById('overlay-message'),
  overlayEmoji: document.querySelector('.overlay-emoji'),
  btnStart:     document.getElementById('btn-start'),
  scoreEl:      document.getElementById('current-score'),
  bestEl:       document.getElementById('high-score'),
  levelEl:      document.getElementById('current-level'),
};

/* ============================================================
   4. CANVAS SETUP & RESIZE
   ============================================================ */
let ctx;          // CanvasRenderingContext2D — set in init()
let CELL_W = 0;   // pixel width  of one grid cell
let CELL_H = 0;   // pixel height of one grid cell
let CVS_W  = 0;   // logical canvas width  (CSS pixels)
let CVS_H  = 0;   // logical canvas height (CSS pixels)

/**
 * Sync canvas internal buffer to its CSS size.
 * Must be called on startup and whenever the window resizes.
 */
function syncCanvasSize() {
  const dpr  = window.devicePixelRatio || 1;
  const rect = DOM.canvas.getBoundingClientRect();

  CVS_W = rect.width;
  CVS_H = rect.height;

  DOM.canvas.width  = Math.round(rect.width  * dpr);
  DOM.canvas.height = Math.round(rect.height * dpr);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);  // reset transform then apply DPR

  CELL_W = CVS_W / CONFIG.GRID_COLS;
  CELL_H = CVS_H / CONFIG.GRID_ROWS;
}

/* ============================================================
   5. GRID & BACKGROUND RENDERER
   ============================================================ */

/** Draw the board background and faint grid lines. */
function drawBackground() {
  ctx.fillStyle = CONFIG.CANVAS_BG;
  ctx.fillRect(0, 0, CVS_W, CVS_H);

  ctx.strokeStyle = CONFIG.GRID_LINE_COLOR;
  ctx.lineWidth   = 0.5;

  for (let c = 1; c < CONFIG.GRID_COLS; c++) {
    ctx.beginPath();
    ctx.moveTo(c * CELL_W, 0);
    ctx.lineTo(c * CELL_W, CVS_H);
    ctx.stroke();
  }
  for (let r = 1; r < CONFIG.GRID_ROWS; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * CELL_H);
    ctx.lineTo(CVS_W, r * CELL_H);
    ctx.stroke();
  }
}

/* ============================================================
   6. SNAKE RENDERER
   ============================================================ */

/**
 * Draw a single rounded-rect segment at grid position (gx, gy).
 * @param {number} gx   - grid column
 * @param {number} gy   - grid row
 * @param {string} fill - CSS colour
 * @param {number} [padding=1] - inset from cell edge in px
 */
function drawSegment(gx, gy, fill, padding = 1) {
  const x = gx * CELL_W + padding;
  const y = gy * CELL_H + padding;
  const w = CELL_W - padding * 2;
  const h = CELL_H - padding * 2;
  const r = CONFIG.SNAKE_RADIUS;

  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

/**
 * Draw snake eyes on the head segment.
 * Eyes are offset toward the current direction.
 */
function drawEyes() {
  const head = STATE.snake[0];
  const cx = head.x * CELL_W + CELL_W / 2;
  const cy = head.y * CELL_H + CELL_H / 2;
  const { x: dx, y: dy } = STATE.dir;

  // Perpendicular axis for eye spacing
  const px = dy;   // if moving horizontal, eyes are spaced vertically
  const py = -dx;

  const eyeOffset  = CELL_W * 0.22;   // distance from centre
  const forwardOff = CELL_W * 0.12;   // eyes pushed toward facing direction
  const eyeR       = Math.max(1.5, CELL_W * 0.1);
  const pupilR     = eyeR * 0.55;

  for (const side of [-1, 1]) {
    const ex = cx + px * side * eyeOffset + dx * forwardOff;
    const ey = cy + py * side * eyeOffset + dy * forwardOff;

    // White
    ctx.fillStyle = CONFIG.EYE_WHITE;
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR, 0, Math.PI * 2);
    ctx.fill();

    // Pupil (offset slightly further forward)
    ctx.fillStyle = CONFIG.EYE_PUPIL;
    ctx.beginPath();
    ctx.arc(ex + dx * pupilR * 0.5, ey + dy * pupilR * 0.5, pupilR, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Render the entire snake with a gradient from head to tail. */
function drawSnake() {
  const len = STATE.snake.length;

  for (let i = len - 1; i >= 0; i--) {
    const seg = STATE.snake[i];

    // Colour: interpolate green gradient from tail (i=len-1) to head (i=0)
    const t    = len > 1 ? (len - 1 - i) / (len - 1) : 0; // 0 = head, 1 = tail
    const fill = i === 0 ? CONFIG.SNAKE_HEAD : lerpColor(CONFIG.SNAKE_BODY_START, CONFIG.SNAKE_BODY_END, t);

    // Subtle inner shadow to give depth to body segments
    const pad = i === 0 ? 0.5 : 1;
    drawSegment(seg.x, seg.y, fill, pad);
  }

  // Eyes on head (only when running or paused)
  if (STATE.phase === 'RUNNING' || STATE.phase === 'PAUSED') {
    drawEyes();
  }
}

/* ============================================================
   7. FOOD RENDERER
   ============================================================ */

/** Draw the food with a pulsing glow effect. */
function drawFood() {
  const { x, y } = STATE.food;
  const cx = x * CELL_W + CELL_W / 2;
  const cy = y * CELL_H + CELL_H / 2;

  // Pulse radius between 30% and 45% of cell size
  const pulse = STATE.foodPulse;  // 0..1
  const baseR  = CELL_W * 0.32;
  const glowR  = CELL_W * 0.55 + pulse * CELL_W * 0.12;

  // Outer glow
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR);
  grad.addColorStop(0,   CONFIG.FOOD_GLOW);
  grad.addColorStop(0.5, 'rgba(255,95,109,0.15)');
  grad.addColorStop(1,   'rgba(255,95,109,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
  ctx.fill();

  // Main food circle
  ctx.fillStyle = CONFIG.FOOD_FILL;
  ctx.beginPath();
  ctx.arc(cx, cy, baseR + pulse * CELL_W * 0.04, 0, Math.PI * 2);
  ctx.fill();

  // Inner highlight
  const hiR = baseR * 0.38;
  ctx.fillStyle = CONFIG.FOOD_INNER;
  ctx.beginPath();
  ctx.arc(cx - baseR * 0.2, cy - baseR * 0.2, hiR, 0, Math.PI * 2);
  ctx.fill();
}

/* ============================================================
   8. PARTICLE SYSTEM
   Particles burst out when the snake eats food.
   ============================================================ */

/**
 * Spawn a burst of particles at a grid cell position.
 * @param {number} gx
 * @param {number} gy
 */
function spawnParticles(gx, gy) {
  const cx = gx * CELL_W + CELL_W / 2;
  const cy = gy * CELL_H + CELL_H / 2;

  for (let i = 0; i < CONFIG.PARTICLE_COUNT; i++) {
    const angle = (Math.PI * 2 * i) / CONFIG.PARTICLE_COUNT + Math.random() * 0.4;
    const speed = 1.5 + Math.random() * 3;
    STATE.particles.push({
      x:    cx,
      y:    cy,
      vx:   Math.cos(angle) * speed,
      vy:   Math.sin(angle) * speed,
      life: CONFIG.PARTICLE_LIFE,
      maxLife: CONFIG.PARTICLE_LIFE,
      r:    2 + Math.random() * 3,
      hue:  Math.random() < 0.5 ? 'rgba(255,95,109,' : 'rgba(255,209,102,',
    });
  }
}

/**
 * Update and draw all active particles.
 * @param {number} dt - delta time in ms
 */
function updateParticles(dt) {
  STATE.particles = STATE.particles.filter(p => p.life > 0);

  for (const p of STATE.particles) {
    p.life -= dt;
    p.x    += p.vx;
    p.y    += p.vy;
    p.vx   *= 0.92;   // drag
    p.vy   *= 0.92;

    const alpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.hue + alpha.toFixed(2) + ')';
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * alpha, 0, Math.PI * 2);
    ctx.fill();
  }
}

/* ============================================================
   9. SNAKE LOGIC
   ============================================================ */

/** Initialise snake to 3 segments in the centre, moving right. */
function spawnSnake() {
  const midX = Math.floor(CONFIG.GRID_COLS / 2);
  const midY = Math.floor(CONFIG.GRID_ROWS / 2);
  STATE.snake = [
    { x: midX,     y: midY },
    { x: midX - 1, y: midY },
    { x: midX - 2, y: midY },
  ];
  STATE.dir     = { x: 1, y: 0 };
  STATE.nextDir = { x: 1, y: 0 };
}

/**
 * Advance the snake by one tick.
 * Returns 'ate' | 'wall' | 'self' | 'ok'
 */
function tickSnake() {
  // Commit queued direction
  STATE.dir = { ...STATE.nextDir };

  const head    = STATE.snake[0];
  const newHead = {
    x: head.x + STATE.dir.x,
    y: head.y + STATE.dir.y,
  };

  // Wall collision
  if (
    newHead.x < 0 || newHead.x >= CONFIG.GRID_COLS ||
    newHead.y < 0 || newHead.y >= CONFIG.GRID_ROWS
  ) {
    return 'wall';
  }

  // Self collision (check all body except the tip, which will move away)
  for (let i = 0; i < STATE.snake.length - 1; i++) {
    if (STATE.snake[i].x === newHead.x && STATE.snake[i].y === newHead.y) {
      return 'self';
    }
  }

  // Prepend new head
  STATE.snake.unshift(newHead);

  // Check food
  if (newHead.x === STATE.food.x && newHead.y === STATE.food.y) {
    return 'ate';      // keep tail (snake grows)
  }

  // Normal move — remove tail
  STATE.snake.pop();
  return 'ok';
}

/* ============================================================
   10. FOOD LOGIC
   ============================================================ */

/** Place food at a random unoccupied cell. */
function spawnFood() {
  let pos;
  const occupied = new Set(STATE.snake.map(s => `${s.x},${s.y}`));

  do {
    pos = {
      x: Math.floor(Math.random() * CONFIG.GRID_COLS),
      y: Math.floor(Math.random() * CONFIG.GRID_ROWS),
    };
  } while (occupied.has(`${pos.x},${pos.y}`));

  STATE.food = pos;
}

/* ============================================================
   11. SCORE & LEVEL LOGIC
   ============================================================ */

/** Called every time food is eaten. Updates score, level, speed. */
function onFoodEaten() {
  STATE.score    += CONFIG.POINTS_PER_FOOD * STATE.level;
  STATE.foodEaten++;

  // Level up every N foods
  if (STATE.foodEaten >= CONFIG.FOOD_PER_LEVEL) {
    STATE.level++;
    STATE.foodEaten = 0;
    STATE.tickSpeed = speedForLevel(STATE.level);
    flashLevelUp();
  }

  // Update best score
  if (STATE.score > STATE.best) {
    STATE.best = STATE.score;
    localStorage.setItem(CONFIG.LS_HIGH_SCORE, STATE.best);
  }

  updateHUD();
}

/** Brief visual flash when level increases. */
function flashLevelUp() {
  DOM.levelEl.parentElement.classList.add('level-flash');
  setTimeout(() => DOM.levelEl.parentElement.classList.remove('level-flash'), 600);
}

/* ============================================================
   12. GAME STATE MACHINE
   ============================================================ */

/** Transition to RUNNING state (fresh game). */
function startGame() {
  STATE.phase     = 'RUNNING';
  STATE.score     = 0;
  STATE.level     = 1;
  STATE.foodEaten = 0;
  STATE.tickSpeed = speedForLevel(1);
  STATE.lastTick  = performance.now();
  STATE.particles = [];

  spawnSnake();
  spawnFood();
  updateHUD();
  hideOverlay();
}

/** Toggle PAUSED ↔ RUNNING. */
function togglePause() {
  if (STATE.phase === 'RUNNING') {
    STATE.phase = 'PAUSED';
    showOverlay('Paused', 'Press <kbd>Space</kbd> or tap <b>Resume</b> to continue', 'Resume', '⏸');
  } else if (STATE.phase === 'PAUSED') {
    STATE.phase    = 'RUNNING';
    STATE.lastTick = performance.now(); // reset tick to prevent warp
    hideOverlay();
  }
}

/** Transition to GAME_OVER state. */
function endGame() {
  STATE.phase = 'GAME_OVER';
  showOverlay(
    'Game Over',
    `You scored <strong>${STATE.score}</strong> point${STATE.score !== 1 ? 's' : ''}!<br>Best: <strong>${STATE.best}</strong>`,
    'Play Again',
    '💀'
  );
}

/** Central action fired by button or Space key. */
function primaryAction() {
  switch (STATE.phase) {
    case 'IDLE':
    case 'GAME_OVER': startGame(); break;
    case 'RUNNING':
    case 'PAUSED':    togglePause(); break;
  }
}

/* ============================================================
   13. GAME LOOP (requestAnimationFrame + fixed timestep)
   ============================================================ */

/**
 * Main render + update loop.
 * @param {DOMHighResTimeStamp} now
 */
function gameLoop(now) {
  requestAnimationFrame(gameLoop);

  const dt = now - (STATE._lastFrame || now);
  STATE._lastFrame = now;

  // Advance food pulse animation (always runs)
  STATE.foodPulse = (Math.sin(now * 0.003) + 1) / 2;  // 0..1

  // ---- Draw frame ----
  drawBackground();

  if (STATE.phase === 'RUNNING' || STATE.phase === 'PAUSED' || STATE.phase === 'GAME_OVER') {
    drawFood();
    drawSnake();
  }

  updateParticles(dt);

  // ---- Tick logic (only when running) ----
  if (STATE.phase === 'RUNNING') {
    const elapsed = now - STATE.lastTick;

    if (elapsed >= STATE.tickSpeed) {
      STATE.lastTick = now;

      const result = tickSnake();

      if (result === 'ate') {
        spawnParticles(STATE.food.x, STATE.food.y);
        onFoodEaten();
        spawnFood();
      } else if (result === 'wall' || result === 'self') {
        // Death flash: briefly show red screen
        ctx.fillStyle = 'rgba(255,80,80,0.18)';
        ctx.fillRect(0, 0, CVS_W, CVS_H);
        endGame();
      }
    }
  }
}

/* ============================================================
   14. HUD UPDATERS
   ============================================================ */

function updateHUD() {
  setHUDValue(DOM.scoreEl, STATE.score);
  setHUDValue(DOM.bestEl,  STATE.best);
  setHUDValue(DOM.levelEl, STATE.level);
}

/**
 * Update a HUD element and trigger pop animation.
 * @param {HTMLElement} el
 * @param {number|string} value
 */
function setHUDValue(el, value) {
  el.textContent = value;
  el.classList.remove('pop');
  void el.offsetWidth;
  el.classList.add('pop');
  setTimeout(() => el.classList.remove('pop'), 260);
}

/* ============================================================
   15. OVERLAY HELPERS
   ============================================================ */

/**
 * @param {string} title
 * @param {string} message  - may contain HTML
 * @param {string} [btnLabel='Start Game']
 * @param {string} [emoji='🐍']
 */
function showOverlay(title, message, btnLabel = 'Start Game', emoji = '🐍') {
  DOM.overlayTitle.textContent  = title;
  DOM.overlayMsg.innerHTML      = message;
  DOM.btnStart.textContent      = btnLabel;
  DOM.overlayEmoji.textContent  = emoji;

  // Re-trigger the slide-in animation
  DOM.overlay.classList.remove('hidden', 'overlay--no-anim');
  void DOM.overlay.offsetWidth;
  DOM.overlay.classList.remove('hidden');
}

function hideOverlay() {
  DOM.overlay.classList.add('hidden');
}

/* ============================================================
   16. KEYBOARD INPUT
   ============================================================ */

const DIR = {
  ArrowUp:    { x: 0,  y: -1 },
  ArrowDown:  { x: 0,  y:  1 },
  ArrowLeft:  { x: -1, y:  0 },
  ArrowRight: { x: 1,  y:  0 },
  w:          { x: 0,  y: -1 },
  s:          { x: 0,  y:  1 },
  a:          { x: -1, y:  0 },
  d:          { x: 1,  y:  0 },
};

function handleKeyDown(e) {
  // Direction keys
  if (DIR[e.key]) {
    e.preventDefault();
    const newDir = DIR[e.key];
    // Prevent reversing into itself
    if (newDir.x !== -STATE.dir.x || newDir.y !== -STATE.dir.y) {
      STATE.nextDir = newDir;
    }
    // If idle or game over, auto-start
    if (STATE.phase === 'IDLE' || STATE.phase === 'GAME_OVER') {
      startGame();
      STATE.nextDir = newDir;
    }
    return;
  }

  // Space / Enter = primary action
  if (e.key === ' ' || e.key === 'Spacebar' || e.key === 'Enter') {
    e.preventDefault();
    primaryAction();
  }

  // P / Escape = pause
  if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
    if (STATE.phase === 'RUNNING' || STATE.phase === 'PAUSED') {
      e.preventDefault();
      togglePause();
    }
  }
}

/* ============================================================
   17. TOUCH / SWIPE INPUT
   ============================================================ */

function handleTouchStart(e) {
  const t = e.changedTouches[0];
  STATE.touchStartX = t.clientX;
  STATE.touchStartY = t.clientY;
}

function handleTouchEnd(e) {
  const t   = e.changedTouches[0];
  const dx  = t.clientX - STATE.touchStartX;
  const dy  = t.clientY - STATE.touchStartY;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  // Minimum swipe distance to register
  if (Math.max(absDx, absDy) < 15) return;

  let newDir;
  if (absDx > absDy) {
    newDir = dx > 0 ? DIR.ArrowRight : DIR.ArrowLeft;
  } else {
    newDir = dy > 0 ? DIR.ArrowDown : DIR.ArrowUp;
  }

  // Prevent 180° reversal
  if (newDir.x !== -STATE.dir.x || newDir.y !== -STATE.dir.y) {
    STATE.nextDir = newDir;
  }

  if (STATE.phase === 'IDLE' || STATE.phase === 'GAME_OVER') {
    startGame();
    STATE.nextDir = newDir;
  }
}

/* ============================================================
   UTILITY — Linear colour interpolation (hex or rgb)
   ============================================================ */

/**
 * Interpolate between two hex colours.
 * @param {string} a - '#rrggbb'
 * @param {string} b - '#rrggbb'
 * @param {number} t - 0..1
 * @returns {string}
 */
function lerpColor(a, b, t) {
  const ah = parseInt(a.slice(1), 16);
  const bh = parseInt(b.slice(1), 16);
  const ar = (ah >> 16) & 0xff, ag = (ah >> 8) & 0xff, ab = ah & 0xff;
  const br = (bh >> 16) & 0xff, bg = (bh >> 8) & 0xff, bb = bh & 0xff;
  const rr = Math.round(ar + (br - ar) * t);
  const rg = Math.round(ag + (bg - ag) * t);
  const rb = Math.round(ab + (bb - ab) * t);
  return `rgb(${rr},${rg},${rb})`;
}

/* ============================================================
   18. WINDOW RESIZE HANDLER
   ============================================================ */

function debounce(fn, delay) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

/* ============================================================
   19. INITIALISATION
   ============================================================ */

function init() {
  // Canvas context
  ctx = DOM.canvas.getContext('2d');
  syncCanvasSize();

  // Load persisted high score
  STATE.best = parseInt(localStorage.getItem(CONFIG.LS_HIGH_SCORE) || '0', 10);
  updateHUD();

  // Welcome overlay
  showOverlay('Ready?', 'Press <kbd>Space</kbd>, use <kbd>↑↓←→</kbd> or swipe to start', 'Start Game', '🐍');

  // Events
  DOM.btnStart.addEventListener('click', primaryAction);
  document.addEventListener('keydown', handleKeyDown);
  DOM.canvas.addEventListener('touchstart', handleTouchStart, { passive: true });
  DOM.canvas.addEventListener('touchend',   handleTouchEnd,   { passive: true });

  // D-pad buttons (mobile on-screen controls)
  const dpadMap = {
    'dpad-up':    DIR.ArrowUp,
    'dpad-down':  DIR.ArrowDown,
    'dpad-left':  DIR.ArrowLeft,
    'dpad-right': DIR.ArrowRight,
  };

  Object.entries(dpadMap).forEach(([id, newDir]) => {
    const btn = document.getElementById(id);
    if (!btn) return;

    // Helper: send direction command
    const sendDir = (e) => {
      e.preventDefault();
      if (newDir.x !== -STATE.dir.x || newDir.y !== -STATE.dir.y) {
        STATE.nextDir = newDir;
      }
      if (STATE.phase === 'IDLE' || STATE.phase === 'GAME_OVER') {
        startGame();
        STATE.nextDir = newDir;
      } else if (STATE.phase === 'PAUSED') {
        togglePause();          // auto-resume when d-pad pressed while paused
      }
    };

    // Visual press feedback
    const pressOn  = () => btn.classList.add('pressed');
    const pressOff = () => btn.classList.remove('pressed');

    btn.addEventListener('touchstart',  (e) => { pressOn();  sendDir(e); }, { passive: false });
    btn.addEventListener('touchend',    pressOff, { passive: true });
    btn.addEventListener('mousedown',   (e) => { pressOn();  sendDir(e); });
    btn.addEventListener('mouseup',     pressOff);
    btn.addEventListener('mouseleave',  pressOff);
  });

  // Resize
  window.addEventListener('resize', debounce(() => {
    syncCanvasSize();
  }, 150));

  // Kick off render loop
  requestAnimationFrame(gameLoop);
}

// Boot
init();

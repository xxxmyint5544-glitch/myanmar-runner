/**
 * game.js — Myanmar Runner
 * -----------------------------------------------------------------------
 * Complete endless-runner game logic in one file:
 *   - Responsive canvas setup (handles resize + devicePixelRatio)
 *   - Player: auto-run, tap-to-jump, gravity, ground collision
 *   - Obstacles & coins spawned ahead of the player, scrolled toward it
 *   - AABB collision detection (obstacles = game over, coins = collect)
 *   - Score counter + best-score persistence
 *   - Start / Game Over screens, Restart button
 *   - Touch, mouse, and keyboard input
 *
 * No external libraries — vanilla JS (ES6), plain <canvas> 2D rendering.
 * -----------------------------------------------------------------------
 */

(function () {
  'use strict';

  // =======================================================================
  // Setup: canvas, context, DOM references
  // =======================================================================

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  const scoreEl = document.getElementById('score');
  const coinsEl = document.getElementById('coins');
  const startScreen = document.getElementById('start-screen');
  const gameoverScreen = document.getElementById('gameover-screen');
  const finalScoreEl = document.getElementById('final-score');
  const bestScoreEl = document.getElementById('best-score');
  const startBtn = document.getElementById('start-btn');
  const restartBtn = document.getElementById('restart-btn');

  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let width = 0;
  let height = 0;

  function resizeCanvas() {
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    groundY = height - Math.max(60, height * 0.16);
    if (player) {
      player.groundY = groundY;
      if (player.isGrounded) player.y = groundY - player.height;
    }
  }

  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', () => setTimeout(resizeCanvas, 50));

  // =======================================================================
  // Game state
  // =======================================================================

  const STATE = { READY: 'ready', RUNNING: 'running', GAMEOVER: 'gameover' };
  let state = STATE.READY;

  let groundY = 0;
  let camera = { x: 0 };
  let score = 0;
  let coinCount = 0;
  let bestScore = Number(localStorage.getItem('myanmarRunner.bestScore') || 0);
  let speedMultiplier = 1;
  const MAX_SPEED_MULTIPLIER = 2.1;
  const DIFFICULTY_RAMP = 0.00004;

  let player = null;
  let obstacles = [];
  let coins = [];
  let nextObstacleX = 700;
  let nextCoinX = 400;

  // =======================================================================
  // Player class: auto-run, jump, gravity, ground collision
  // =======================================================================

  class Player {
    constructor(groundY) {
      this.width = 44;
      this.height = 60;
      this.worldX = 0;          // world-space X (auto-run distance traveled)
      this.screenX = 90;        // fixed screen X — camera scrolls the world instead
      this.groundY = groundY;
      this.y = groundY - this.height;

      this.velocityY = 0;
      this.gravity = 2200;
      this.jumpForce = -820;
      this.runSpeed = 320;

      this.isGrounded = true;
      this.isAlive = true;

      this.scaleX = 1;
      this.scaleY = 1;
    }

    jump() {
      if (this.isGrounded && this.isAlive) {
        this.velocityY = this.jumpForce;
        this.isGrounded = false;
      }
    }

    update(dt, speedMult) {
      if (!this.isAlive) return;

      this.worldX += this.runSpeed * speedMult * dt;

      this.velocityY += this.gravity * dt;
      this.y += this.velocityY * dt;

      const floorY = this.groundY - this.height;
      if (this.y >= floorY) {
        this.y = floorY;
        this.velocityY = 0;
        if (!this.isGrounded) {
          this.isGrounded = true;
          this.scaleX = 1.15;
          this.scaleY = 0.85;
        }
      } else {
        this.isGrounded = false;
      }

      // Ease landing squash back to normal (simple visual juice)
      const ease = Math.min(10 * dt, 1);
      this.scaleX += (1 - this.scaleX) * ease;
      this.scaleY += (1 - this.scaleY) * ease;
    }

    getHitbox() {
      const inset = 6;
      return {
        x: this.worldX + inset,
        y: this.y + inset,
        width: this.width - inset * 2,
        height: this.height - inset * 2
      };
    }

    kill() {
      this.isAlive = false;
    }

    draw(ctx) {
      ctx.save();
      const cx = this.screenX + this.width / 2;
      const cy = this.y + this.height / 2;
      ctx.translate(cx, cy);
      ctx.scale(this.scaleX, this.scaleY);
      ctx.translate(-this.width / 2, -this.height / 2);

      ctx.fillStyle = this.isAlive ? '#ffd23f' : '#8a8a8a';
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.fillStyle = '#22242f';
      ctx.fillRect(this.width - 13, 11, 8, 8);

      ctx.restore();
    }
  }

  // =======================================================================
  // Obstacle class
  // =======================================================================

  class Obstacle {
    constructor(worldX, groundY, type) {
      this.type = type;
      this.worldX = worldX;
      const sizes = {
        crate: { w: 40, h: 40 },
        spike: { w: 34, h: 30 },
        block: { w: 40, h: 70 }
      };
      const s = sizes[type] || sizes.crate;
      this.width = s.w;
      this.height = s.h;
      this.y = groundY - this.height;
      this.markedForRemoval = false;
    }

    getHitbox() {
      return { x: this.worldX, y: this.y, width: this.width, height: this.height };
    }

    updateCulling(cameraX) {
      if (this.worldX + this.width < cameraX - 200) this.markedForRemoval = true;
    }

    draw(ctx, cameraX) {
      const screenX = this.worldX - cameraX;
      ctx.fillStyle = this.type === 'spike' ? '#e74c3c' : '#7f5539';
      if (this.type === 'spike') {
        ctx.beginPath();
        ctx.moveTo(screenX, this.y + this.height);
        ctx.lineTo(screenX + this.width / 2, this.y);
        ctx.lineTo(screenX + this.width, this.y + this.height);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillRect(screenX, this.y, this.width, this.height);
        ctx.strokeStyle = 'rgba(0,0,0,0.25)';
        ctx.strokeRect(screenX, this.y, this.width, this.height);
      }
    }

    static randomType() {
      const types = ['crate', 'spike', 'block'];
      return types[Math.floor(Math.random() * types.length)];
    }
  }

  // =======================================================================
  // Coin class
  // =======================================================================

  class Coin {
    constructor(worldX, y) {
      this.worldX = worldX;
      this.baseY = y;
      this.y = y;
      this.radius = 12;
      this.collected = false;
      this.markedForRemoval = false;
      this.bobTimer = Math.random() * Math.PI * 2;
    }

    getHitbox() {
      return {
        x: this.worldX - this.radius,
        y: this.y - this.radius,
        width: this.radius * 2,
        height: this.radius * 2
      };
    }

    update(dt) {
      this.bobTimer += dt * 3;
      this.y = this.baseY + Math.sin(this.bobTimer) * 6;
    }

    updateCulling(cameraX) {
      if (this.worldX + this.radius < cameraX - 200) this.markedForRemoval = true;
    }

    collect() {
      this.collected = true;
      this.markedForRemoval = true;
    }

    draw(ctx, cameraX) {
      if (this.collected) return;
      const screenX = this.worldX - cameraX;
      ctx.save();
      ctx.fillStyle = '#ffd23f';
      ctx.strokeStyle = '#c9a220';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(screenX, this.y, this.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // =======================================================================
  // Collision helper
  // =======================================================================

  function intersects(a, b) {
    return (
      a.x < b.x + b.width &&
      a.x + a.width > b.x &&
      a.y < b.y + b.height &&
      a.y + a.height > b.y
    );
  }

  function randRange(min, max) {
    return min + Math.random() * (max - min);
  }

  // =======================================================================
  // Game flow
  // =======================================================================

  function resetGame() {
    player = new Player(groundY);
    obstacles = [];
    coins = [];
    camera.x = 0;
    score = 0;
    coinCount = 0;
    speedMultiplier = 1;
    nextObstacleX = 700;
    nextCoinX = 400;
    scoreEl.textContent = '0';
    coinsEl.textContent = '0';
  }

  function startGame() {
    resetGame();
    state = STATE.RUNNING;
    startScreen.classList.add('hidden');
    gameoverScreen.classList.add('hidden');
  }

  function endGame() {
    state = STATE.GAMEOVER;
    if (score > bestScore) {
      bestScore = score;
      localStorage.setItem('myanmarRunner.bestScore', String(bestScore));
    }
    finalScoreEl.textContent = score;
    bestScoreEl.textContent = bestScore;
    gameoverScreen.classList.remove('hidden');
  }

  startBtn.addEventListener('click', startGame);
  restartBtn.addEventListener('click', startGame);

  // =======================================================================
  // Input: touch, mouse, keyboard — all trigger jump
  // =======================================================================

  function handleJumpPress(e) {
    if (e && e.cancelable) e.preventDefault();
    if (state === STATE.RUNNING && player) {
      player.jump();
    }
  }

  canvas.addEventListener('touchstart', handleJumpPress, { passive: false });
  canvas.addEventListener('mousedown', handleJumpPress);

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code === 'ArrowUp') {
      handleJumpPress(e);
    }
  });

  // Prevent mobile browser pull-to-refresh / pinch-zoom from stealing gestures
  document.addEventListener(
    'touchmove',
    (e) => { if (e.cancelable) e.preventDefault(); },
    { passive: false }
  );

  // =======================================================================
  // Update
  // =======================================================================

  function updateSpawning() {
    const horizon = camera.x + width + 300;

    while (nextObstacleX < horizon) {
      obstacles.push(new Obstacle(nextObstacleX, groundY, Obstacle.randomType()));
      const gap = randRange(260, 520) / speedMultiplier;
      nextObstacleX += Math.max(180, gap);
    }

    while (nextCoinX < horizon) {
      const heightAbove = 40 + Math.random() * 90;
      coins.push(new Coin(nextCoinX, groundY - heightAbove));
      nextCoinX += randRange(180, 320);
    }
  }

  function checkCollisions() {
    const playerBox = player.getHitbox();

    for (const obstacle of obstacles) {
      if (intersects(playerBox, obstacle.getHitbox())) {
        player.kill();
        break;
      }
    }

    for (const coin of coins) {
      if (!coin.collected && intersects(playerBox, coin.getHitbox())) {
        coin.collect();
        coinCount += 1;
        coinsEl.textContent = coinCount;
      }
    }
  }

  function update(dt) {
    if (state !== STATE.RUNNING) return;

    speedMultiplier = Math.min(MAX_SPEED_MULTIPLIER, 1 + player.worldX * DIFFICULTY_RAMP);

    player.update(dt, speedMultiplier);
    camera.x = player.worldX - player.screenX;

    updateSpawning();

    for (const o of obstacles) o.updateCulling(camera.x);
    obstacles = obstacles.filter((o) => !o.markedForRemoval);

    for (const c of coins) { c.update(dt); c.updateCulling(camera.x); }
    coins = coins.filter((c) => !c.markedForRemoval);

    checkCollisions();

    const newScore = Math.floor((player.worldX / 100) * 10);
    if (newScore !== score) {
      score = newScore;
      scoreEl.textContent = score;
    }

    if (!player.isAlive) {
      endGame();
    }
  }

  // =======================================================================
  // Draw
  // =======================================================================

  function drawBackground() {
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    const spacing = 220;
    const offset = (camera.x * 0.3) % spacing;
    for (let i = -1; i < width / spacing + 2; i++) {
      const x = i * spacing - offset;
      ctx.beginPath();
      ctx.ellipse(x, groundY - 10, 110, 40, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawGround() {
    ctx.fillStyle = '#3a2b1f';
    ctx.fillRect(0, groundY, width, height - groundY);

    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    const spacing = 60;
    const offset = camera.x % spacing;
    for (let x = -offset; x < width; x += spacing) {
      ctx.beginPath();
      ctx.moveTo(x, groundY);
      ctx.lineTo(x - 20, height);
      ctx.stroke();
    }
  }

  function draw() {
    ctx.clearRect(0, 0, width, height);
    drawBackground();
    drawGround();
    for (const c of coins) c.draw(ctx, camera.x);
    for (const o of obstacles) o.draw(ctx, camera.x);
    if (player) player.draw(ctx);
  }

  // =======================================================================
  // Main loop — clamped delta time for stability across devices
  // =======================================================================

  const MAX_DT = 1 / 30;
  let lastTime = 0;

  function loop(timestamp) {
    if (!lastTime) lastTime = timestamp;
    let dt = (timestamp - lastTime) / 1000;
    dt = Math.min(dt, MAX_DT);
    lastTime = timestamp;

    update(dt);
    draw();

    requestAnimationFrame(loop);
  }

  // =======================================================================
  // Boot
  // =======================================================================

  resizeCanvas();
  player = new Player(groundY);
  requestAnimationFrame(loop);
})();

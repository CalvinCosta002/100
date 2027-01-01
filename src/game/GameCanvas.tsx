import React, { useEffect, useRef } from 'react';
import { LEVELS } from './levels';
import { sound } from './sound';
import { ProcessedSpriteSheets } from './spriteProcessor';
import {
  AcidMonsterAnimKey,
  BatAnimKey,
  Collectible,
  Enemy,
  FallingLeaf,
  FloatingText,
  GameHudSnapshot,
  GaryAnimKey,
  GreenMutantAnimKey,
  LevelConfig,
  Particle,
  Platform,
  Projectile,
  PurpleHoundAnimKey,
  SpriteFrame,
  TinkerNode,
} from './types';

export interface VirtualControlsState {
  left: boolean;
  right: boolean;
  jump: boolean;
  sprint: boolean;
  attack: boolean;
  acid: boolean;
  tinker: boolean;
  scan: boolean;
}

interface GameCanvasProps {
  sprites: ProcessedSpriteSheets;
  stageIndex: number;
  paused: boolean;
  runKey: number;
  virtualControlsRef: React.MutableRefObject<VirtualControlsState>;
  onHudUpdate: (hud: GameHudSnapshot) => void;
  onTransmissionFound: (title: string, message: string) => void;
  onStageComplete: (stats: { score: number; parts: number; elapsedSeconds: number }) => void;
  onGameOver: (stats: {
    score: number;
    stageIndex: number;
    fallenCharacter: 'Gary' | 'Bat';
  }) => void;
}

const DEFAULT_LOGICAL_W = 1280;
const LOGICAL_H = 720;
const GRAVITY = 1480;
const GARY_BASE_SPEED = 315;
const GARY_SPRINT_SPEED = 445;
const JUMP_VELOCITY = -625;

export const GameCanvas: React.FC<GameCanvasProps> = ({
  sprites,
  stageIndex,
  paused,
  runKey,
  virtualControlsRef,
  onHudUpdate,
  onTransmissionFound,
  onStageComplete,
  onGameOver,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const callbacksRef = useRef({
    onHudUpdate,
    onTransmissionFound,
    onStageComplete,
    onGameOver,
  });
  callbacksRef.current = {
    onHudUpdate,
    onTransmissionFound,
    onStageComplete,
    onGameOver,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let logicalW = DEFAULT_LOGICAL_W;
    const syncCanvasSize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const aspect = rect.width / rect.height;
      const nextW = Math.round(Math.max(520, Math.min(2560, LOGICAL_H * aspect)));
      if (canvas.width !== nextW) {
        canvas.width = nextW;
      }
      if (canvas.height !== LOGICAL_H) {
        canvas.height = LOGICAL_H;
      }
      logicalW = nextW;
    };
    syncCanvasSize();
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncCanvasSize) : null;
    if (resizeObserver && canvas.parentElement) {
      resizeObserver.observe(canvas.parentElement);
    }

    const level = LEVELS[stageIndex] ?? LEVELS[0];

    // Deep clone mutable level structures
    const platforms: Platform[] = level.platforms.map((p) => ({ ...p }));
    const trees = level.trees.map((t) => ({ ...t }));
    const tinkerNodes: TinkerNode[] = level.tinkerNodes.map((n) => ({ ...n }));
    let nextEntityId = 1;

    const computeEnemyGateX = (
      e: LevelConfig['enemies'][number],
      allEnemies: LevelConfig['enemies']
    ): number => {
      if (e.type === 'acidLurker') {
        const pool = level.acidPools.find(
          (p) => e.x + e.w / 2 >= p.x && e.x + e.w / 2 <= p.x + p.w
        );
        if (pool) {
          const nextInSamePool = allEnemies
            .filter(
              (other) =>
                other !== e &&
                other.type === 'acidLurker' &&
                other.x > e.x &&
                other.x + other.w / 2 <= pool.x + pool.w
            )
            .sort((a, b) => a.x - b.x)[0];
          if (nextInSamePool) {
            const midPlatform = platforms
              .filter(
                (p) =>
                  p.style !== 'brokenBridge' &&
                  p.x > e.x + 20 &&
                  p.x < nextInSamePool.x
              )
              .sort((a, b) => a.x - b.x)[0];
            if (midPlatform) {
              return Math.min(
                level.worldWidth - 12,
                Math.min(midPlatform.x + midPlatform.w - 16, midPlatform.x + 84)
              );
            }
          }
          return Math.min(level.worldWidth - 12, pool.x + pool.w + 42);
        }
        return Math.min(level.worldWidth - 12, e.patrolMaxX + e.w + 35);
      }

      if (e.type === 'overseer') {
        return Math.min(level.worldWidth - 180, e.patrolMaxX + e.w + 40);
      }
      if (e.type === 'toxicSpitter') {
        return Math.min(level.worldWidth - 12, e.x + e.w + 80);
      }
      return Math.min(
        level.worldWidth - 12,
        Math.min(e.patrolMaxX + e.w + 20, e.x + e.w + 85)
      );
    };

    const enemies: Enemy[] = level.enemies.map((e) => {
      const gateX = computeEnemyGateX(e, level.enemies);
      const clampedPatrolMaxX = Math.max(
        e.patrolMinX + 8,
        Math.min(e.patrolMaxX, gateX - e.w - 14)
      );
      return {
        ...e,
        id: nextEntityId++,
        vx: e.facing * (e.type === 'radHound' ? 115 : e.type === 'overseer' ? 85 : 68),
        vy: 0,
        hurtTimer: 0,
        animTimer: Math.random() * 5,
        dead: false,
        patrolMaxX: clampedPatrolMaxX,
        gateX,
      };
    });

    let gateWarnCooldown = 0;

    const collectibles: Collectible[] = level.collectibles.map((c, idx) => ({
      ...c,
      id: nextEntityId++,
      collected: false,
      bobPhase: idx * 0.9,
    }));

    const fallingLeaves: FallingLeaf[] = [];
    const projectiles: Projectile[] = [];
    const particles: Particle[] = [];
    const floatingTexts: FloatingText[] = [];

    // Pre-generate deterministic background crowd silhouettes & waste mounds
    const bgTowers = Array.from({ length: 28 }, (_, i) => ({
      x: i * 240 + ((i * 73) % 90),
      w: 90 + ((i * 37) % 110),
      h: 160 + ((i * 89) % 240),
      windows: (i % 3) + 1,
    }));

    const crowdClusters = Array.from(
      { length: Math.round(34 * level.crowdDensity) },
      (_, i) => ({
        x: 90 + i * 165 + ((i * 41) % 70),
        count: 4 + (i % 5),
        seed: i * 13,
      })
    );

    const wasteMounds = Array.from({ length: 40 }, (_, i) => ({
      x: i * 155 + ((i * 29) % 60),
      w: 110 + ((i * 43) % 120),
      h: 44 + ((i * 19) % 58),
      hasBarrel: i % 2 === 0,
    }));

    // Player Gary state
    const gary = {
      x: level.spawnX,
      y: level.spawnY,
      vx: 0,
      vy: 0,
      w: 36,
      h: 68,
      facing: 1 as 1 | -1,
      grounded: false,
      coyoteTimer: 0,
      jumpBuffer: 0,
      hp: 100,
      maxHp: 100,
      invulnTimer: 0,
      hurtTimer: 0,
      attackTimer: 0,
      attackCooldown: 0,
      attackHitIds: new Set<number>(),
      useWrenchVisual: false,
      tinkerTimer: 0,
      scanTimer: 0,
      animTimer: 0,
      lastSafeX: level.spawnX,
      lastSafeY: level.spawnY,
      score: 0,
      parts: 0,
      totalParts: collectibles.filter((c) => c.kind === 'part').length,
      transmissionsFound: 0,
      totalTransmissions: collectibles.filter((c) => c.kind === 'transmission').length,
      elapsedSeconds: 0,
      stageDone: false,
      gameOver: false,
    };

    // Companion Bat state
    const bat = {
      x: level.spawnX - 42,
      y: level.spawnY - 46,
      vx: 0,
      vy: 0,
      facing: 1 as 1 | -1,
      hp: 100,
      maxHp: 100,
      invulnTimer: 0,
      hurtTimer: 0,
      acid: 100,
      maxAcid: 100,
      spitTimer: 0,
      chargeTimer: 0,
      autoSpitCooldown: 0,
      loveHeartTimer: 1.5,
      animTimer: 0,
      mood: 'Loving' as 'Loving' | 'Spitting Acid' | 'Defending' | 'Alert' | 'Hurt',
    };

    let cameraX = 0;
    let screenShake = 0;
    let radioBanner: { speaker: string; text: string } | null = {
      speaker: '2235 Comms',
      text: level.introRadio,
    };
    let radioTimer = 6.5;
    let hudSyncTimer = 0;

    // Input listeners
    const keys = new Set<string>();
    let jumpJustPressed = false;
    let attackJustPressed = false;
    let acidJustPressed = false;
    let scanJustPressed = false;

    const prevVirtual = { ...virtualControlsRef.current };
    const prevPad = {
      jump: false,
      attack: false,
      acid: false,
      scan: false,
    };

    const getPrimaryGamepad = (): Gamepad | null => {
      if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
      const pads = navigator.getGamepads();
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (gp && gp.connected) return gp;
      }
      return null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const code = e.code;
      if (
        ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(code)
      ) {
        e.preventDefault();
      }
      if (!keys.has(code)) {
        if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW') {
          jumpJustPressed = true;
        }
        if (code === 'KeyJ' || code === 'KeyZ') {
          attackJustPressed = true;
        }
        if (code === 'KeyL' || code === 'KeyX' || code === 'KeyQ') {
          acidJustPressed = true;
        }
        if (code === 'KeyC' || code === 'Tab') {
          scanJustPressed = true;
        }
      }
      keys.add(code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (pausedRef.current) return;
      if (e.button === 0) attackJustPressed = true;
      if (e.button === 2) acidJustPressed = true;
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    canvas.addEventListener('mousedown', onMouseDown);
    canvas.addEventListener('contextmenu', onContextMenu);

    const spawnParticles = (
      x: number,
      y: number,
      count: number,
      color: string,
      kind: Particle['kind'] = 'spark',
      speed = 150
    ) => {
      const MAX_PARTICLES = 160;
      if (particles.length >= MAX_PARTICLES) {
        particles.splice(0, Math.min(count, particles.length - MAX_PARTICLES + count));
      }
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const mag = (0.3 + Math.random() * 0.7) * speed;
        particles.push({
          x,
          y,
          vx: Math.cos(ang) * mag,
          vy: Math.sin(ang) * mag - (kind === 'heart' ? 40 : 20),
          size: kind === 'heart' ? 7 : 2.5 + Math.random() * 3.5,
          color,
          alpha: 1,
          life: 0.35 + Math.random() * 0.45,
          maxLife: 0.7,
          kind,
        });
      }
    };

    const addFloatingText = (x: number, y: number, text: string, color: string) => {
      floatingTexts.push({
        x,
        y,
        vy: -48,
        text,
        color,
        life: 1.15,
        maxLife: 1.15,
      });
    };

    const fireBatAcid = (targetEnemy?: Enemy, isAutoDefense = false) => {
      if (bat.acid < 18) return false;
      bat.acid = Math.max(0, bat.acid - 20);
      bat.spitTimer = 0.38;
      bat.mood = isAutoDefense ? 'Defending' : 'Spitting Acid';
      sound.playAcidSpit();

      let vx = gary.facing * 520;
      let vy = -35;

      if (targetEnemy) {
        const dx = targetEnemy.x + targetEnemy.w / 2 - bat.x;
        const dy = targetEnemy.y + targetEnemy.h / 2 - bat.y;
        const dist = Math.hypot(dx, dy) || 1;
        vx = (dx / dist) * 560;
        vy = (dy / dist) * 560;
        bat.facing = dx >= 0 ? 1 : -1;
      } else {
        bat.facing = gary.facing;
      }

      projectiles.push({
        id: nextEntityId++,
        owner: 'bat',
        kind: 'acid',
        x: bat.x + bat.facing * 18,
        y: bat.y + 4,
        vx,
        vy,
        radius: 9,
        damage: 28,
        life: 1.6,
      });

      spawnParticles(bat.x + bat.facing * 18, bat.y + 4, 8, '#84cc16', 'acid', 110);
      return true;
    };

    const damageBat = (amount: number, sourceX: number) => {
      if (bat.invulnTimer > 0 || gary.stageDone || gary.gameOver) return;
      bat.hp = Math.max(0, bat.hp - amount);
      bat.invulnTimer = 0.9;
      bat.hurtTimer = 0.44;
      bat.mood = 'Hurt';
      screenShake = 6;
      sound.playHurt();

      const knockDir = bat.x >= sourceX ? 1 : -1;
      bat.x += knockDir * 24;
      bat.y -= 16;

      spawnParticles(bat.x, bat.y, 12, '#c084fc', 'spark', 170);
      addFloatingText(bat.x, bat.y - 22, `-${amount} Bat HP`, '#f0abfc');

      // Bat fires acid back when hurt!
      if (bat.autoSpitCooldown <= 0 && bat.acid >= 18) {
        let nearest: Enemy | undefined;
        let bestDist = 450;
        for (const e of enemies) {
          if (e.dead || (e.type === 'acidLurker' && e.emergeState === 'submerged')) continue;
          const d = Math.hypot(e.x - bat.x, e.y - bat.y);
          if (d < bestDist) {
            bestDist = d;
            nearest = e;
          }
        }
        if (fireBatAcid(nearest, true)) {
          bat.autoSpitCooldown = 1.0;
        }
      }

      if (bat.hp <= 0) {
        gary.gameOver = true;
        callbacksRef.current.onGameOver({
          score: gary.score,
          stageIndex,
          fallenCharacter: 'Bat',
        });
      }
    };

    const damageGary = (amount: number, sourceX: number) => {
      if (gary.invulnTimer > 0 || gary.stageDone || gary.gameOver) return;
      gary.hp = Math.max(0, gary.hp - amount);
      gary.invulnTimer = 0.95;
      gary.hurtTimer = 0.36;
      screenShake = 8;
      sound.playHurt();

      const knockDir = gary.x + gary.w / 2 >= sourceX ? 1 : -1;
      gary.vx = knockDir * 240;
      gary.vy = -270;

      spawnParticles(gary.x + gary.w / 2, gary.y + gary.h / 2, 12, '#f87171', 'spark', 180);
      addFloatingText(gary.x + gary.w / 2, gary.y - 10, `-${amount} HP`, '#fca5a5');

      // Bat fiercely defends Gary with acid spit when Gary is under attack!
      if (bat.autoSpitCooldown <= 0 && bat.acid >= 18) {
        let nearest: Enemy | undefined;
        let bestDist = 420;
        for (const e of enemies) {
          if (e.dead || (e.type === 'acidLurker' && e.emergeState === 'submerged')) continue;
          const d = Math.hypot(e.x - gary.x, e.y - gary.y);
          if (d < bestDist) {
            bestDist = d;
            nearest = e;
          }
        }
        if (fireBatAcid(nearest, true)) {
          bat.autoSpitCooldown = 1.1;
          addFloatingText(bat.x, bat.y - 24, 'Bat Acid Defense!', '#a3e635');
        }
      }

      if (gary.hp <= 0) {
        gary.gameOver = true;
        callbacksRef.current.onGameOver({
          score: gary.score,
          stageIndex,
          fallenCharacter: 'Gary',
        });
      }
    };

    let lastTs = performance.now();
    let rafId = 0;

    const update = (dt: number) => {
      if (pausedRef.current || gary.stageDone || gary.gameOver) return;

      gary.elapsedSeconds += dt;
      gary.animTimer += dt;
      bat.animTimer += dt;
      if (screenShake > 0) screenShake = Math.max(0, screenShake - dt * 28);
      if (radioTimer > 0) {
        radioTimer -= dt;
        if (radioTimer <= 0) radioBanner = null;
      }

      // Merge keyboard, touch/virtual, and Gamepad controller inputs
      const vc = virtualControlsRef.current;
      if (vc.jump && !prevVirtual.jump) jumpJustPressed = true;
      if (vc.attack && !prevVirtual.attack) attackJustPressed = true;
      if (vc.acid && !prevVirtual.acid) acidJustPressed = true;
      if (vc.scan && !prevVirtual.scan) scanJustPressed = true;
      Object.assign(prevVirtual, vc);

      const gp = getPrimaryGamepad();
      let padLeft = false;
      let padRight = false;
      let padJump = false;
      let padSprint = false;
      let padTinker = false;
      let padAttack = false;
      let padAcid = false;
      let padScan = false;

      if (gp) {
        const axisX = gp.axes[0] ?? 0;
        const dpadLeft = !!gp.buttons[14]?.pressed;
        const dpadRight = !!gp.buttons[15]?.pressed;
        const dpadUp = !!gp.buttons[12]?.pressed;

        padLeft = dpadLeft || axisX < -0.28;
        padRight = dpadRight || axisX > 0.28;
        padJump = !!gp.buttons[0]?.pressed || dpadUp;
        padAttack = !!gp.buttons[2]?.pressed || !!gp.buttons[1]?.pressed;
        padAcid = !!gp.buttons[3]?.pressed || !!gp.buttons[7]?.pressed || (gp.buttons[7]?.value ?? 0) > 0.35;
        padSprint =
          !!gp.buttons[4]?.pressed ||
          !!gp.buttons[6]?.pressed ||
          (gp.buttons[6]?.value ?? 0) > 0.35 ||
          Math.abs(axisX) > 0.88;
        padTinker = !!gp.buttons[5]?.pressed;
        padScan = !!gp.buttons[8]?.pressed;

        if (padJump && !prevPad.jump) jumpJustPressed = true;
        if (padAttack && !prevPad.attack) attackJustPressed = true;
        if (padAcid && !prevPad.acid) acidJustPressed = true;
        if (padScan && !prevPad.scan) scanJustPressed = true;
      }
      prevPad.jump = padJump;
      prevPad.attack = padAttack;
      prevPad.acid = padAcid;
      prevPad.scan = padScan;

      const moveLeft = keys.has('ArrowLeft') || keys.has('KeyA') || vc.left || padLeft;
      const moveRight = keys.has('ArrowRight') || keys.has('KeyD') || vc.right || padRight;
      const jumpHeld =
        keys.has('Space') || keys.has('ArrowUp') || keys.has('KeyW') || vc.jump || padJump;
      const sprintHeld =
        keys.has('ShiftLeft') || keys.has('ShiftRight') || vc.sprint || padSprint;
      const tinkerHeld =
        keys.has('KeyK') || keys.has('KeyF') || keys.has('KeyE') || vc.tinker || padTinker;

      if (gary.invulnTimer > 0) gary.invulnTimer -= dt;
      if (gary.hurtTimer > 0) gary.hurtTimer -= dt;
      if (gary.attackCooldown > 0) gary.attackCooldown -= dt;
      if (gary.attackTimer > 0) gary.attackTimer -= dt;
      if (gary.scanTimer > 0) gary.scanTimer -= dt;

      // Scan gadget trigger
      if (scanJustPressed) {
        gary.scanTimer = 2.2;
        sound.playTinker();
        addFloatingText(gary.x + gary.w / 2, gary.y - 16, 'Scanner Active', '#38bdf8');
      }
      scanJustPressed = false;

      // Manual Bat Acid Spit trigger (skip submerged acidLurkers so acid isn't wasted)
      if (acidJustPressed) {
        let nearest: Enemy | undefined;
        let bestDist = 520;
        for (const e of enemies) {
          if (e.dead || (e.type === 'acidLurker' && e.emergeState === 'submerged')) continue;
          const d = Math.hypot(e.x - gary.x, e.y - gary.y);
          if (d < bestDist) {
            bestDist = d;
            nearest = e;
          }
        }
        if (!fireBatAcid(nearest, false)) {
          addFloatingText(bat.x, bat.y - 16, 'Recharging Acid...', '#bef264');
        }
      }
      acidJustPressed = false;

      // Gary melee bat/spanner swing
      if (attackJustPressed && gary.attackCooldown <= 0) {
        gary.attackTimer = 0.26;
        gary.attackCooldown = 0.34;
        gary.useWrenchVisual = !gary.useWrenchVisual && Math.random() < 0.25;
        gary.attackHitIds.clear();
        sound.playBatSwing();
      }
      attackJustPressed = false;

      // Check nearby TinkerNode
      let nearbyNode: TinkerNode | null = null;
      for (const node of tinkerNodes) {
        const dist = Math.hypot(gary.x + gary.w / 2 - node.x, gary.y + gary.h - node.y);
        if (dist < 78) {
          nearbyNode = node;
          break;
        }
      }

      let activePrompt: string | null = null;
      let isTinkering = false;

      if (nearbyNode && !nearbyNode.completed) {
        const overseerAlive = enemies.some((e) => e.type === 'overseer' && !e.dead);
        if (nearbyNode.kind === 'shuttle' && overseerAlive) {
          activePrompt = 'Defeat the Mutant Overseer before hotwiring the Shuttle!';
        } else if (gary.parts < nearbyNode.requiredParts) {
          activePrompt = `${nearbyNode.label} — Need ${nearbyNode.requiredParts - gary.parts} more Tech Parts (Press C to Scan)`;
        } else if (tinkerHeld && gary.grounded) {
          isTinkering = true;
          gary.tinkerTimer += dt;
          nearbyNode.progress = Math.min(1, nearbyNode.progress + dt * 0.78);
          if (Math.random() < 0.32) {
            sound.playTinker();
            spawnParticles(nearbyNode.x, nearbyNode.y - 24, 3, '#fbbf24', 'spark', 130);
          }
          activePrompt = `Tinkering with Spanner... ${Math.round(nearbyNode.progress * 100)}%`;

          if (nearbyNode.progress >= 1) {
            nearbyNode.completed = true;
            gary.score += 350;
            sound.playPickup(true);
            spawnParticles(nearbyNode.x, nearbyNode.y - 26, 22, '#38bdf8', 'spark', 210);
            addFloatingText(nearbyNode.x, nearbyNode.y - 54, 'Repaired!', '#38bdf8');

            if (nearbyNode.kind === 'bridge') {
              for (const p of platforms) {
                if (p.repairableId === nearbyNode.id) {
                  p.repaired = true;
                  p.style = 'bridge';
                }
              }
            } else if (nearbyNode.kind === 'relay' || nearbyNode.kind === 'shuttle') {
              gary.stageDone = true;
              sound.playVictory();
              callbacksRef.current.onStageComplete({
                score: gary.score + gary.hp * 5,
                parts: gary.parts,
                elapsedSeconds: Math.round(gary.elapsedSeconds),
              });
            }
          }
        } else {
          activePrompt = nearbyNode.label;
        }
      }

      if (gateWarnCooldown > 0) gateWarnCooldown -= dt;

      // Active frontmost undefeated enemy blocking forward movement
      let frontBlocker: Enemy | null = null;
      let minGateX = Infinity;
      for (const e of enemies) {
        if (e.dead || e.gateX === undefined) continue;
        if (e.gateX < minGateX) {
          minGateX = e.gateX;
          frontBlocker = e;
        }
      }

      if (
        !activePrompt &&
        frontBlocker?.gateX !== undefined &&
        gary.x + gary.w >= frontBlocker.gateX - 18
      ) {
        activePrompt =
          frontBlocker.type === 'acidLurker'
            ? 'Sector Locked — Defeat the red-water monster ahead to advance!'
            : 'Sector Locked — Defeat the mutant ahead to move forward!';
      }

      // Horizontal movement (unless tinkering or hurt stun)
      const targetSpeed = sprintHeld ? GARY_SPRINT_SPEED : GARY_BASE_SPEED;
      if (!isTinkering && gary.hurtTimer <= 0.16) {
        if (moveLeft && !moveRight) {
          gary.vx = -targetSpeed;
          gary.facing = -1;
        } else if (moveRight && !moveLeft) {
          gary.vx = targetSpeed;
          gary.facing = 1;
        } else {
          gary.vx *= Math.pow(0.0005, dt);
          if (Math.abs(gary.vx) < 8) gary.vx = 0;
        }
      } else if (isTinkering) {
        gary.vx = 0;
      }

      // Sprint dust
      if (gary.grounded && Math.abs(gary.vx) > 350 && Math.random() < 0.25) {
        spawnParticles(gary.x + gary.w / 2, gary.y + gary.h - 2, 1, '#94a3b8', 'dust', 45);
      }

      // Jump with coyote time & jump buffer
      if (gary.grounded) {
        gary.coyoteTimer = 0.11;
      } else {
        gary.coyoteTimer = Math.max(0, gary.coyoteTimer - dt);
      }
      if (jumpJustPressed) {
        gary.jumpBuffer = 0.12;
      } else {
        gary.jumpBuffer = Math.max(0, gary.jumpBuffer - dt);
      }
      jumpJustPressed = false;

      if (gary.jumpBuffer > 0 && gary.coyoteTimer > 0 && !isTinkering) {
        gary.vy = JUMP_VELOCITY;
        gary.grounded = false;
        gary.coyoteTimer = 0;
        gary.jumpBuffer = 0;
        sound.playJump();
        spawnParticles(gary.x + gary.w / 2, gary.y + gary.h, 5, '#cbd5e1', 'dust', 85);
      }

      // Variable jump cut
      if (!jumpHeld && gary.vy < -220) {
        gary.vy += GRAVITY * 1.45 * dt;
      }

      // Apply gravity
      gary.vy = Math.min(980, gary.vy + GRAVITY * dt);

      // Horizontal integration, world bounds & forward enemy-lockdown gate
      gary.x += gary.vx * dt;
      gary.x = Math.max(12, Math.min(level.worldWidth - gary.w - 12, gary.x));
      if (frontBlocker?.gateX !== undefined && gary.x + gary.w > frontBlocker.gateX) {
        gary.x = frontBlocker.gateX - gary.w;
        if (gary.vx > 0) gary.vx = 0;
        if (moveRight && gateWarnCooldown <= 0) {
          gateWarnCooldown = 1.15;
          spawnParticles(frontBlocker.gateX, gary.y + gary.h / 2, 6, '#f43f5e', 'spark', 110);
          addFloatingText(
            frontBlocker.gateX - 24,
            gary.y - 16,
            'Defeat enemy ahead!',
            '#fda4af'
          );
        }
      }

      // Vertical integration & one-way / solid platform resolution
      const prevBottom = gary.y + gary.h;
      gary.y += gary.vy * dt;
      gary.grounded = false;

      for (const p of platforms) {
        if (p.style === 'brokenBridge' && !p.repaired) continue;
        const overlapX = gary.x + gary.w > p.x + 4 && gary.x < p.x + p.w - 4;
        if (!overlapX) continue;

        if (gary.vy >= 0 && prevBottom <= p.y + 14 && gary.y + gary.h >= p.y) {
          gary.y = p.y - gary.h;
          gary.vy = 0;
          gary.grounded = true;
          if (p.style === 'concrete') {
            gary.lastSafeX = Math.max(p.x + 24, Math.min(p.x + p.w - 60, gary.x));
            gary.lastSafeY = p.y - gary.h - 4;
          }
        }
      }

      // Red acidic water check
      for (const pool of level.acidPools) {
        const inPoolX = gary.x + gary.w > pool.x + 8 && gary.x < pool.x + pool.w - 8;
        const inPoolY = gary.y + gary.h > pool.y + 10;
        if (inPoolX && inPoolY) {
          damageGary(20, gary.x + gary.w / 2);
          spawnParticles(gary.x + gary.w / 2, pool.y + 8, 14, '#ef4444', 'acid', 220);
          // Emergency rescue bounce back onto last safe ledge if still alive
          if (!gary.gameOver) {
            const safeMaxX =
              frontBlocker?.gateX !== undefined
                ? frontBlocker.gateX - gary.w - 6
                : level.worldWidth - gary.w - 12;
            gary.x = Math.min(gary.lastSafeX, safeMaxX);
            gary.y = gary.lastSafeY - 10;
            gary.vx = 0;
            gary.vy = 0;
          }
          break;
        }
      }

      // Active Bat Swing Hitbox
      if (gary.attackTimer > 0.05) {
        const hitX = gary.facing === 1 ? gary.x + gary.w - 6 : gary.x - 58;
        const hitY = gary.y + 4;
        const hitW = 64;
        const hitH = gary.h - 4;

        for (const e of enemies) {
          if (e.dead || gary.attackHitIds.has(e.id)) continue;
          if (e.type === 'acidLurker' && e.emergeState === 'submerged') continue;
          const overlap =
            hitX < e.x + e.w && hitX + hitW > e.x && hitY < e.y + e.h && hitY + hitH > e.y;
          if (overlap) {
            gary.attackHitIds.add(e.id);
            e.hp -= 26;
            e.hurtTimer = 0.25;
            e.vx = gary.facing * (e.type === 'overseer' ? 95 : 210);
            screenShake = 5;
            sound.playHitEnemy();
            spawnParticles(e.x + e.w / 2, e.y + e.h / 2, 10, '#fbbf24', 'spark', 180);
            addFloatingText(e.x + e.w / 2, e.y - 8, '-26', '#fde047');

            if (e.hp <= 0) {
              e.dead = true;
              if (
                e.type === 'acidLurker' ||
                e.type === 'scrapMutant' ||
                e.type === 'toxicSpitter' ||
                e.type === 'radHound'
              ) {
                e.deathTimer = 0.72;
              }
              const pts = e.type === 'overseer' ? 1000 : e.type === 'acidLurker' ? 200 : 150;
              gary.score += pts;
              spawnParticles(e.x + e.w / 2, e.y + e.h / 2, 18, '#a855f7', 'acid', 200);
              addFloatingText(e.x + e.w / 2, e.y - 24, `+${pts}`, '#a3e635');
              if (e === frontBlocker && e.gateX !== undefined) {
                spawnParticles(e.gateX, Math.max(320, gary.y), 16, '#34d399', 'spark', 220);
                addFloatingText(e.gateX, Math.max(240, gary.y - 36), 'Path Unlocked!', '#34d399');
              }
            }
          }
        }

        // Baseball bat can deflect enemy sludge projectiles!
        for (const proj of projectiles) {
          if (proj.owner !== 'enemy') continue;
          const overlap =
            proj.x + proj.radius > hitX &&
            proj.x - proj.radius < hitX + hitW &&
            proj.y + proj.radius > hitY &&
            proj.y - proj.radius < hitY + hitH;
          if (overlap) {
            proj.owner = 'gary';
            proj.vx = gary.facing * 480;
            proj.vy = -40;
            proj.damage = 30;
            sound.playHitEnemy();
            addFloatingText(proj.x, proj.y - 12, 'Deflected!', '#fbbf24');
          }
        }
      }

      // Mutated black-leaf trees dropping leaves that burst into flames!
      for (const tree of trees) {
        tree.dropTimer -= dt;
        if (tree.dropTimer <= 0) {
          tree.dropTimer = tree.dropInterval * (0.75 + Math.random() * 0.5);
          const lx = tree.x + (Math.random() - 0.5) * tree.canopyRadius * 1.45;
          const ly = tree.y - tree.height + 18 + Math.random() * 24;
          fallingLeaves.push({
            id: nextEntityId++,
            x: lx,
            y: ly,
            vx: (Math.random() - 0.5) * 28,
            vy: 85 + Math.random() * 55,
            swayPhase: Math.random() * Math.PI * 2,
            ignited: false,
            flameTimer: 0.22 + Math.random() * 0.18,
            life: 4.5,
          });
        }
      }

      // Update falling black-turning-flame leaves
      for (let i = fallingLeaves.length - 1; i >= 0; i--) {
        const leaf = fallingLeaves[i];
        leaf.life -= dt;
        leaf.swayPhase += dt * 4.2;
        leaf.x += (leaf.vx + Math.sin(leaf.swayPhase) * 32) * dt;
        leaf.y += leaf.vy * dt;

        if (!leaf.ignited) {
          leaf.flameTimer -= dt;
          if (leaf.flameTimer <= 0) {
            leaf.ignited = true;
            // Burst into flames the moment it falls!
            spawnParticles(leaf.x, leaf.y, 6, '#f97316', 'flame', 75);
          }
        } else if (Math.random() < 0.35) {
          particles.push({
            x: leaf.x + (Math.random() - 0.5) * 6,
            y: leaf.y - 4,
            vx: (Math.random() - 0.5) * 20,
            vy: -45 - Math.random() * 35,
            size: 3 + Math.random() * 3,
            color: Math.random() < 0.5 ? '#fb923c' : '#facc15',
            alpha: 0.9,
            life: 0.26,
            maxLife: 0.26,
            kind: 'flame',
          });
        }

        // Gary can bat away flaming leaves!
        if (gary.attackTimer > 0.05) {
          const hitX = gary.facing === 1 ? gary.x + gary.w - 6 : gary.x - 58;
          if (
            leaf.x > hitX &&
            leaf.x < hitX + 64 &&
            leaf.y > gary.y &&
            leaf.y < gary.y + gary.h
          ) {
            spawnParticles(leaf.x, leaf.y, 7, '#fb923c', 'flame', 110);
            fallingLeaves.splice(i, 1);
            continue;
          }
        }

        // Hit Gary
        if (
          leaf.ignited &&
          leaf.x > gary.x + 4 &&
          leaf.x < gary.x + gary.w - 4 &&
          leaf.y > gary.y + 6 &&
          leaf.y < gary.y + gary.h - 4
        ) {
          damageGary(12, leaf.x);
          spawnParticles(leaf.x, leaf.y, 10, '#f97316', 'flame', 130);
          fallingLeaves.splice(i, 1);
          continue;
        }

        // Flaming leaves can also burn Bat!
        if (leaf.ignited && Math.hypot(leaf.x - bat.x, leaf.y - bat.y) < 23) {
          damageBat(10, leaf.x);
          spawnParticles(leaf.x, leaf.y, 10, '#f97316', 'flame', 130);
          fallingLeaves.splice(i, 1);
          continue;
        }

        if (leaf.y >= 602 || leaf.life <= 0) {
          if (leaf.ignited) {
            spawnParticles(leaf.x, Math.min(600, leaf.y), 4, '#f97316', 'flame', 60);
          }
          fallingLeaves.splice(i, 1);
        }
      }

      // Toxic Steam Vents hazard check (can hurt both Gary and Bat)
      for (const vent of level.vents) {
        const phase = (gary.elapsedSeconds + vent.cycleOffset) % vent.period;
        if (phase < vent.activeDuration) {
          if (
            gary.x + gary.w > vent.x - 16 &&
            gary.x < vent.x + 16 &&
            gary.y + gary.h > vent.y - 102 &&
            gary.y < vent.y
          ) {
            damageGary(12, vent.x);
          }
          if (
            bat.x + 18 > vent.x - 16 &&
            bat.x - 18 < vent.x + 16 &&
            bat.y + 16 > vent.y - 108 &&
            bat.y - 16 < vent.y
          ) {
            damageBat(12, vent.x);
          }
        }
      }

      // Update Bat Companion AI
      bat.acid = Math.min(bat.maxAcid, bat.acid + dt * 9.5);
      if (bat.spitTimer > 0) bat.spitTimer -= dt;
      if (bat.autoSpitCooldown > 0) bat.autoSpitCooldown -= dt;
      if (bat.invulnTimer > 0) bat.invulnTimer -= dt;
      if (bat.hurtTimer > 0) bat.hurtTimer -= dt;

      // Auto-defend if an enemy gets very close to Gary!
      let closestThreat: Enemy | null = null;
      let closestDist = 230;
      for (const e of enemies) {
        if (e.dead || (e.type === 'acidLurker' && e.emergeState === 'submerged')) continue;
        const d = Math.hypot(e.x + e.w / 2 - (gary.x + gary.w / 2), e.y - gary.y);
        if (d < closestDist) {
          closestDist = d;
          closestThreat = e;
        }
      }

      if (closestThreat && bat.autoSpitCooldown <= 0 && bat.acid >= 22) {
        if (fireBatAcid(closestThreat, true)) {
          bat.autoSpitCooldown = 1.65;
        }
      }

      if (bat.hurtTimer > 0) {
        bat.mood = 'Hurt';
      } else if (bat.spitTimer <= 0) {
        bat.mood = closestThreat ? 'Alert' : 'Loving';
      }

      // Hover target near Gary's shoulder
      const desiredBatX = gary.x + gary.w / 2 - gary.facing * 44;
      const desiredBatY = gary.y - 26 + Math.sin(bat.animTimer * 3.8) * 9;
      bat.vx = (desiredBatX - bat.x) * 6.5;
      bat.vy = (desiredBatY - bat.y) * 6.5;
      bat.x += bat.vx * dt;
      bat.y += bat.vy * dt;
      if (!closestThreat && bat.spitTimer <= 0) {
        bat.facing = gary.facing;
      }

      // Bat emits loving hearts near Gary!
      bat.loveHeartTimer -= dt;
      if (bat.loveHeartTimer <= 0 && bat.mood === 'Loving') {
        bat.loveHeartTimer = 1.8 + Math.random() * 1.4;
        particles.push({
          x: bat.x + (Math.random() - 0.5) * 18,
          y: bat.y - 18,
          vx: (Math.random() - 0.5) * 18,
          vy: -38,
          size: 8,
          color: '#f472b6',
          alpha: 1,
          life: 1.0,
          maxLife: 1.0,
          kind: 'heart',
        });
      }

      // Update Enemies
      for (const e of enemies) {
        if (e.dead) {
          if (e.deathTimer && e.deathTimer > 0) {
            e.deathTimer = Math.max(0, e.deathTimer - dt);
          }
          continue;
        }
        e.animTimer += dt;
        if (e.hurtTimer > 0) e.hurtTimer -= dt;
        if (e.attackCooldown > 0) e.attackCooldown -= dt;

        const distToGary = gary.x + gary.w / 2 - (e.x + e.w / 2);
        const absDistX = Math.abs(distToGary);
        const absDistY = Math.abs(gary.y - e.y);

        if (e.type === 'acidLurker') {
          const surfaceFootY = 634;
          const surfaceTopY = surfaceFootY - e.h;
          const variant = e.acidVariant ?? 'waterBeast';
          e.facing = distToGary >= 0 ? 1 : -1;

          if (e.emergeState === 'submerged') {
            e.y = surfaceTopY + 14;
            e.vy = 0;
            if (absDistX < 520) {
              const isBlockingClose =
                e === frontBlocker &&
                e.gateX !== undefined &&
                gary.x + gary.w >= e.gateX - 260;
              e.emergeTimer = (e.emergeTimer ?? 1.0) - dt * (isBlockingClose ? 2.1 : 1);
              if ((e.emergeTimer ?? 1) < 0.65 && Math.random() < 0.35) {
                spawnParticles(e.x + e.w / 2, 624, 2, '#f87171', 'acid', 75);
              }
              if ((e.emergeTimer ?? 0) <= 0) {
                e.emergeState = 'emerging';
                e.emergeTimer = 0.58;
                e.y = surfaceTopY;
                spawnParticles(e.x + e.w / 2, 624, 14, '#ef4444', 'acid', 190);
              }
            }
          } else if (e.emergeState === 'emerging') {
            e.y = surfaceTopY;
            e.emergeTimer = (e.emergeTimer ?? 0) - dt;
            if ((e.emergeTimer ?? 0) <= 0) {
              e.emergeState = 'active';
              e.emergeTimer = variant === 'waterBeast' ? 4.8 : 5.4;
              e.attackCooldown = 0.55;
              e.vy = variant === 'waterBeast' ? -330 : 0;
            }
          } else {
            // Active surfaced on or leaping from the glowing red acid water
            e.emergeTimer = (e.emergeTimer ?? 4.0) - dt;

            if (variant === 'waterBeast') {
              e.vy += 1080 * dt;
              e.y += e.vy * dt;
              if (e.y >= surfaceTopY) {
                e.y = surfaceTopY;
                e.vy = 0;
                // Periodic splash lunge toward Gary/Bat
                if (absDistX < 360 && Math.random() < 0.025) {
                  e.vy = -375;
                  spawnParticles(e.x + e.w / 2, 624, 10, '#ef4444', 'acid', 165);
                }
              }
              e.x += e.facing * 72 * dt;
            } else {
              // swampSpitter scuttles on the acid surface & spits red acid
              e.y = surfaceTopY;
              const moveSpeed = e.attackCooldown < 0.35 ? 20 : 88;
              e.x += e.facing * moveSpeed * dt;
            }
            e.x = Math.max(e.patrolMinX, Math.min(e.patrolMaxX, e.x));

            if (e.attackCooldown <= 0 && absDistX < 470) {
              e.attackCooldown = variant === 'swampSpitter' ? 1.35 : 1.65;
              const aimAtBat = Math.random() < 0.5;
              const tx = aimAtBat ? bat.x : gary.x + gary.w / 2;
              const ty = aimAtBat ? bat.y : gary.y + gary.h / 2;
              const dx = tx - (e.x + e.w / 2);
              const dy = ty - (e.y + 18);
              const dist = Math.hypot(dx, dy) || 1;
              projectiles.push({
                id: nextEntityId++,
                owner: 'enemy',
                kind: 'redAcid',
                target: aimAtBat ? 'bat' : 'gary',
                x: e.x + e.w / 2 + e.facing * 18,
                y: e.y + 18,
                vx: (dx / dist) * (variant === 'swampSpitter' ? 360 : 325),
                vy: (dy / dist) * (variant === 'swampSpitter' ? 360 : 325),
                radius: 8,
                damage: 14,
                life: 2.2,
              });
            }

            if ((e.emergeTimer ?? 0) <= 0 && e.y >= surfaceTopY - 4) {
              e.y = surfaceTopY + 14;
              e.vy = 0;
              e.emergeState = 'submerged';
              e.emergeTimer = 0.75 + Math.random() * 0.45;
              spawnParticles(e.x + e.w / 2, 624, 10, '#ef4444', 'acid', 150);
            }
          }
        } else if (e.hurtTimer <= 0) {
          if (e.type === 'toxicSpitter') {
            e.facing = distToGary >= 0 ? 1 : -1;
            e.x += Math.sin(e.animTimer * 1.5) * 18 * dt;
            e.x = Math.max(e.patrolMinX, Math.min(e.patrolMaxX, e.x));
            if (absDistX < 460 && absDistY < 180 && e.attackCooldown <= 0) {
              e.attackCooldown = 2.1;
              const aimAtBat = Math.random() < 0.35;
              const ty = aimAtBat ? bat.y : gary.y + 20;
              const tx = aimAtBat ? bat.x : gary.x + gary.w / 2;
              const dx = tx - (e.x + e.w / 2);
              const dy = ty - (e.y + 18);
              const dist = Math.hypot(dx, dy) || 1;
              projectiles.push({
                id: nextEntityId++,
                owner: 'enemy',
                kind: 'sludge',
                target: aimAtBat ? 'bat' : 'gary',
                x: e.x + e.w / 2 + e.facing * 20,
                y: e.y + 18,
                vx: (dx / dist) * 320,
                vy: (dy / dist) * 320 - 30,
                radius: 8,
                damage: 14,
                life: 2.0,
              });
            }
          } else if (e.type === 'overseer') {
            const speed = absDistX < 440 ? 118 : 75;
            if (absDistX < 520) {
              e.facing = distToGary >= 0 ? 1 : -1;
            }
            e.vx = e.facing * speed;
            e.x += e.vx * dt;
            if (e.x <= e.patrolMinX) {
              e.x = e.patrolMinX;
              e.facing = 1;
            } else if (e.x >= e.patrolMaxX) {
              e.x = e.patrolMaxX;
              e.facing = -1;
            }
            if (absDistX < 540 && e.attackCooldown <= 0) {
              e.attackCooldown = 1.85;
              projectiles.push({
                id: nextEntityId++,
                owner: 'enemy',
                kind: 'sludge',
                x: e.x + e.w / 2 + e.facing * 30,
                y: e.y + 28,
                vx: e.facing * 355,
                vy: -65,
                radius: 11,
                damage: 18,
                life: 2.2,
              });
            }
          } else {
            // scrapMutant & radHound
            const baseSpeed = e.type === 'radHound' ? 132 : 76;
            if (absDistX < 260 && absDistY < 75) {
              e.facing = distToGary >= 0 ? 1 : -1;
            }
            e.vx = e.facing * baseSpeed;
            e.x += e.vx * dt;
            if (e.x <= e.patrolMinX) {
              e.x = e.patrolMinX;
              e.facing = 1;
            } else if (e.x >= e.patrolMaxX) {
              e.x = e.patrolMaxX;
              e.facing = -1;
            }
          }
        } else {
          e.x += e.vx * dt;
          e.x = Math.max(e.patrolMinX - 20, Math.min(e.patrolMaxX + 20, e.x));
        }

        // Contact damage with Gary & Bat (skip if acidLurker is submerged)
        if (e.type !== 'acidLurker' || e.emergeState !== 'submerged') {
          const overlapGary =
            gary.x + 4 < e.x + e.w &&
            gary.x + gary.w - 4 > e.x &&
            gary.y + 4 < e.y + e.h &&
            gary.y + gary.h - 4 > e.y;
          if (overlapGary) {
            damageGary(e.type === 'overseer' ? 20 : 14, e.x + e.w / 2);
          }

          const overlapBat =
            bat.x + 20 > e.x &&
            bat.x - 20 < e.x + e.w &&
            bat.y + 18 > e.y &&
            bat.y - 18 < e.y + e.h;
          if (overlapBat) {
            damageBat(e.type === 'overseer' ? 18 : 14, e.x + e.w / 2);
          }
        }
      }

      // Update Projectiles
      for (let i = projectiles.length - 1; i >= 0; i--) {
        const p = projectiles[i];
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.kind === 'sludge') {
          p.vy += 120 * dt;
        }

        if (p.owner === 'bat' || p.owner === 'gary') {
          let hit = false;
          for (const e of enemies) {
            if (e.dead || (e.type === 'acidLurker' && e.emergeState === 'submerged')) continue;
            if (
              p.x + p.radius > e.x &&
              p.x - p.radius < e.x + e.w &&
              p.y + p.radius > e.y &&
              p.y - p.radius < e.y + e.h
            ) {
              e.hp -= p.damage;
              e.hurtTimer = 0.22;
              sound.playHitEnemy();
              spawnParticles(p.x, p.y, 12, '#84cc16', 'acid', 170);
              addFloatingText(e.x + e.w / 2, e.y - 10, `-${p.damage} Acid`, '#a3e635');
              if (e.hp <= 0) {
                e.dead = true;
                if (
                  e.type === 'acidLurker' ||
                  e.type === 'scrapMutant' ||
                  e.type === 'toxicSpitter' ||
                  e.type === 'radHound'
                ) {
                  e.deathTimer = 0.72;
                }
                const pts = e.type === 'overseer' ? 1000 : e.type === 'acidLurker' ? 200 : 150;
                gary.score += pts;
                addFloatingText(e.x + e.w / 2, e.y - 28, `+${pts}`, '#a3e635');
                if (e === frontBlocker && e.gateX !== undefined) {
                  spawnParticles(e.gateX, Math.max(320, gary.y), 16, '#34d399', 'spark', 220);
                  addFloatingText(e.gateX, Math.max(240, gary.y - 36), 'Path Unlocked!', '#34d399');
                }
              }
              hit = true;
              break;
            }
          }
          if (hit) {
            projectiles.splice(i, 1);
            continue;
          }
        } else if (p.owner === 'enemy') {
          if (
            p.x + p.radius > gary.x + 4 &&
            p.x - p.radius < gary.x + gary.w - 4 &&
            p.y + p.radius > gary.y + 4 &&
            p.y - p.radius < gary.y + gary.h - 4
          ) {
            damageGary(p.damage, p.x);
            spawnParticles(
              p.x,
              p.y,
              9,
              p.kind === 'redAcid' ? '#ef4444' : '#a855f7',
              'acid',
              140
            );
            projectiles.splice(i, 1);
            continue;
          }
          // Enemy projectiles can also hit Bat!
          if (Math.hypot(p.x - bat.x, p.y - bat.y) < p.radius + 22) {
            damageBat(p.damage, p.x);
            spawnParticles(
              p.x,
              p.y,
              9,
              p.kind === 'redAcid' ? '#ef4444' : '#a855f7',
              'acid',
              140
            );
            projectiles.splice(i, 1);
            continue;
          }
        }

        if (p.life <= 0 || p.y > 635) {
          projectiles.splice(i, 1);
        }
      }

      // Collectibles
      for (const c of collectibles) {
        if (c.collected) continue;
        c.bobPhase += dt * 3.4;
        const dist = Math.hypot(gary.x + gary.w / 2 - c.x, gary.y + gary.h / 2 - c.y);
        if (dist < 42) {
          c.collected = true;
          if (c.kind === 'part') {
            gary.parts += 1;
            gary.score += 100;
            sound.playPickup(false);
            spawnParticles(c.x, c.y, 10, '#fbbf24', 'spark', 130);
            addFloatingText(c.x, c.y - 18, '+1 Tech Part', '#fbbf24');
          } else if (c.kind === 'medkit') {
            gary.hp = Math.min(gary.maxHp, gary.hp + 35);
            bat.hp = Math.min(bat.maxHp, bat.hp + 35);
            gary.score += 75;
            sound.playPickup(false);
            spawnParticles(c.x, c.y, 10, '#34d399', 'spark', 120);
            addFloatingText(c.x, c.y - 18, '+35 Gary & Bat HP', '#6ee7b7');
          } else if (c.kind === 'battery') {
            bat.acid = bat.maxAcid;
            gary.score += 75;
            sound.playPickup(false);
            spawnParticles(c.x, c.y, 10, '#a3e635', 'acid', 130);
            addFloatingText(c.x, c.y - 18, 'Bat Acid Full!', '#bef264');
          } else if (c.kind === 'transmission') {
            gary.transmissionsFound += 1;
            gary.score += 250;
            sound.playPickup(true);
            spawnParticles(c.x, c.y, 16, '#38bdf8', 'spark', 170);
            addFloatingText(c.x, c.y - 22, c.title || 'Parent Signal!', '#7dd3fc');
            if (c.title && c.message) {
              radioBanner = { speaker: c.title, text: c.message };
              radioTimer = 7.5;
              callbacksRef.current.onTransmissionFound(c.title, c.message);
            }
          }
        }
      }

      // Update Particles & Floating Text
      for (let i = particles.length - 1; i >= 0; i--) {
        const pt = particles[i];
        pt.life -= dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.alpha = Math.max(0, pt.life / pt.maxLife);
        if (pt.life <= 0) particles.splice(i, 1);
      }

      for (let i = floatingTexts.length - 1; i >= 0; i--) {
        const ft = floatingTexts[i];
        ft.life -= dt;
        ft.y += ft.vy * dt;
        if (ft.life <= 0) floatingTexts.splice(i, 1);
      }

      // Smooth Camera Follow (look further ahead on narrow mobile landscape screens)
      const camLead = logicalW < 760 ? 0.3 : logicalW < 960 ? 0.33 : 0.36;
      const targetCamX = Math.max(
        0,
        Math.min(level.worldWidth - logicalW, gary.x + gary.w / 2 - logicalW * camLead)
      );
      cameraX += (targetCamX - cameraX) * Math.min(1, dt * 8);

      // Sync HUD ~12 times per second
      hudSyncTimer -= dt;
      if (hudSyncTimer <= 0) {
        hudSyncTimer = 0.08;
        const boss = enemies.find((e) => e.type === 'overseer' && !e.dead);
        callbacksRef.current.onHudUpdate({
          stageIndex,
          stageName: level.name,
          objective: level.objective,
          hp: gary.hp,
          maxHp: gary.maxHp,
          batHp: bat.hp,
          batMaxHp: bat.maxHp,
          batAcid: Math.round(bat.acid),
          batMood: bat.mood,
          parts: gary.parts,
          totalParts: gary.totalParts,
          score: gary.score,
          transmissionsFound: gary.transmissionsFound,
          totalTransmissions: gary.totalTransmissions,
          scanActive: gary.scanTimer > 0,
          activePrompt,
          radioBanner,
          bossHp: boss
            ? { name: 'Mutant Overseer', hp: Math.max(0, boss.hp), maxHp: boss.maxHp }
            : null,
          elapsedSeconds: Math.floor(gary.elapsedSeconds),
        });
      }
    };

    const pickFrame = (frames: SpriteFrame[], timer: number, fps: number): SpriteFrame => {
      if (frames.length === 0) return sprites.garyGrid[0][0];
      const idx = Math.floor(timer * fps) % frames.length;
      return frames[idx];
    };

    const drawSheetFrameAnchoredBottom = (
      frame: SpriteFrame,
      footX: number,
      footY: number,
      facing: 1 | -1,
      scale: number,
      trimBottomPx = 0
    ) => {
      const srcH = Math.max(8, frame.h - trimBottomPx);
      const dw = frame.w * scale;
      const dh = srcH * scale;
      const anchorY = Math.min(frame.footOffsetY, srcH) * scale;

      ctx.save();
      ctx.translate(footX, footY);
      if (facing === -1) ctx.scale(-1, 1);
      ctx.drawImage(
        frame.atlas,
        frame.sx,
        frame.sy,
        frame.w,
        srcH,
        -dw / 2,
        -anchorY,
        dw,
        dh
      );
      ctx.restore();
    };

    const drawSpriteAnchoredBottom = (
      frame: SpriteFrame,
      footX: number,
      footY: number,
      facing: 1 | -1,
      targetHeight: number
    ) => {
      const scale = targetHeight / Math.max(40, frame.footOffsetY);
      drawSheetFrameAnchoredBottom(frame, footX, footY, facing, scale);
    };

    const drawSpriteCentered = (
      frame: SpriteFrame,
      cx: number,
      cy: number,
      facing: 1 | -1,
      targetHeight: number
    ) => {
      const scale = targetHeight / Math.max(30, frame.h);
      const dw = frame.w * scale;
      const dh = frame.h * scale;
      ctx.save();
      ctx.translate(cx, cy);
      if (facing === -1) ctx.scale(-1, 1);
      ctx.drawImage(
        frame.atlas,
        frame.sx,
        frame.sy,
        frame.w,
        frame.h,
        -dw / 2,
        -dh / 2,
        dw,
        dh
      );
      ctx.restore();
    };

    const render = () => {
      const nowSec = performance.now() / 1000;
      const shakeX = screenShake > 0 ? (Math.random() - 0.5) * screenShake : 0;
      const shakeY = screenShake > 0 ? (Math.random() - 0.5) * screenShake : 0;

      // 1. Polluted 2235 Sky Gradient
      const skyGrad = ctx.createLinearGradient(0, 0, 0, LOGICAL_H);
      skyGrad.addColorStop(0, level.skyTop);
      skyGrad.addColorStop(1, level.skyBottom);
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, logicalW, LOGICAL_H);

      // Distant hazy sun + departing Earth2 colony rocket contrail
      ctx.save();
      const sunX = logicalW * 0.76;
      const sunGrad = ctx.createRadialGradient(sunX, 140, 12, sunX, 140, 130);
      sunGrad.addColorStop(0, 'rgba(251, 146, 60, 0.55)');
      sunGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(sunX - 150, 0, 300, 290);

      // Rocket arc leaving Earth toward Earth2
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.25)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(logicalW * 0.17, 420);
      ctx.quadraticCurveTo(logicalW * 0.5, 180, logicalW * 0.84, 48);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(248, 250, 252, 0.6)';
      ctx.beginPath();
      ctx.arc(logicalW * 0.84, 48, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 2. Parallax Ruined Megacity Skyline
      ctx.save();
      ctx.fillStyle = 'rgba(15, 20, 28, 0.72)';
      for (const t of bgTowers) {
        const px = t.x - cameraX * 0.22;
        if (px + t.w < -40 || px > logicalW + 40) continue;
        const ty = 605 - t.h;
        ctx.fillRect(px, ty, t.w, t.h);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
        for (let wy = ty + 20; wy < 560; wy += 28) {
          for (let wx = px + 14; wx < px + t.w - 16; wx += 22) {
            if ((wx + wy) % 3 !== 0) {
              ctx.fillRect(wx, wy, 7, 10);
            }
          }
        }
        ctx.fillStyle = 'rgba(15, 20, 28, 0.72)';
      }
      ctx.restore();

      // 3. Parallax Towering Waste Piles & Packed Stranded Crowds
      ctx.save();
      for (const m of wasteMounds) {
        const mx = m.x - cameraX * 0.48;
        if (mx + m.w < -60 || mx > logicalW + 60) continue;
        ctx.fillStyle = '#1b1e26';
        ctx.beginPath();
        ctx.moveTo(mx, 610);
        ctx.lineTo(mx + m.w * 0.22, 610 - m.h * 0.75);
        ctx.lineTo(mx + m.w * 0.52, 610 - m.h);
        ctx.lineTo(mx + m.w * 0.82, 610 - m.h * 0.65);
        ctx.lineTo(mx + m.w, 610);
        ctx.closePath();
        ctx.fill();
      }

      // Packed silhouette crowds in background slums
      for (const c of crowdClusters) {
        const cx = c.x - cameraX * 0.58;
        if (cx < -120 || cx > logicalW + 120) continue;
        // Faint warm shelter glow behind crowd
        const glow = ctx.createRadialGradient(cx + 35, 580, 4, cx + 35, 580, 58);
        glow.addColorStop(0, 'rgba(249, 115, 22, 0.2)');
        glow.addColorStop(1, 'rgba(249, 115, 22, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(cx - 25, 520, 120, 90);

        ctx.fillStyle = '#12151c';
        for (let j = 0; j < c.count; j++) {
          const px = cx + j * 14;
          const bob = Math.sin(nowSec * 2.4 + c.seed + j) * 1.6;
          const ph = 24 + ((c.seed + j * 7) % 8);
          ctx.fillRect(px, 602 - ph + bob, 9, ph);
          ctx.beginPath();
          ctx.arc(px + 4.5, 602 - ph - 4 + bob, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // Smog band
      ctx.fillStyle = level.smogColor;
      ctx.fillRect(0, 420, logicalW, 200);

      // Begin World Camera Space
      ctx.save();
      ctx.translate(-cameraX + shakeX, shakeY);

      // 4. Mutated Black-Leaf Trees
      for (const tree of trees) {
        if (tree.x + 140 < cameraX || tree.x - 140 > cameraX + logicalW) continue;
        // Gnarled trunk
        ctx.fillStyle = '#1c1917';
        ctx.beginPath();
        ctx.moveTo(tree.x - 16, tree.y);
        ctx.lineTo(tree.x - 7, tree.y - tree.height);
        ctx.lineTo(tree.x + 9, tree.y - tree.height);
        ctx.lineTo(tree.x + 18, tree.y);
        ctx.closePath();
        ctx.fill();

        // Branches
        ctx.strokeStyle = '#1c1917';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(tree.x, tree.y - tree.height * 0.55);
        ctx.lineTo(tree.x - tree.canopyRadius * 0.7, tree.y - tree.height * 0.85);
        ctx.moveTo(tree.x, tree.y - tree.height * 0.62);
        ctx.lineTo(tree.x + tree.canopyRadius * 0.72, tree.y - tree.height * 0.9);
        ctx.stroke();

        // Pitch-black mutated leaf canopy
        const cy = tree.y - tree.height;
        const r = tree.canopyRadius;
        const blobs = [
          [0, 0, r * 0.7],
          [-r * 0.55, 14, r * 0.55],
          [r * 0.55, 12, r * 0.55],
          [-r * 0.25, -24, r * 0.5],
          [r * 0.28, -22, r * 0.48],
        ];
        ctx.fillStyle = '#09090b';
        for (const [bx, by, br] of blobs) {
          ctx.beginPath();
          ctx.arc(tree.x + bx, cy + by, br, 0, Math.PI * 2);
          ctx.fill();
        }
        // Subtle ember veins inside black canopy
        ctx.strokeStyle = 'rgba(234, 88, 12, 0.32)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(tree.x - 12, cy + 6, r * 0.35, 0.2, 2.2);
        ctx.stroke();
      }

      // 5. Platforms & Broken Bridges
      for (const p of platforms) {
        if (p.x + p.w < cameraX - 20 || p.x > cameraX + logicalW + 20) continue;

        if (p.style === 'brokenBridge' && !p.repaired) {
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
          ctx.setLineDash([8, 8]);
          ctx.lineWidth = 2;
          ctx.strokeRect(p.x, p.y, p.w, p.h);
          ctx.setLineDash([]);
          continue;
        }

        if (p.style === 'concrete') {
          ctx.fillStyle = '#262b36';
          ctx.fillRect(p.x, p.y, p.w, p.h);
          ctx.fillStyle = '#3b4252';
          ctx.fillRect(p.x, p.y, p.w, 10);
          // Hazard stripes near edges
          ctx.fillStyle = '#ca8a04';
          ctx.fillRect(p.x + 4, p.y + 2, 18, 4);
          ctx.fillRect(p.x + p.w - 22, p.y + 2, 18, 4);
        } else if (p.style === 'scrap') {
          ctx.fillStyle = '#4b3629';
          ctx.fillRect(p.x, p.y, p.w, p.h);
          ctx.fillStyle = '#78553a';
          ctx.fillRect(p.x, p.y, p.w, 6);
          ctx.strokeStyle = '#1f2937';
          ctx.lineWidth = 2;
          ctx.strokeRect(p.x, p.y, p.w, p.h);
        } else if (p.style === 'bridge') {
          ctx.fillStyle = '#1e3a5f';
          ctx.fillRect(p.x, p.y, p.w, p.h);
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(p.x, p.y, p.w, 4);
        } else {
          // gantry
          ctx.fillStyle = '#334155';
          ctx.fillRect(p.x, p.y, p.w, p.h);
          ctx.fillStyle = '#64748b';
          ctx.fillRect(p.x, p.y, p.w, 5);
        }
      }

      // 6. Glowing Deep Red Acidic Water Pools (Back Layer)
      for (const pool of level.acidPools) {
        if (pool.x + pool.w < cameraX - 20 || pool.x > cameraX + logicalW + 20) continue;

        // Upward toxic crimson glow
        const glow = ctx.createLinearGradient(0, pool.y - 60, 0, pool.y + 20);
        glow.addColorStop(0, 'rgba(220, 38, 38, 0)');
        glow.addColorStop(1, 'rgba(220, 38, 38, 0.35)');
        ctx.fillStyle = glow;
        ctx.fillRect(pool.x, pool.y - 60, pool.w, 80);

        const acidGrad = ctx.createLinearGradient(0, pool.y, 0, pool.y + pool.h);
        acidGrad.addColorStop(0, '#dc2626');
        acidGrad.addColorStop(0.45, '#991b1b');
        acidGrad.addColorStop(1, '#450a0a');
        ctx.fillStyle = acidGrad;

        ctx.beginPath();
        ctx.moveTo(pool.x, pool.y + pool.h);
        ctx.lineTo(pool.x, pool.y);
        for (let wx = 0; wx <= pool.w; wx += 18) {
          const waveY = pool.y + Math.sin(nowSec * 4.5 + wx * 0.08) * 3.5;
          ctx.lineTo(pool.x + wx, waveY);
        }
        ctx.lineTo(pool.x + pool.w, pool.y + pool.h);
        ctx.closePath();
        ctx.fill();
      }

      // 6a. Red-Water Monsters (Drawn INSIDE the water depth so foreground waves blend their base!)
      for (const e of enemies) {
        if (e.type !== 'acidLurker') continue;
        if (e.x + e.w < cameraX - 100 || e.x > cameraX + logicalW + 100) continue;

        const anims =
          e.acidVariant === 'swampSpitter'
            ? sprites.swampSpitterAnims
            : sprites.waterBeastAnims;
        const cx = e.x + e.w / 2;

        if (e.dead) {
          if (!e.deathTimer || e.deathTimer <= 0) continue;
          const progress = 1 - e.deathTimer / 0.75;
          const deathIdx = Math.min(
            anims.death.length - 1,
            Math.floor(progress * anims.death.length)
          );
          const deathFrame = anims.death[deathIdx];
          ctx.save();
          ctx.globalAlpha = Math.min(1, e.deathTimer * 2.2);
          drawSheetFrameAnchoredBottom(deathFrame, cx, Math.min(646, e.y + e.h + 10), e.facing, 0.78);
          ctx.restore();
          continue;
        }

        if (e.emergeState === 'submerged') {
          // Subtle crimson water swell & peeking claws underwater—no jarring oval disc
          ctx.save();
          if (e.acidVariant === 'swampSpitter' && (e.emergeTimer ?? 1) < 0.6) {
            ctx.globalAlpha = 0.78;
            drawSheetFrameAnchoredBottom(anims.submerged[1], cx, 646, e.facing, 0.74, 8);
          }
          ctx.restore();
          continue;
        }

        ctx.save();
        if (e.hurtTimer > 0 && Math.floor(nowSec * 24) % 2 === 0) {
          ctx.globalAlpha = 0.55;
        }

        let frame: SpriteFrame;
        let footY = e.y + e.h + 10;
        let trimBottom = 0;

        if (e.emergeState === 'emerging') {
          const p = 1 - Math.max(0, e.emergeTimer ?? 0) / 0.68;
          const idx = Math.min(anims.emerge.length - 1, Math.floor(p * anims.emerge.length));
          frame = anims.emerge[idx];
          footY = 646;
        } else {
          let animKey: AcidMonsterAnimKey = 'idle';
          let fps = 9;
          if (e.hurtTimer > 0) {
            animKey = 'hurt';
            fps = 10;
          } else if (e.attackCooldown > (e.acidVariant === 'swampSpitter' ? 0.92 : 1.2)) {
            animKey = 'spit';
            fps = 10;
          } else if (e.attackCooldown < 0.32 || Math.abs(gary.x + gary.w / 2 - cx) < 95) {
            animKey = 'attack';
            fps = 10;
          }
          frame = pickFrame(anims[animKey], e.animTimer, fps);
          const inWater = e.y + e.h >= 624;
          if (inWater) {
            footY = e.acidVariant === 'swampSpitter' ? 639 : 646;
          } else {
            // Trim off the flat water-puddle rim while jumping airborne above the pool
            footY = e.y + e.h;
            trimBottom = e.acidVariant === 'waterBeast' ? 18 : 0;
          }
        }

        drawSheetFrameAnchoredBottom(frame, cx, footY, e.facing, 0.78, trimBottom);
        ctx.restore();
      }

      // 6b. Red Acid Pool Foreground Waves, Surface Crest & Monster Splash Blending
      for (const pool of level.acidPools) {
        if (pool.x + pool.w < cameraX - 20 || pool.x > cameraX + logicalW + 20) continue;

        const fgGrad = ctx.createLinearGradient(0, pool.y + 1, 0, pool.y + pool.h);
        fgGrad.addColorStop(0, 'rgba(212, 32, 32, 0.86)');
        fgGrad.addColorStop(0.28, 'rgba(153, 27, 27, 0.94)');
        fgGrad.addColorStop(1, 'rgba(69, 10, 10, 0.98)');
        ctx.fillStyle = fgGrad;

        ctx.beginPath();
        ctx.moveTo(pool.x, pool.y + pool.h);
        ctx.lineTo(pool.x, pool.y + 3);
        for (let wx = 0; wx <= pool.w; wx += 18) {
          const waveY = pool.y + 2 + Math.sin(nowSec * 4.5 + wx * 0.08 + 0.7) * 3.5;
          ctx.lineTo(pool.x + wx, waveY);
        }
        ctx.lineTo(pool.x + pool.w, pool.y + pool.h);
        ctx.closePath();
        ctx.fill();

        // Bright red-orange surface crust & bubbles
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (let wx = 0; wx <= pool.w; wx += 18) {
          const waveY = pool.y + Math.sin(nowSec * 4.5 + wx * 0.08) * 3.5;
          if (wx === 0) ctx.moveTo(pool.x + wx, waveY);
          else ctx.lineTo(pool.x + wx, waveY);
        }
        ctx.stroke();

        // Bubbling acid spheres
        ctx.fillStyle = '#fca5a5';
        for (let b = 0; b < Math.floor(pool.w / 48); b++) {
          const bx = pool.x + 22 + b * 48;
          const by = pool.y + 10 + ((nowSec * 24 + b * 19) % 24);
          ctx.beginPath();
          ctx.arc(bx, pool.y + 24 - (by - pool.y), 2.5 + (b % 2), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Surface ripple rings around acidLurker monsters in the red water
      for (const e of enemies) {
        if (e.type !== 'acidLurker' || e.dead) continue;
        if (e.x + e.w < cameraX - 80 || e.x > cameraX + logicalW + 80) continue;
        if (e.y + e.h < 620 && e.emergeState === 'active') continue;
        const cx = e.x + e.w / 2;
        const rippleR =
          e.emergeState === 'submerged'
            ? 14 + Math.sin(nowSec * 6 + e.id) * 4
            : 26 + Math.sin(nowSec * 9 + e.id) * 5;
        ctx.save();
        ctx.strokeStyle =
          e.emergeState === 'submerged'
            ? 'rgba(252, 165, 165, 0.55)'
            : 'rgba(254, 202, 202, 0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(cx, 626, rippleR, 4.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 6c. Toxic Steam Vents
      for (const vent of level.vents) {
        if (vent.x < cameraX - 40 || vent.x > cameraX + logicalW + 40) continue;
        const phase = (gary.elapsedSeconds + vent.cycleOffset) % vent.period;
        const isActive = phase < vent.activeDuration;
        const isTelegraph = phase >= vent.period - 0.65;

        // Rusted pipe nozzle
        ctx.fillStyle = '#334155';
        ctx.fillRect(vent.x - 14, vent.y - 10, 28, 12);
        ctx.fillStyle = isActive ? '#ef4444' : isTelegraph ? '#f59e0b' : '#475569';
        ctx.fillRect(vent.x - 10, vent.y - 12, 20, 4);

        if (isActive) {
          const steamGrad = ctx.createLinearGradient(0, vent.y - 108, 0, vent.y - 8);
          steamGrad.addColorStop(0, 'rgba(249, 115, 22, 0)');
          steamGrad.addColorStop(0.5, 'rgba(239, 68, 68, 0.55)');
          steamGrad.addColorStop(1, 'rgba(251, 146, 60, 0.85)');
          ctx.fillStyle = steamGrad;
          const jitter = Math.sin(nowSec * 38 + vent.x) * 3;
          ctx.fillRect(vent.x - 13 + jitter * 0.4, vent.y - 106, 26, 96);
        } else if (isTelegraph) {
          ctx.fillStyle = 'rgba(251, 191, 36, 0.45)';
          ctx.beginPath();
          ctx.arc(vent.x, vent.y - 18, 6 + Math.sin(nowSec * 20) * 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 7. Tinker Terminals, Relay Dish & Earth2 Shuttle
      for (const node of tinkerNodes) {
        if (node.x < cameraX - 180 || node.x > cameraX + logicalW + 180) continue;

        if (node.kind === 'shuttle') {
          // Emergency Earth2 Shuttle on Launchpad 9
          ctx.save();
          ctx.fillStyle = '#e2e8f0';
          ctx.beginPath();
          ctx.moveTo(node.x + 30, node.y - 165);
          ctx.quadraticCurveTo(node.x + 88, node.y - 155, node.x + 95, node.y - 15);
          ctx.lineTo(node.x - 10, node.y - 15);
          ctx.quadraticCurveTo(node.x - 5, node.y - 145, node.x + 30, node.y - 165);
          ctx.fill();
          ctx.fillStyle = '#2563eb';
          ctx.fillRect(node.x + 12, node.y - 110, 62, 16);
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(node.x + 26, node.y - 138, 34, 18);
          // Thruster base
          ctx.fillStyle = '#475569';
          ctx.fillRect(node.x + 15, node.y - 15, 56, 15);
          ctx.restore();
        } else if (node.kind === 'relay') {
          // Relay Tower
          ctx.fillStyle = '#475569';
          ctx.fillRect(node.x - 6, node.y - 110, 12, 110);
          ctx.strokeStyle = node.completed ? '#38bdf8' : '#f59e0b';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(node.x + 14, node.y - 110, 24, Math.PI * 0.7, Math.PI * 1.85);
          ctx.stroke();
        }

        // Terminal console box
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(node.x - 16, node.y - 44, 32, 44);
        ctx.fillStyle = node.completed ? '#10b981' : '#f59e0b';
        ctx.fillRect(node.x - 10, node.y - 38, 20, 14);

        if (!node.completed && node.progress > 0) {
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(node.x - 24, node.y - 58, 48, 7);
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(node.x - 24, node.y - 58, 48 * node.progress, 7);
        }
      }

      // 8. Collectibles (+ Scanner Highlight!)
      for (const c of collectibles) {
        if (c.collected) continue;
        const cy = c.y + Math.sin(c.bobPhase) * 5;
        if (c.x < cameraX - 60 || c.x > cameraX + logicalW + 60) continue;

        if (gary.scanTimer > 0) {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(c.x, cy, 20 + Math.sin(nowSec * 8) * 4, 0, Math.PI * 2);
          ctx.stroke();
        }

        if (c.kind === 'part') {
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.arc(c.x, cy, 11, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#1e293b';
          ctx.beginPath();
          ctx.arc(c.x, cy, 4, 0, Math.PI * 2);
          ctx.fill();
        } else if (c.kind === 'medkit') {
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(c.x - 11, cy - 9, 22, 18);
          ctx.fillStyle = '#10b981';
          ctx.fillRect(c.x - 2.5, cy - 6, 5, 12);
          ctx.fillRect(c.x - 6, cy - 2.5, 12, 5);
        } else if (c.kind === 'battery') {
          ctx.fillStyle = '#65a30d';
          ctx.fillRect(c.x - 8, cy - 11, 16, 22);
          ctx.fillStyle = '#bef264';
          ctx.fillRect(c.x - 4, cy - 14, 8, 4);
        } else if (c.kind === 'transmission') {
          ctx.fillStyle = '#0284c7';
          ctx.beginPath();
          ctx.arc(c.x, cy, 13, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#bae6fd';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(c.x, cy, 18 + Math.sin(nowSec * 6) * 3, -0.7, 0.7);
          ctx.stroke();
        }
      }

      // 9. Falling Black Leaves (Turning into Flames!)
      for (const leaf of fallingLeaves) {
        if (leaf.x < cameraX - 40 || leaf.x > cameraX + logicalW + 40) continue;
        ctx.save();
        ctx.translate(leaf.x, leaf.y);
        ctx.rotate(Math.sin(leaf.swayPhase) * 0.5);

        if (leaf.ignited) {
          // Outer flame aura
          const fg = ctx.createRadialGradient(0, 0, 2, 0, -2, 15);
          fg.addColorStop(0, '#fef08a');
          fg.addColorStop(0.5, '#f97316');
          fg.addColorStop(1, 'rgba(239, 68, 68, 0)');
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.arc(0, -2, 15, 0, Math.PI * 2);
          ctx.fill();
        }

        // Black leaf silhouette
        ctx.fillStyle = '#09090b';
        ctx.beginPath();
        ctx.ellipse(0, 0, 7, 4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 10. Land Mutants & Red-Water Monster Life Bars
      for (const e of enemies) {
        if (e.x + e.w < cameraX - 100 || e.x > cameraX + logicalW + 100) continue;

        if (e.type === 'acidLurker') {
          if (!e.dead && e.emergeState !== 'submerged') {
            const footY = Math.min(646, e.y + e.h + 10);
            const barY = Math.min(e.y - 14, footY - 84);
            ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
            ctx.fillRect(e.x - 2, barY, e.w + 4, 6);
            ctx.fillStyle = '#f87171';
            ctx.fillRect(e.x - 1, barY + 1, (e.w + 2) * (Math.max(0, e.hp) / e.maxHp), 4);
          }
          continue;
        }

        if (e.type === 'scrapMutant' || e.type === 'toxicSpitter') {
          const cx = e.x + e.w / 2;
          const footY = e.y + e.h + (e.type === 'scrapMutant' ? 4 : 2);

          if (e.dead) {
            if (!e.deathTimer || e.deathTimer <= 0) continue;
            const progress = 1 - e.deathTimer / 0.72;
            const deathFrames = sprites.greenMutantAnims.death;
            const deathIdx = Math.min(
              deathFrames.length - 1,
              Math.floor(progress * deathFrames.length)
            );
            ctx.save();
            ctx.globalAlpha = Math.min(1, e.deathTimer * 2.2);
            drawSheetFrameAnchoredBottom(deathFrames[deathIdx], cx, footY, e.facing, 0.72);
            ctx.restore();
            continue;
          }

          ctx.save();
          if (e.hurtTimer > 0 && Math.floor(nowSec * 24) % 2 === 0) {
            ctx.globalAlpha = 0.55;
          }

          let animKey: GreenMutantAnimKey = 'idle';
          let fps = 6;
          if (e.hurtTimer > 0) {
            animKey = 'hurt';
            fps = 10;
          } else if (e.type === 'toxicSpitter') {
            if (e.attackCooldown > 1.35 || e.attackCooldown < 0.25) {
              animKey = 'spit';
              fps = 10;
            } else if (Math.abs(gary.x + gary.w / 2 - cx) < 460) {
              animKey = 'roar';
              fps = 5;
            }
          } else {
            if (Math.abs(gary.x + gary.w / 2 - cx) < 92 && Math.abs(gary.y - e.y) < 85) {
              animKey = e.id % 2 === 0 ? 'smash' : 'swipe';
              fps = 9;
            } else if (Math.abs(e.vx) > 10) {
              animKey = 'walk';
              fps = 10;
            }
          }

          const greenFrame = pickFrame(sprites.greenMutantAnims[animKey], e.animTimer, fps);
          drawSheetFrameAnchoredBottom(greenFrame, cx, footY, e.facing, 0.72);

          const barY = footY - 96;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
          ctx.fillRect(e.x - 2, barY, e.w + 4, 6);
          ctx.fillStyle = '#84cc16';
          ctx.fillRect(e.x - 1, barY + 1, (e.w + 2) * (Math.max(0, e.hp) / e.maxHp), 4);
          ctx.restore();
          continue;
        }

        if (e.type === 'radHound') {
          const cx = e.x + e.w / 2;
          const footY = e.y + e.h + 4;

          if (e.dead) {
            if (!e.deathTimer || e.deathTimer <= 0) continue;
            const progress = 1 - e.deathTimer / 0.72;
            const deathFrames = sprites.purpleHoundAnims.death;
            const deathIdx = Math.min(
              deathFrames.length - 1,
              Math.floor(progress * deathFrames.length)
            );
            ctx.save();
            ctx.globalAlpha = Math.min(1, e.deathTimer * 2.2);
            drawSheetFrameAnchoredBottom(deathFrames[deathIdx], cx, footY, e.facing, 0.66);
            ctx.restore();
            continue;
          }

          ctx.save();
          if (e.hurtTimer > 0 && Math.floor(nowSec * 24) % 2 === 0) {
            ctx.globalAlpha = 0.55;
          }

          let animKey: PurpleHoundAnimKey = 'idle';
          let fps = 7;
          const distGaryX = Math.abs(gary.x + gary.w / 2 - cx);
          const distGaryY = Math.abs(gary.y - e.y);

          if (e.hurtTimer > 0) {
            animKey = 'hurt';
            fps = 11;
          } else if (distGaryX < 130 && distGaryY < 90) {
            animKey = 'lunge';
            fps = 12;
          } else if (Math.abs(e.vx) > 15) {
            animKey = 'run';
            fps = distGaryX < 300 ? 13 : 10;
          } else if (distGaryX < 280) {
            animKey = 'bark';
            fps = 8;
          }

          const houndFrame = pickFrame(sprites.purpleHoundAnims[animKey], e.animTimer, fps);
          drawSheetFrameAnchoredBottom(houndFrame, cx, footY, e.facing, 0.66);

          const barY = footY - 76;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
          ctx.fillRect(e.x - 2, barY, e.w + 4, 6);
          ctx.fillStyle = '#c084fc';
          ctx.fillRect(e.x - 1, barY + 1, (e.w + 2) * (Math.max(0, e.hp) / e.maxHp), 4);
          ctx.restore();
          continue;
        }

        if (e.dead) continue;

        ctx.save();
        if (e.hurtTimer > 0 && Math.floor(nowSec * 24) % 2 === 0) {
          ctx.globalAlpha = 0.55;
        }
        const bob = Math.sin(e.animTimer * 7) * 2.5;
        const cx = e.x + e.w / 2;

        // Hulking Mutant Overseer boss
        ctx.fillStyle = '#3b0764';
        ctx.beginPath();
        ctx.roundRect(e.x, e.y + 10 + bob, e.w, e.h - 10, 14);
        ctx.fill();
        ctx.fillStyle = '#65a30d';
        ctx.fillRect(e.x + 10, e.y + 22 + bob, e.w - 20, 12);
        // Glowing red eyes
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(cx + e.facing * 14, e.y + 28 + bob, 5, 0, Math.PI * 2);
        ctx.fill();

        // Monster life bar always visible above every enemy
        ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.fillRect(e.x - 2, e.y - 14, e.w + 4, 6);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(e.x - 1, e.y - 13, (e.w + 2) * (Math.max(0, e.hp) / e.maxHp), 4);
        ctx.restore();
      }

      // 10b. Forward Lockdown Barrier for Frontmost Living Enemy
      const renderBlocker = enemies.reduce<Enemy | null>((best, e) => {
        if (e.dead || e.gateX === undefined) return best;
        if (!best || (e.gateX ?? Infinity) < (best.gateX ?? Infinity)) return e;
        return best;
      }, null);

      if (
        renderBlocker?.gateX !== undefined &&
        renderBlocker.gateX >= cameraX - 60 &&
        renderBlocker.gateX <= cameraX + logicalW + 60
      ) {
        const bx = renderBlocker.gateX;
        const distToGate = bx - (gary.x + gary.w);
        const pulse = 0.55 + Math.sin(nowSec * 7) * 0.25;

        ctx.save();
        // Vertical glowing crimson containment field
        const beamGrad = ctx.createLinearGradient(bx - 12, 0, bx + 12, 0);
        beamGrad.addColorStop(0, 'rgba(244, 63, 94, 0)');
        beamGrad.addColorStop(0.5, `rgba(244, 63, 94, ${(0.48 * pulse).toFixed(2)})`);
        beamGrad.addColorStop(1, 'rgba(244, 63, 94, 0)');
        ctx.fillStyle = beamGrad;
        ctx.fillRect(bx - 12, 80, 24, 520);

        ctx.strokeStyle = `rgba(251, 113, 133, ${(0.85 * pulse).toFixed(2)})`;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([12, 8]);
        ctx.lineDashOffset = -nowSec * 45;
        ctx.beginPath();
        ctx.moveTo(bx, 85);
        ctx.lineTo(bx, 598);
        ctx.stroke();
        ctx.setLineDash([]);

        // Hazard pylon anchors
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(bx - 8, 588, 16, 12);
        ctx.fillStyle = '#f43f5e';
        ctx.fillRect(bx - 5, 590, 10, 4);

        if (distToGate < 260) {
          const badgeY = Math.max(250, Math.min(520, gary.y - 26));
          ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
          ctx.fillRect(bx - 42, badgeY - 14, 84, 18);
          ctx.strokeStyle = '#fb7185';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx - 42, badgeY - 14, 84, 18);
          ctx.fillStyle = '#fecdd3';
          ctx.font = '700 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText('LOCKED', bx, badgeY - 2);
          ctx.textAlign = 'left';

          // Target chevron over the blocking enemy so player spots it immediately
          const tx = renderBlocker.x + renderBlocker.w / 2;
          const ty = renderBlocker.y - 34 + Math.sin(nowSec * 8) * 4;
          ctx.fillStyle = '#fb7185';
          ctx.beginPath();
          ctx.moveTo(tx - 6, ty - 7);
          ctx.lineTo(tx + 6, ty - 7);
          ctx.lineTo(tx, ty);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      // 11. Projectiles
      for (const p of projectiles) {
        ctx.save();
        if (p.kind === 'acid') {
          const grad = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, p.radius * 1.9);
          grad.addColorStop(0, '#ecfccb');
          grad.addColorStop(0.55, '#84cc16');
          grad.addColorStop(1, 'rgba(101, 163, 13, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius * 1.9, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.kind === 'redAcid') {
          const grad = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, p.radius * 1.8);
          grad.addColorStop(0, '#fee2e2');
          grad.addColorStop(0.55, '#ef4444');
          grad.addColorStop(1, 'rgba(153, 27, 27, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius * 1.8, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = p.owner === 'gary' ? '#fbbf24' : '#c084fc';
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 12. Gary (Using the User's Attached Sprite Sheet!)
      const garyFootX = gary.x + gary.w / 2;
      const garyFootY = gary.y + gary.h;

      let garyAnim: GaryAnimKey = 'idleBat';
      let garyFps = 4;

      if (gary.stageDone) {
        garyAnim = 'victory';
        garyFps = 5;
      } else if (gary.hurtTimer > 0) {
        garyAnim = 'hurt';
        garyFps = 10;
      } else if (gary.attackTimer > 0) {
        garyAnim = gary.useWrenchVisual ? 'wrenchSwing' : 'batSwing';
        garyFps = 12;
      } else if (
        (keys.has('KeyK') || keys.has('KeyF') || keys.has('KeyE') || virtualControlsRef.current.tinker) &&
        gary.grounded &&
        tinkerNodes.some(
          (n) => !n.completed && Math.hypot(garyFootX - n.x, garyFootY - n.y) < 78
        )
      ) {
        garyAnim = 'tinker';
        garyFps = 8;
      } else if (gary.scanTimer > 0 && Math.abs(gary.vx) < 25) {
        garyAnim = 'scan';
        garyFps = 4;
      } else if (!gary.grounded) {
        garyAnim = gary.vy < 0 ? 'jump' : 'fall';
        garyFps = 8;
      } else if (Math.abs(gary.vx) > 340) {
        garyAnim = 'sprint';
        garyFps = 14;
      } else if (Math.abs(gary.vx) > 25) {
        garyAnim = 'run';
        garyFps = 12;
      }

      const garyFrame = pickFrame(sprites.garyAnims[garyAnim], gary.animTimer, garyFps);

      // Blink slightly during invulnerability frames
      if (gary.invulnTimer <= 0 || Math.floor(nowSec * 18) % 2 === 0) {
        drawSpriteAnchoredBottom(garyFrame, garyFootX, garyFootY, gary.facing, 86);
      }

      // Swing arc FX
      if (gary.attackTimer > 0.08) {
        ctx.save();
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        const arcX = garyFootX + gary.facing * 20;
        const arcY = gary.y + 30;
        if (gary.facing === 1) {
          ctx.arc(arcX, arcY, 36, -0.8, 0.85);
        } else {
          ctx.arc(arcX, arcY, 36, Math.PI - 0.85, Math.PI + 0.8);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Scanner radar pulse ring
      if (gary.scanTimer > 0) {
        const radius = ((2.2 - gary.scanTimer) * 260) % 260;
        ctx.strokeStyle = `rgba(56, 189, 248, ${1 - radius / 260})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(garyFootX, gary.y + 24, radius, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 13. Bat (Using the User's Attached Purple Bat Sprite Sheet!)
      let batAnim: BatAnimKey = 'fly';
      let batFps = 10;
      if (bat.hurtTimer > 0) {
        batAnim = 'hurt';
        batFps = 10;
      } else if (bat.spitTimer > 0.22) {
        batAnim = 'chargeAcid';
        batFps = 12;
      } else if (bat.spitTimer > 0) {
        batAnim = 'spitAcid';
        batFps = 10;
      } else if (gary.stageDone) {
        batAnim = 'cheer';
        batFps = 7;
      } else if (bat.mood === 'Alert') {
        batAnim = 'alert';
        batFps = 8;
      } else if (Math.abs(gary.vx) < 25) {
        batAnim = 'hoverLove';
        batFps = 6;
      }

      const batFrame = pickFrame(sprites.batAnims[batAnim], bat.animTimer, batFps);
      if (bat.invulnTimer <= 0 || Math.floor(nowSec * 18) % 2 === 0) {
        drawSpriteCentered(batFrame, bat.x, bat.y, bat.facing, 62);
      }

      // Floating life bar above Bat & Gary
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fillRect(bat.x - 22, bat.y - 36, 44, 5);
      ctx.fillStyle = bat.hp > 40 ? '#c084fc' : '#f43f5e';
      ctx.fillRect(bat.x - 21, bat.y - 35, 42 * (Math.max(0, bat.hp) / bat.maxHp), 3);

      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fillRect(garyFootX - 24, gary.y - 26, 48, 5);
      ctx.fillStyle = gary.hp > 40 ? '#10b981' : '#f43f5e';
      ctx.fillRect(garyFootX - 23, gary.y - 25, 46 * (Math.max(0, gary.hp) / gary.maxHp), 3);

      // 14. Particles & Floating Text
      for (const pt of particles) {
        ctx.save();
        ctx.globalAlpha = pt.alpha;
        if (pt.kind === 'heart') {
          ctx.fillStyle = pt.color;
          ctx.font = 'bold 14px sans-serif';
          ctx.fillText('♥', pt.x - 5, pt.y + 5);
        } else {
          ctx.fillStyle = pt.color;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      ctx.font = '700 14px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      for (const ft of floatingTexts) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, ft.life / ft.maxLife);
        ctx.fillStyle = '#09090b';
        ctx.fillText(ft.text, ft.x + 1, ft.y + 1);
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, ft.x, ft.y);
        ctx.restore();
      }
      ctx.textAlign = 'left';

      ctx.restore(); // end world camera transform
    };

    const loop = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      update(dt);
      render();
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      canvas.removeEventListener('mousedown', onMouseDown);
      canvas.removeEventListener('contextmenu', onContextMenu);
    };
  }, [sprites, stageIndex, runKey, virtualControlsRef]);

  return (
    <canvas
      ref={canvasRef}
      width={DEFAULT_LOGICAL_W}
      height={LOGICAL_H}
      className="w-full h-full object-contain select-none touch-none block bg-[#0e1116]"
    />
  );
};

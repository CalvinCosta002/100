export type GameScreenState =
  | 'TITLE_MENU'
  | 'PROLOGUE'
  | 'PLAYING'
  | 'PAUSED'
  | 'STAGE_CLEAR'
  | 'GAME_OVER'
  | 'VICTORY';

export interface SpriteFrame {
  atlas: HTMLCanvasElement;
  sx: number;
  sy: number;
  w: number;
  h: number;
  footOffsetY: number;
}

export type GaryAnimKey =
  | 'idle'
  | 'idleBat'
  | 'run'
  | 'sprint'
  | 'jump'
  | 'fall'
  | 'batSwing'
  | 'wrenchSwing'
  | 'tinker'
  | 'scan'
  | 'hurt'
  | 'victory'
  | 'exhausted';

export type BatAnimKey =
  | 'fly'
  | 'hoverLove'
  | 'chargeAcid'
  | 'spitAcid'
  | 'spitDive'
  | 'alert'
  | 'hurt'
  | 'carryWrench'
  | 'cheer'
  | 'sleep';

export type AcidMonsterAnimKey =
  | 'submerged'
  | 'emerge'
  | 'idle'
  | 'attack'
  | 'spit'
  | 'hurt'
  | 'death';

export type GreenMutantAnimKey =
  | 'idle'
  | 'roar'
  | 'walk'
  | 'swipe'
  | 'smash'
  | 'spit'
  | 'hurt'
  | 'death';

export type PurpleHoundAnimKey =
  | 'idle'
  | 'bark'
  | 'run'
  | 'lunge'
  | 'hurt'
  | 'death';

export interface Platform {
  x: number;
  y: number;
  w: number;
  h: number;
  style: 'scrap' | 'concrete' | 'gantry' | 'bridge' | 'brokenBridge';
  repairableId?: string;
  repaired?: boolean;
}

export interface AcidPool {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MutatedTree {
  x: number;
  y: number; // ground y where trunk sits
  height: number;
  canopyRadius: number;
  dropInterval: number;
  dropTimer: number;
}

export interface FallingLeaf {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  swayPhase: number;
  ignited: boolean;
  flameTimer: number;
  life: number;
}

export type EnemyType =
  | 'scrapMutant'
  | 'toxicSpitter'
  | 'radHound'
  | 'acidLurker'
  | 'overseer';

export interface Enemy {
  id: number;
  type: EnemyType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  hp: number;
  maxHp: number;
  facing: 1 | -1;
  patrolMinX: number;
  patrolMaxX: number;
  attackCooldown: number;
  hurtTimer: number;
  animTimer: number;
  dead: boolean;
  deathTimer?: number;
  acidVariant?: 'waterBeast' | 'swampSpitter';
  homePoolY?: number;
  emergeTimer?: number;
  emergeState?: 'submerged' | 'emerging' | 'active' | 'submerging';
  gateX?: number;
}

export interface ToxicVent {
  x: number;
  y: number; // platform top surface y
  cycleOffset: number;
  period: number;
  activeDuration: number;
}

export interface Projectile {
  id: number;
  owner: 'bat' | 'enemy' | 'gary';
  kind: 'acid' | 'sludge' | 'redAcid' | 'spark';
  target?: 'gary' | 'bat';
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  life: number;
}

export type CollectibleKind = 'part' | 'medkit' | 'battery' | 'transmission';

export interface Collectible {
  id: number;
  kind: CollectibleKind;
  x: number;
  y: number;
  collected: boolean;
  bobPhase: number;
  title?: string;
  message?: string;
}

export interface TinkerNode {
  id: string;
  x: number;
  y: number;
  label: string;
  kind: 'bridge' | 'relay' | 'shuttle';
  progress: number; // 0..1
  completed: boolean;
  requiredParts: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  kind?: 'spark' | 'acid' | 'flame' | 'heart' | 'dust';
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface LevelConfig {
  id: number;
  name: string;
  subtitle: string;
  objective: string;
  worldWidth: number;
  worldHeight: number;
  spawnX: number;
  spawnY: number;
  goalX: number;
  goalY: number;
  skyTop: string;
  skyBottom: string;
  smogColor: string;
  crowdDensity: number;
  platforms: Platform[];
  acidPools: AcidPool[];
  vents: ToxicVent[];
  trees: MutatedTree[];
  enemies: Omit<Enemy, 'id' | 'vx' | 'vy' | 'hurtTimer' | 'animTimer' | 'dead'>[];
  collectibles: Omit<Collectible, 'id' | 'collected' | 'bobPhase'>[];
  tinkerNodes: TinkerNode[];
  introRadio: string;
}

export interface GameHudSnapshot {
  stageIndex: number;
  stageName: string;
  objective: string;
  hp: number;
  maxHp: number;
  batHp: number;
  batMaxHp: number;
  batAcid: number; // 0..100
  batMood: 'Loving' | 'Spitting Acid' | 'Defending' | 'Alert' | 'Hurt';
  parts: number;
  totalParts: number;
  score: number;
  transmissionsFound: number;
  totalTransmissions: number;
  scanActive: boolean;
  activePrompt: string | null;
  radioBanner: { speaker: string; text: string } | null;
  bossHp: { name: string; hp: number; maxHp: number } | null;
  elapsedSeconds: number;
}

export interface SaveData {
  highestStage: number;
  bestScore: number;
  transmissionsUnlocked: string[];
  completedGame: boolean;
}

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Volume2,
  VolumeX,
  Pause,
  Play,
  RotateCcw,
  Gamepad2,
  Wrench,
  Radio,
  ShieldAlert,
  ChevronRight,
  ChevronLeft,
  Heart,
  Zap,
  RotateCw,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { GameCanvas, VirtualControlsState } from './game/GameCanvas';
import { LEVELS, PROLOGUE_SLIDES } from './game/levels';
import { sound } from './game/sound';
import { loadProcessedSprites, ProcessedSpriteSheets } from './game/spriteProcessor';
import { loadSaveData, resetSaveData, saveProgress } from './game/storage';
import { GameHudSnapshot, GameScreenState, SaveData } from './game/types';
import { PWAInstallButton } from './pwa/PWAInstallButton';
import { OfflineIndicator } from './pwa/OfflineIndicator';

function formatTime(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export default function App() {
  const [sprites, setSprites] = useState<ProcessedSpriteSheets | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [screen, setScreen] = useState<GameScreenState>('TITLE_MENU');
  const [prologueStep, setPrologueStep] = useState(0);
  const [stageIndex, setStageIndex] = useState(0);
  const [runKey, setRunKey] = useState(1);
  const [muted, setMuted] = useState(false);
  const [showTouchControls, setShowTouchControls] = useState(false);
  const [saveData, setSaveData] = useState<SaveData>(() => loadSaveData());
  const [totalRunScore, setTotalRunScore] = useState(0);
  const [lastStageStats, setLastStageStats] = useState<{
    score: number;
    parts: number;
    elapsedSeconds: number;
  } | null>(null);
  const [unlockedLogModal, setUnlockedLogModal] = useState<{
    title: string;
    message: string;
  } | null>(null);

  const [fallenCharacter, setFallenCharacter] = useState<'Gary' | 'Bat' | null>(null);

  const [hud, setHud] = useState<GameHudSnapshot>({
    stageIndex: 0,
    stageName: LEVELS[0].name,
    objective: LEVELS[0].objective,
    hp: 100,
    maxHp: 100,
    batHp: 100,
    batMaxHp: 100,
    batAcid: 100,
    batMood: 'Loving',
    parts: 0,
    totalParts: 6,
    score: 0,
    transmissionsFound: 0,
    totalTransmissions: 1,
    scanActive: false,
    activePrompt: null,
    radioBanner: null,
    bossHp: null,
    elapsedSeconds: 0,
  });

  const virtualControlsRef = useRef<VirtualControlsState>({
    left: false,
    right: false,
    jump: false,
    sprint: false,
    attack: false,
    acid: false,
    tinker: false,
    scan: false,
  });

  const [isPortrait, setIsPortrait] = useState(false);
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [dismissedRotatePrompt, setDismissedRotatePrompt] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controllerName, setControllerName] = useState<string | null>(null);
  const [isShortLandscape, setIsShortLandscape] = useState(false);

  const tryLockLandscape = useCallback(async (requestFs = false) => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    try {
      if (requestFs && !document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen rejection (e.g., iOS Safari or iframe policy)
    }
    try {
      const orientation = window.screen?.orientation as
        | (ScreenOrientation & { lock?: (mode: string) => Promise<void> })
        | undefined;
      if (orientation?.lock) {
        await orientation.lock('landscape');
      }
    } catch {
      // Orientation lock is only supported on installed PWAs / fullscreen Android browsers
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (typeof document === 'undefined') return;
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
        if (isTouchDevice) {
          await tryLockLandscape(false);
        }
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore if blocked by browser
    }
  }, [isTouchDevice, tryLockLandscape]);

  useEffect(() => {
    loadProcessedSprites()
      .then((loaded) => setSprites(loaded))
      .catch((err) => {
        console.error('Failed to process sprite sheets:', err);
        setLoadError('Could not load Gary and Bat sprite sheets.');
      });

    if (typeof window !== 'undefined') {
      const hasTouch =
        window.matchMedia('(pointer: coarse)').matches ||
        'ontouchstart' in window ||
        navigator.maxTouchPoints > 0;
      if (hasTouch) {
        setIsTouchDevice(true);
        setShowTouchControls(true);
      }

      const updateOrientation = () => {
        const w = window.visualViewport?.width ?? window.innerWidth;
        const h = window.visualViewport?.height ?? window.innerHeight;
        const portrait = w < 900 && h > w;
        setIsPortrait(portrait);
        setIsShortLandscape(!portrait && h <= 520);
        if (!portrait) {
          setDismissedRotatePrompt(false);
        }
      };

      const onFullscreenChange = () => {
        setIsFullscreen(Boolean(document.fullscreenElement));
        updateOrientation();
      };

      updateOrientation();
      window.addEventListener('resize', updateOrientation);
      window.addEventListener('orientationchange', updateOrientation);
      window.visualViewport?.addEventListener('resize', updateOrientation);
      document.addEventListener('fullscreenchange', onFullscreenChange);

      const syncConnectedPads = () => {
        if (!navigator.getGamepads) return;
        const pads = navigator.getGamepads();
        const active = Array.from(pads).find((p) => p && p.connected) ?? null;
        if (active) {
          setControllerName(active.id.split('(')[0].trim() || 'Controller');
        } else {
          setControllerName(null);
        }
      };

      const onPadConnected = (e: GamepadEvent) => {
        setControllerName(e.gamepad.id.split('(')[0].trim() || 'Controller');
        setShowTouchControls(false);
      };

      const onPadDisconnected = () => {
        syncConnectedPads();
      };

      syncConnectedPads();
      window.addEventListener('gamepadconnected', onPadConnected);
      window.addEventListener('gamepaddisconnected', onPadDisconnected);

      return () => {
        window.removeEventListener('resize', updateOrientation);
        window.removeEventListener('orientationchange', updateOrientation);
        window.visualViewport?.removeEventListener('resize', updateOrientation);
        document.removeEventListener('fullscreenchange', onFullscreenChange);
        window.removeEventListener('gamepadconnected', onPadConnected);
        window.removeEventListener('gamepaddisconnected', onPadDisconnected);
      };
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        setScreen((prev) => {
          if (prev === 'PLAYING') return 'PAUSED';
          if (prev === 'PAUSED') return 'PLAYING';
          return prev;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Poll Gamepad Start button (index 9) for Pause / Resume
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    let prevStart = false;
    const id = window.setInterval(() => {
      const pads = navigator.getGamepads();
      const gp = Array.from(pads).find((p) => p && p.connected);
      const startPressed = Boolean(gp?.buttons[9]?.pressed);
      if (startPressed && !prevStart) {
        setScreen((prev) => {
          if (prev === 'PLAYING') return 'PAUSED';
          if (prev === 'PAUSED') return 'PLAYING';
          return prev;
        });
      }
      prevStart = startPressed;
    }, 80);
    return () => window.clearInterval(id);
  }, []);

  const toggleMute = () => {
    sound.muted = !muted;
    setMuted(!muted);
  };

  const startStage = useCallback(
    (idx: number, resetScore = false) => {
      if (isTouchDevice) {
        void tryLockLandscape(true);
      }
      if (resetScore) setTotalRunScore(0);
      setFallenCharacter(null);
      setStageIndex(idx);
      setRunKey((k) => k + 1);
      setScreen('PLAYING');
    },
    [isTouchDevice, tryLockLandscape]
  );

  const handleStageComplete = useCallback(
    (stats: { score: number; parts: number; elapsedSeconds: number }) => {
      setLastStageStats(stats);
      const nextTotal = totalRunScore + stats.score;
      setTotalRunScore(nextTotal);

      const isFinalStage = stageIndex >= LEVELS.length - 1;
      const updated = saveProgress({
        highestStage: Math.min(LEVELS.length - 1, stageIndex + 1),
        bestScore: nextTotal,
        completedGame: isFinalStage,
      });
      setSaveData(updated);
      setScreen(isFinalStage ? 'VICTORY' : 'STAGE_CLEAR');
    },
    [stageIndex, totalRunScore]
  );

  const handleGameOver = useCallback(
    (stats: { score: number; stageIndex: number; fallenCharacter: 'Gary' | 'Bat' }) => {
      const updated = saveProgress({
        bestScore: totalRunScore + stats.score,
      });
      setSaveData(updated);
      setFallenCharacter(stats.fallenCharacter);
      setLastStageStats({
        score: stats.score,
        parts: hud.parts,
        elapsedSeconds: hud.elapsedSeconds,
      });
      setScreen('GAME_OVER');
    },
    [hud.elapsedSeconds, hud.parts, totalRunScore]
  );

  const handleTransmissionFound = useCallback((title: string, message: string) => {
    const updated = saveProgress({ transmissionsUnlocked: [title] });
    setSaveData(updated);
    setUnlockedLogModal({ title, message });
    setTimeout(() => {
      setUnlockedLogModal((curr) => (curr?.title === title ? null : curr));
    }, 5500);
  }, []);

  const setVirtualBtn = (key: keyof VirtualControlsState, pressed: boolean) => {
    virtualControlsRef.current[key] = pressed;
  };

  const bindVirtualBtn = (key: keyof VirtualControlsState) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
      setVirtualBtn(key, true);
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      setVirtualBtn(key, false);
    },
    onPointerCancel: () => setVirtualBtn(key, false),
    onLostPointerCapture: () => setVirtualBtn(key, false),
    onContextMenu: (e: React.MouseEvent<HTMLButtonElement>) => e.preventDefault(),
  });

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#0e1116] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#161b24] border border-slate-800 rounded-xl p-6 text-center space-y-4">
          <h1 className="font-display text-2xl font-bold text-red-400">Asset Load Error</h1>
          <p className="text-sm text-slate-300">{loadError}</p>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-amber-500 text-slate-950 font-semibold rounded-lg hover:bg-amber-400 transition-colors"
          >
            Reload Game
          </button>
        </div>
      </div>
    );
  }

  if (!sprites) {
    return (
      <div className="min-h-screen bg-[#0e1116] text-slate-100 flex flex-col items-center justify-center gap-4 p-6">
        <div className="w-10 h-10 border-2 border-amber-500 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-slate-400">Preparing Gary &amp; Bat sprite sheets...</p>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#0e1116] text-slate-100 flex flex-col">
      <OfflineIndicator />
      {/* TITLE MENU */}
      {screen === 'TITLE_MENU' && (
        <main className="flex-1 flex flex-col justify-between max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8 gap-6 sm:gap-8">
          <header className="flex items-center justify-between gap-3 sm:gap-4 border-b border-slate-800/80 pb-4 sm:pb-5">
            <span className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
              Earth2: Gary &amp; Bat
            </span>
            <div className="hidden md:flex items-center gap-3 text-xs text-slate-400">
              <span>Year 2235</span>
              <span aria-hidden="true">·</span>
              <span>3 Wasteland Stages</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular text-amber-400">
                Best Score: {saveData.bestScore.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <PWAInstallButton />
              <button
                onClick={toggleMute}
                className="flex items-center gap-2 min-h-[40px] px-3 py-2 text-xs font-medium text-slate-200 bg-[#171c26] border border-slate-700/80 rounded-lg hover:bg-[#1f2633] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                <span className="hidden xs:inline">{muted ? 'Muted' : 'Audio On'}</span>
              </button>
            </div>
          </header>

          {isTouchDevice && isPortrait && (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/40 text-xs text-amber-200">
              <div className="flex items-center gap-2 min-w-0">
                <RotateCw className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Rotate your phone to landscape for full widescreen gameplay.</span>
              </div>
              <button
                onClick={() => void tryLockLandscape(true)}
                className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Landscape
              </button>
            </div>
          )}

          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-stretch">
            {/* Story & Launch Panel */}
            <div className="lg:col-span-7 flex flex-col justify-center space-y-5 sm:space-y-6">
              <div className="space-y-3">
                <p className="text-xs font-medium text-amber-400 tracking-wide">
                  2235 Colony Evacuation · Stranded on Earth
                </p>
                <h1
                  className="font-display text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-white leading-[1.04]"
                  style={{ textWrap: 'balance' }}
                >
                  Left Behind on a Burning, Acidic Earth
                </h1>
                <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
                  Twenty-three-year-old tech nerd Gary overslept on departure morning and missed his
                  parents&apos; colony ship to Earth2. Armed with his spanner, baseball bat, and
                  gadgets—and guarded by his loyal acid-spitting purple Bat—run across packed
                  scrap slums, dodge flaming black leaves, and cross red acid rivers to catch the
                  last shuttle off Earth.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={() => {
                    setPrologueStep(0);
                    setScreen('PROLOGUE');
                  }}
                  className="flex items-center gap-2 px-6 py-3 bg-amber-500 text-slate-950 font-bold text-sm rounded-lg hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Start Story</span>
                </button>
                <button
                  onClick={() => startStage(0, true)}
                  className="flex items-center gap-2 px-5 py-3 bg-[#1a202c] text-slate-100 border border-slate-700 font-semibold text-sm rounded-lg hover:bg-[#232b3b] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Jump to Stage 1</span>
                </button>
                {saveData.highestStage > 0 && (
                  <button
                    onClick={() => startStage(saveData.highestStage, true)}
                    className="flex items-center gap-2 px-5 py-3 bg-sky-600/20 text-sky-300 border border-sky-500/40 font-semibold text-sm rounded-lg hover:bg-sky-600/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Continue Stage {saveData.highestStage + 1}</span>
                  </button>
                )}
              </div>

              {/* Stage Select */}
              <div className="pt-2 space-y-2.5">
                <h2 className="text-xs font-semibold text-slate-400">Select Stage</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {LEVELS.map((lvl, idx) => {
                    const unlocked = idx <= saveData.highestStage || idx === 0;
                    return (
                      <button
                        key={lvl.id}
                        disabled={!unlocked}
                        onClick={() => startStage(idx, true)}
                        className={`text-left p-3.5 rounded-lg border transition-colors ${
                          unlocked
                            ? 'bg-[#161b24] border-slate-700/80 hover:border-amber-500/60 hover:bg-[#1c2330] cursor-pointer'
                            : 'bg-[#12161d] border-slate-800/60 opacity-50 cursor-not-allowed'
                        }`}
                      >
                        <div className="text-sm font-semibold text-slate-100 truncate">
                          {lvl.name}
                        </div>
                        <div className="text-xs text-slate-400 mt-1 truncate">{lvl.subtitle}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Character Showcase using processed sprite sheets */}
            <div className="lg:col-span-5 bg-[#151a23] border border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-6">
              <div className="space-y-4">
                <h2 className="font-display text-xl font-bold text-white">
                  Companions in the Wasteland
                </h2>

                <div className="flex items-center gap-4 p-3.5 bg-[#1b222e] border border-slate-800 rounded-lg">
                  <img
                    src={sprites.garyPortrait}
                    alt="Gary holding his baseball bat and spanner"
                    className="w-20 h-20 object-contain shrink-0 bg-[#0e1116]/60 rounded-lg p-1"
                  />
                  <div className="min-w-0">
                    <div className="font-display text-lg font-bold text-sky-300">
                      Gary (Age 23)
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed mt-1">
                      Mohawk tech nerd in his blue tracksuit and worn brown boots. Sprints fast,
                      swings his bat, and repairs bridges and relays with his spanner.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4 p-3.5 bg-[#1b222e] border border-slate-800 rounded-lg">
                  <img
                    src={sprites.batPortrait}
                    alt="Bat, Gary's purple mutant companion"
                    className="w-20 h-20 object-contain shrink-0 bg-[#0e1116]/60 rounded-lg p-1"
                  />
                  <div className="min-w-0">
                    <div className="font-display text-lg font-bold text-purple-300">
                      Bat (Mutant Companion)
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed mt-1">
                      Purple mutant bat who adores Gary and never leaves his side. Automatically
                      spits green acid whenever Gary is under attack.
                    </p>
                  </div>
                </div>
              </div>

              {/* Compact Controls Reference */}
              <div className="border-t border-slate-800 pt-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-300">Controls</span>
                  <span className="text-xs text-slate-500">
                    {controllerName ? `Controller: ${controllerName}` : 'Keyboard · Touch · Controller'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-slate-300">
                  <div>
                    <span className="font-mono-tabular text-amber-400">A/D · Stick</span> · Run
                  </div>
                  <div>
                    <span className="font-mono-tabular text-amber-400">Shift · LB/LT</span> · Sprint
                  </div>
                  <div>
                    <span className="font-mono-tabular text-amber-400">W/Space · A</span> · Jump
                  </div>
                  <div>
                    <span className="font-mono-tabular text-amber-400">J/Click · X/B</span> · Bat Hit
                  </div>
                  <div>
                    <span className="font-mono-tabular text-lime-400">L/Q/R-Clk · Y/RT</span> · Acid
                  </div>
                  <div>
                    <span className="font-mono-tabular text-sky-400">K/F · RB</span> · Tinker
                  </div>
                  <div>
                    <span className="font-mono-tabular text-sky-400">C/Tab · Select</span> · Scan
                  </div>
                  <div>
                    <span className="font-mono-tabular text-slate-400">Esc/P · Start</span> · Pause
                  </div>
                </div>
              </div>
            </div>
          </section>

          <footer className="flex items-center justify-between text-xs text-slate-500 border-t border-slate-800/70 pt-4">
            <span>
              Transmissions Found: {saveData.transmissionsUnlocked.length}/3
              {saveData.completedGame ? ' · Escaped to Earth2' : ''}
            </span>
            {saveData.bestScore > 0 && (
              <button
                onClick={() => setSaveData(resetSaveData())}
                className="text-slate-400 hover:text-slate-200 underline underline-offset-4 cursor-pointer"
              >
                Reset Local Progress
              </button>
            )}
          </footer>
        </main>
      )}

      {/* PROLOGUE STORY CUTSCENE */}
      {screen === 'PROLOGUE' && (
        <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <div className="max-w-3xl w-full max-h-[90dvh] overflow-y-auto bg-[#151a23] border border-slate-800 rounded-xl p-5 sm:p-8 space-y-5 sm:space-y-6">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>{PROLOGUE_SLIDES[prologueStep].year}</span>
              <span>
                Chapter {prologueStep + 1} of {PROLOGUE_SLIDES.length}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6 items-center">
              <div className="md:col-span-4 flex items-center justify-center gap-3 bg-[#0e1116] border border-slate-800 rounded-lg p-4 sm:p-5">
                <img
                  src={sprites.garyPortrait}
                  alt="Gary"
                  className="w-20 h-20 sm:w-24 sm:h-24 object-contain"
                />
                <img
                  src={sprites.batPortrait}
                  alt="Bat"
                  className="w-16 h-16 sm:w-20 sm:h-20 object-contain"
                />
              </div>
              <div className="md:col-span-8 space-y-2.5 sm:space-y-3">
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                  {PROLOGUE_SLIDES[prologueStep].heading}
                </h2>
                <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                  {PROLOGUE_SLIDES[prologueStep].body}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-800">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setScreen('TITLE_MENU')}
                  className="min-h-[40px] px-3 py-2 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Back to Title
                </button>
                <button
                  onClick={() => startStage(0, true)}
                  className="min-h-[40px] px-3.5 py-2 text-xs font-medium text-slate-300 bg-[#1d2432] rounded-lg hover:bg-[#263042] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Skip Intro
                </button>
              </div>

              <div className="flex items-center gap-2.5 sm:gap-3 ml-auto">
                {prologueStep > 0 && (
                  <button
                    onClick={() => setPrologueStep((s) => s - 1)}
                    className="flex items-center gap-1 min-h-[42px] px-3.5 sm:px-4 py-2 text-sm font-medium text-slate-200 bg-[#1d2432] rounded-lg hover:bg-[#263042] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Previous</span>
                  </button>
                )}
                {prologueStep < PROLOGUE_SLIDES.length - 1 ? (
                  <button
                    onClick={() => setPrologueStep((s) => s + 1)}
                    className="flex items-center gap-1 min-h-[42px] px-4 sm:px-5 py-2 text-sm font-bold text-slate-950 bg-amber-500 rounded-lg hover:bg-amber-400 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    onClick={() => startStage(0, true)}
                    className="flex items-center gap-2 min-h-[42px] px-4 sm:px-5 py-2 text-sm font-bold text-slate-950 bg-amber-500 rounded-lg hover:bg-amber-400 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Begin Stage 1</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </main>
      )}

      {/* ACTIVE GAMEPLAY + HUD */}
      {(screen === 'PLAYING' ||
        screen === 'PAUSED' ||
        screen === 'STAGE_CLEAR' ||
        screen === 'GAME_OVER' ||
        screen === 'VICTORY') && (
        <div className="flex-1 flex flex-col h-[100dvh] w-full overflow-hidden">
          {/* Unobtrusive Top HUD Bar */}
          <header
            className={`bg-[#131720] border-b border-slate-800 flex items-center justify-between gap-2 sm:gap-4 shrink-0 ${
              isShortLandscape ? 'px-2.5 py-1' : 'px-2.5 sm:px-4 py-1.5 sm:py-2.5'
            }`}
          >
            {/* Left: Gary & Bat Life Bars */}
            <div className="flex items-center gap-2.5 sm:gap-5 min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                <img
                  src={sprites.garyPortrait}
                  alt="Gary"
                  className="w-7 h-7 sm:w-9 sm:h-9 object-contain bg-[#0e1116] rounded-md border border-slate-700 shrink-0"
                />
                <div className="w-[78px] sm:w-28 md:w-32">
                  <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium mb-0.5 sm:mb-1">
                    <span className="text-slate-200 flex items-center gap-1">
                      <Heart className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-rose-400 shrink-0" />
                      <span className="hidden xs:inline">Gary</span>
                    </span>
                    <span className="font-mono-tabular text-slate-300">
                      {hud.hp}/{hud.maxHp}
                    </span>
                  </div>
                  <div className="h-1.5 sm:h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-150 ${
                        hud.hp > 40 ? 'bg-emerald-500' : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.max(0, (hud.hp / hud.maxHp) * 100)}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                <img
                  src={sprites.batPortrait}
                  alt="Bat"
                  className="w-7 h-7 sm:w-9 sm:h-9 object-contain bg-[#0e1116] rounded-md border border-slate-700 shrink-0"
                />
                <div className="w-[92px] sm:w-36 md:w-40 space-y-0.5 sm:space-y-1">
                  <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium">
                    <span className="text-purple-300 flex items-center gap-1">
                      <Heart className="w-3 h-3 text-purple-400 shrink-0" />
                      <span className="hidden xs:inline">Bat</span>
                    </span>
                    <span className="font-mono-tabular text-slate-200">
                      {hud.batHp}/{hud.batMaxHp}
                    </span>
                  </div>
                  <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-150 ${
                        hud.batHp > 40 ? 'bg-purple-500' : 'bg-rose-500'
                      }`}
                      style={{
                        width: `${Math.max(0, (hud.batHp / hud.batMaxHp) * 100)}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] sm:text-[11px] font-medium">
                    <span className="text-lime-300 flex items-center gap-1 truncate">
                      <Zap className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-lime-400 shrink-0" />
                      <span className="hidden sm:inline">Acid · {hud.batMood}</span>
                      <span className="sm:hidden">Acid</span>
                    </span>
                    <span className="font-mono-tabular text-lime-300">{hud.batAcid}%</span>
                  </div>
                  <div className="h-1 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-lime-500 transition-all duration-150"
                      style={{ width: `${Math.max(0, hud.batAcid)}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Center: Stage & Objective (Wide screens) */}
            <div className="hidden xl:flex flex-col items-center text-center max-w-md">
              <div className="text-xs font-bold text-amber-400">{hud.stageName}</div>
              <div className="text-xs text-slate-400 truncate max-w-md">{hud.objective}</div>
            </div>

            {/* Right: Parts, Score, Time, Controls */}
            <div className="flex items-center gap-2 sm:gap-4 shrink-0">
              <div className="hidden md:flex items-center gap-2.5 lg:gap-3 text-xs text-slate-300 font-mono-tabular">
                <span className="flex items-center gap-1 text-amber-300">
                  <Wrench className="w-3.5 h-3.5" /> {hud.parts}/{hud.totalParts}
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span className="hidden lg:flex items-center gap-1 text-sky-300">
                  <Radio className="w-3.5 h-3.5" /> {hud.transmissionsFound}/
                  {hud.totalTransmissions}
                </span>
                <span aria-hidden="true" className="hidden lg:inline text-slate-600">
                  ·
                </span>
                <span>{(totalRunScore + hud.score).toLocaleString()}</span>
                <span aria-hidden="true" className="hidden lg:inline text-slate-600">
                  ·
                </span>
                <span className="hidden lg:inline">{formatTime(hud.elapsedSeconds)}</span>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2">
                {controllerName && (
                  <span
                    title={`Controller connected: ${controllerName}`}
                    className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-[10px] font-semibold text-emerald-300 whitespace-nowrap"
                  >
                    <Gamepad2 className="w-3 h-3" />
                    <span>Pad</span>
                  </span>
                )}
                <button
                  onClick={() => void toggleFullscreen()}
                  title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Landscape'}
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center p-2 bg-[#1a202c] border border-slate-700 rounded-lg text-slate-300 hover:bg-[#232b3b] transition-colors cursor-pointer"
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>
                <button
                  onClick={() => setShowTouchControls((v) => !v)}
                  title="Toggle On-Screen Controls"
                  className={`min-w-[36px] min-h-[36px] flex items-center justify-center p-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                    showTouchControls
                      ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                      : 'bg-[#1a202c] border-slate-700 text-slate-300 hover:bg-[#232b3b]'
                  }`}
                >
                  <Gamepad2 className="w-4 h-4" />
                </button>
                <button
                  onClick={toggleMute}
                  title={muted ? 'Unmute' : 'Mute'}
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center p-2 bg-[#1a202c] border border-slate-700 rounded-lg text-slate-300 hover:bg-[#232b3b] transition-colors cursor-pointer"
                >
                  {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <button
                  onClick={() =>
                    setScreen((s) => (s === 'PLAYING' ? 'PAUSED' : 'PLAYING'))
                  }
                  className="min-h-[36px] flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-[#1a202c] border border-slate-700 rounded-lg text-xs font-medium text-slate-200 hover:bg-[#232b3b] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Pause</span>
                </button>
              </div>
            </div>
          </header>

          {/* Compact Secondary Strip on Mobile/Small Tablets (< md) */}
          <div className="md:hidden bg-[#0f131b] border-b border-slate-800/80 px-3 py-1 flex items-center justify-between text-[11px] text-slate-300 font-mono-tabular shrink-0">
            <span className="text-amber-400 font-semibold truncate mr-2">{hud.stageName}</span>
            <div className="flex items-center gap-2.5 shrink-0">
              <span className="text-amber-300">
                Parts {hud.parts}/{hud.totalParts}
              </span>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span>{(totalRunScore + hud.score).toLocaleString()} pts</span>
            </div>
          </div>

          {/* Game Canvas Viewport */}
          <div className="relative flex-1 min-h-0 bg-[#0b0e13] flex items-center justify-center overflow-hidden">
            <GameCanvas
              sprites={sprites}
              stageIndex={stageIndex}
              paused={screen !== 'PLAYING'}
              runKey={runKey}
              virtualControlsRef={virtualControlsRef}
              onHudUpdate={setHud}
              onTransmissionFound={handleTransmissionFound}
              onStageComplete={handleStageComplete}
              onGameOver={handleGameOver}
            />

            {/* Boss HP Bar */}
            {hud.bossHp && screen === 'PLAYING' && (
              <div className="absolute top-2.5 left-1/2 -translate-x-1/2 w-64 sm:w-80 max-w-[calc(100vw-1.5rem)] bg-[#131720]/90 border border-purple-500/50 rounded-lg px-3 py-1.5 sm:px-3.5 sm:py-2 pointer-events-none">
                <div className="flex items-center justify-between text-xs font-semibold text-purple-200 mb-1">
                  <span className="flex items-center gap-1.5 truncate">
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    <span className="truncate">{hud.bossHp.name}</span>
                  </span>
                  <span className="font-mono-tabular shrink-0 ml-2">
                    {hud.bossHp.hp}/{hud.bossHp.maxHp}
                  </span>
                </div>
                <div className="h-2 bg-slate-900 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-rose-500 transition-all duration-150"
                    style={{
                      width: `${Math.max(0, (hud.bossHp.hp / hud.bossHp.maxHp) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Radio Story Banner */}
            {(unlockedLogModal || hud.radioBanner) && screen === 'PLAYING' && (
              <div className="absolute top-2.5 left-3 right-3 sm:right-auto sm:max-w-md bg-[#131720]/92 border border-sky-500/40 rounded-lg px-3.5 py-2 pointer-events-none">
                <div className="text-xs font-bold text-sky-400">
                  {unlockedLogModal ? unlockedLogModal.title : hud.radioBanner?.speaker}
                </div>
                <p className="text-xs text-slate-200 leading-relaxed mt-0.5">
                  {unlockedLogModal ? unlockedLogModal.message : hud.radioBanner?.text}
                </p>
              </div>
            )}

            {/* Contextual Tinker / Interactive Prompt */}
            {hud.activePrompt && screen === 'PLAYING' && (
              <div
                className={`absolute left-1/2 -translate-x-1/2 max-w-[calc(100vw-2rem)] bg-[#131720]/95 border border-amber-500/60 rounded-lg px-3 py-1.5 text-xs font-semibold text-amber-300 pointer-events-none text-center ${
                  showTouchControls && !isPortrait ? 'bottom-[68px] sm:bottom-[74px]' : 'bottom-3 sm:bottom-6'
                }`}
              >
                {hud.activePrompt}
              </div>
            )}

            {/* Landscape / Wide-Screen Overlay Touch Controls (Single Compact Row, Pointer-Captured) */}
            {showTouchControls && !isPortrait && screen === 'PLAYING' && (
              <div className="absolute inset-x-0 bottom-1.5 px-2 sm:px-4 pb-[env(safe-area-inset-bottom)] flex items-end justify-between gap-2 pointer-events-none select-none">
                <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto shrink-0">
                  <button
                    {...bindVirtualBtn('left')}
                    className="touch-btn w-12 h-11 sm:w-14 sm:h-12 rounded-xl bg-slate-900/60 backdrop-blur-xs border border-slate-600/80 text-slate-100 text-[11px] sm:text-xs font-bold active:bg-amber-500 active:text-slate-950"
                  >
                    Left
                  </button>
                  <button
                    {...bindVirtualBtn('right')}
                    className="touch-btn w-12 h-11 sm:w-14 sm:h-12 rounded-xl bg-slate-900/60 backdrop-blur-xs border border-slate-600/80 text-slate-100 text-[11px] sm:text-xs font-bold active:bg-amber-500 active:text-slate-950"
                  >
                    Right
                  </button>
                  <button
                    {...bindVirtualBtn('sprint')}
                    className="touch-btn h-11 sm:h-12 px-2.5 sm:px-3 rounded-xl bg-slate-900/60 backdrop-blur-xs border border-slate-600/80 text-amber-300 text-[11px] sm:text-xs font-bold active:bg-amber-500 active:text-slate-950 whitespace-nowrap"
                  >
                    Run
                  </button>
                </div>

                <div className="flex items-center flex-nowrap justify-end gap-1.5 sm:gap-2 pointer-events-auto shrink-0">
                  <button
                    {...bindVirtualBtn('scan')}
                    className="touch-btn px-2.5 sm:px-3 h-11 sm:h-12 rounded-xl bg-sky-900/65 backdrop-blur-xs border border-sky-500/60 text-[11px] sm:text-xs font-bold text-sky-200 active:bg-sky-500 active:text-slate-950 whitespace-nowrap"
                  >
                    Scan
                  </button>
                  <button
                    {...bindVirtualBtn('tinker')}
                    className="touch-btn px-2.5 sm:px-3 h-11 sm:h-12 rounded-xl bg-amber-900/65 backdrop-blur-xs border border-amber-500/60 text-[11px] sm:text-xs font-bold text-amber-200 active:bg-amber-500 active:text-slate-950 whitespace-nowrap"
                  >
                    Tinker
                  </button>
                  <button
                    {...bindVirtualBtn('acid')}
                    className="touch-btn px-2.5 sm:px-3 h-11 sm:h-12 rounded-xl bg-lime-900/65 backdrop-blur-xs border border-lime-500/60 text-[11px] sm:text-xs font-bold text-lime-200 active:bg-lime-500 active:text-slate-950 whitespace-nowrap"
                  >
                    Acid
                  </button>
                  <button
                    {...bindVirtualBtn('attack')}
                    className="touch-btn px-3 sm:px-3.5 h-11 sm:h-12 rounded-xl bg-rose-900/70 backdrop-blur-xs border border-rose-500/60 text-[11px] sm:text-xs font-bold text-rose-100 active:bg-rose-500 active:text-white whitespace-nowrap"
                  >
                    Hit
                  </button>
                  <button
                    {...bindVirtualBtn('jump')}
                    className="touch-btn px-3.5 sm:px-5 h-11 sm:h-12 rounded-xl bg-amber-500/90 text-slate-950 text-xs font-extrabold active:bg-amber-400 whitespace-nowrap"
                  >
                    Jump
                  </button>
                </div>
              </div>
            )}

            {/* Mobile Portrait -> Landscape Rotation Overlay */}
            {isTouchDevice && isPortrait && !dismissedRotatePrompt && screen === 'PLAYING' && (
              <div className="absolute inset-0 z-40 bg-[#0b0e13]/95 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center gap-5">
                <div className="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center">
                  <RotateCw className="w-8 h-8 text-amber-400 animate-spin" style={{ animationDuration: '4s' }} />
                </div>
                <div className="space-y-2 max-w-xs">
                  <h2 className="font-display text-3xl font-bold text-white">
                    Rotate to Landscape
                  </h2>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Turn your phone sideways for full widescreen space across Stage 2&apos;s red
                    rivers and monsters.
                  </p>
                </div>
                <div className="flex flex-col gap-2.5 w-full max-w-xs">
                  <button
                    onClick={() => void tryLockLandscape(true)}
                    className="w-full min-h-[46px] px-5 py-3 rounded-xl bg-amber-500 text-slate-950 font-bold text-sm hover:bg-amber-400 transition-colors cursor-pointer"
                  >
                    Switch to Landscape &amp; Fullscreen
                  </button>
                  <button
                    onClick={() => setDismissedRotatePrompt(true)}
                    className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-transparent border border-slate-700 text-slate-400 text-xs font-medium hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    Continue in portrait anyway
                  </button>
                </div>
              </div>
            )}

            {/* PAUSED MODAL */}
            {screen === 'PAUSED' && (
              <div className="absolute inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6">
                <div className="max-w-sm w-full max-h-[88dvh] overflow-y-auto bg-[#151a23] border border-slate-700 rounded-xl p-5 sm:p-6 space-y-4 sm:space-y-5 text-center">
                  <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                    Game Paused
                  </h2>
                  <p className="text-xs text-slate-400">
                    {hud.stageName} · Score {(totalRunScore + hud.score).toLocaleString()}
                  </p>
                  <div className="flex flex-col gap-2.5">
                    <button
                      onClick={() => setScreen('PLAYING')}
                      className="w-full min-h-[44px] py-2.5 bg-amber-500 text-slate-950 font-bold text-sm rounded-lg hover:bg-amber-400 transition-colors cursor-pointer"
                    >
                      Resume
                    </button>
                    <button
                      onClick={() => startStage(stageIndex, false)}
                      className="w-full py-2.5 bg-[#1d2432] text-slate-100 font-semibold text-sm rounded-lg hover:bg-[#263042] transition-colors cursor-pointer"
                    >
                      Restart Level
                    </button>
                    <button
                      onClick={() => setScreen('TITLE_MENU')}
                      className="w-full py-2.5 bg-transparent border border-slate-700 text-slate-300 font-medium text-sm rounded-lg hover:bg-[#1d2432] transition-colors cursor-pointer"
                    >
                      Title Menu
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* STAGE CLEAR MODAL */}
            {screen === 'STAGE_CLEAR' && (
              <div className="absolute inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6">
                <div className="max-w-md w-full max-h-[88dvh] overflow-y-auto bg-[#151a23] border border-slate-700 rounded-xl p-5 sm:p-7 space-y-4 sm:space-y-5 text-center">
                  <div className="flex justify-center gap-3">
                    <img
                      src={sprites.garyPortrait}
                      alt="Gary celebrating"
                      className="w-14 h-14 sm:w-16 sm:h-16 object-contain"
                    />
                    <img
                      src={sprites.batPortrait}
                      alt="Bat cheering"
                      className="w-14 h-14 sm:w-16 sm:h-16 object-contain"
                    />
                  </div>
                  <div className="space-y-1">
                    <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                      Stage {stageIndex + 1} Complete
                    </h2>
                    <p className="text-sm text-slate-300">
                      Relay powered! Gary and Bat lock onto the next signal toward Launchpad 9.
                    </p>
                  </div>
                  {lastStageStats && (
                    <div className="grid grid-cols-3 gap-3 py-3 border-y border-slate-800 text-xs">
                      <div>
                        <div className="text-slate-400">Stage Score</div>
                        <div className="font-mono-tabular text-base font-bold text-amber-400 mt-0.5">
                          {lastStageStats.score.toLocaleString()}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Tech Parts</div>
                        <div className="font-mono-tabular text-base font-bold text-sky-400 mt-0.5">
                          {lastStageStats.parts}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Time</div>
                        <div className="font-mono-tabular text-base font-bold text-slate-200 mt-0.5">
                          {formatTime(lastStageStats.elapsedSeconds)}
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-center gap-3">
                    <button
                      onClick={() => startStage(stageIndex + 1, false)}
                      className="flex items-center gap-2 min-h-[44px] px-6 py-2.5 bg-amber-500 text-slate-950 font-bold text-sm rounded-lg hover:bg-amber-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <span>Next Stage</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* GAME OVER MODAL */}
            {screen === 'GAME_OVER' && (
              <div className="absolute inset-0 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6">
                <div className="max-w-md w-full max-h-[88dvh] overflow-y-auto bg-[#151a23] border border-rose-900/60 rounded-xl p-5 sm:p-7 space-y-4 sm:space-y-5 text-center">
                  <div className="space-y-2">
                    <h2 className="font-display text-2xl sm:text-3xl font-bold text-rose-400">
                      {fallenCharacter === 'Bat'
                        ? 'Bat Ran Out of Life'
                        : 'Gary Ran Out of Life'}
                    </h2>
                    <p className="text-sm text-slate-300">
                      {fallenCharacter === 'Bat'
                        ? 'Your loyal purple Bat took too much damage in the wasteland. Without Bat, Gary cannot survive alone.'
                        : 'The acid, flames, and mutants overwhelmed Gary. Keep both Gary and Bat healthy!'}
                    </p>
                  </div>
                  <div className="text-xs text-slate-400 font-mono-tabular">
                    Final Run Score: {(totalRunScore + (lastStageStats?.score ?? 0)).toLocaleString()}
                  </div>
                  <div className="flex items-center justify-center gap-3">
                    <button
                      onClick={() => startStage(0, true)}
                      className="flex items-center gap-2 min-h-[44px] px-5 py-2.5 bg-amber-500 text-slate-950 font-bold text-sm rounded-lg hover:bg-amber-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Start Afresh</span>
                    </button>
                    <button
                      onClick={() => setScreen('TITLE_MENU')}
                      className="min-h-[44px] px-4 py-2.5 bg-[#1d2432] text-slate-200 font-semibold text-sm rounded-lg hover:bg-[#263042] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Title Menu
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* FINAL VICTORY MODAL */}
            {screen === 'VICTORY' && (
              <div className="absolute inset-0 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6">
                <div className="max-w-lg w-full max-h-[88dvh] overflow-y-auto bg-[#151a23] border border-sky-500/40 rounded-xl p-5 sm:p-8 space-y-5 text-center">
                  <div className="flex justify-center gap-4">
                    <img
                      src={sprites.garyPortrait}
                      alt="Gary victorious"
                      className="w-16 h-16 sm:w-20 sm:h-20 object-contain"
                    />
                    <img
                      src={sprites.batPortrait}
                      alt="Bat happy"
                      className="w-16 h-16 sm:w-20 sm:h-20 object-contain"
                    />
                  </div>
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-sky-400">
                      Launchpad Sector 9 · Liftoff Confirmed
                    </p>
                    <h2 className="font-display text-3xl sm:text-4xl font-extrabold text-white">
                      Bound for Earth2!
                    </h2>
                    <p className="text-sm text-slate-300 leading-relaxed">
                      With the Mutant Overseer defeated and the Emergency Shuttle hotwired with his
                      trusty spanner, Gary blasts through the smoggy sky—his loyal purple Bat curled
                      happily on his shoulder—straight toward Earth2 and his parents.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-4 py-3 border-y border-slate-800 text-xs">
                    <div>
                      <div className="text-slate-400">Final Total Score</div>
                      <div className="font-mono-tabular text-xl font-bold text-amber-400 mt-0.5">
                        {totalRunScore.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Parent Logs Found</div>
                      <div className="font-mono-tabular text-xl font-bold text-sky-400 mt-0.5">
                        {saveData.transmissionsUnlocked.length}/3
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-center gap-3">
                    <button
                      onClick={() => startStage(0, true)}
                      className="min-h-[44px] px-6 py-2.5 bg-amber-500 text-slate-950 font-bold text-sm rounded-lg hover:bg-amber-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Play Again
                    </button>
                    <button
                      onClick={() => setScreen('TITLE_MENU')}
                      className="min-h-[44px] px-5 py-2.5 bg-[#1d2432] text-slate-200 font-semibold text-sm rounded-lg hover:bg-[#263042] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Title Menu
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Dedicated Portrait Touch Deck (Zero Canvas Obstruction if User Chooses Portrait) */}
          {showTouchControls && isPortrait && screen === 'PLAYING' && (
            <div className="shrink-0 bg-[#131720] border-t border-slate-800 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] select-none">
              <div className="flex items-center justify-between gap-2 max-w-lg mx-auto">
                {/* D-Pad + Sprint */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      {...bindVirtualBtn('left')}
                      className="touch-btn w-14 h-14 rounded-xl bg-[#1b2230] border border-slate-700 text-slate-100 text-xs font-bold active:bg-amber-500 active:text-slate-950"
                    >
                      Left
                    </button>
                    <button
                      {...bindVirtualBtn('right')}
                      className="touch-btn w-14 h-14 rounded-xl bg-[#1b2230] border border-slate-700 text-slate-100 text-xs font-bold active:bg-amber-500 active:text-slate-950"
                    >
                      Right
                    </button>
                  </div>
                  <button
                    {...bindVirtualBtn('sprint')}
                    className="touch-btn h-11 rounded-xl bg-[#1b2230] border border-slate-700 text-amber-300 text-xs font-bold active:bg-amber-500 active:text-slate-950"
                  >
                    Hold to Sprint
                  </button>
                </div>

                {/* Action Cluster */}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    {...bindVirtualBtn('scan')}
                    className="touch-btn min-w-[54px] h-12 px-2 rounded-xl bg-sky-900/60 border border-sky-600/60 text-xs font-bold text-sky-200 active:bg-sky-500 active:text-slate-950"
                  >
                    Scan
                  </button>
                  <button
                    {...bindVirtualBtn('tinker')}
                    className="touch-btn min-w-[54px] h-12 px-2 rounded-xl bg-amber-900/60 border border-amber-500/60 text-xs font-bold text-amber-200 active:bg-amber-500 active:text-slate-950"
                  >
                    Tinker
                  </button>
                  <button
                    {...bindVirtualBtn('acid')}
                    className="touch-btn min-w-[54px] h-12 px-2 rounded-xl bg-lime-900/60 border border-lime-500/60 text-xs font-bold text-lime-200 active:bg-lime-500 active:text-slate-950"
                  >
                    Acid
                  </button>
                  <button
                    {...bindVirtualBtn('attack')}
                    className="touch-btn col-span-1 h-14 px-2 rounded-xl bg-rose-900/70 border border-rose-500/60 text-xs font-bold text-rose-100 active:bg-rose-500 active:text-white"
                  >
                    Bat Hit
                  </button>
                  <button
                    {...bindVirtualBtn('jump')}
                    className="touch-btn col-span-2 h-14 px-4 rounded-xl bg-amber-500 text-slate-950 text-sm font-extrabold active:bg-amber-400"
                  >
                    Jump
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

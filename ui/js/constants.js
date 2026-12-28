/**
 * Frontier Motion Smash — Shared Domain Constants & Move Table
 */
import {
  NOSE, L_SH, R_SH, L_EL, R_EL, L_WR, R_WR, L_HP, R_HP, L_KN, R_KN, L_AN, R_AN,
  normalizeLandmarks,
} from "./engine.js";

export const HAND_TIPS = [4, 8, 12, 16, 20];
export const FLOOR_Y = 366;

export const STAGE_ZONES = {
  shield: { x1: 140, x2: 530, yTop: 336, yBot: 378 },
  jab:    { cx: 478, cy: 256, r: 46 },
  smash:  { cx: 604, cy: 256, r: 42 },
  upper:  { x1: 140, x2: 530, yLine: 152 },
};

export const MOVES = {
  jab:      { id: "jab",      name: "JAB",       dmg: 9,  kb: 6,  color: "#22c55e", ms: 46, pad: "padA" },
  ftilt:    { id: "ftilt",    name: "F-TILT →",  dmg: 12, kb: 9,  color: "#4ade80", ms: 48, pad: "padA" },
  utilt:    { id: "utilt",    name: "U-TILT ↑",  dmg: 11, kb: 8,  color: "#4ade80", ms: 48, pad: "padA" },
  dtilt:    { id: "dtilt",    name: "D-TILT ↓",  dmg: 10, kb: 7,  color: "#4ade80", ms: 46, pad: "padA" },
  upper:    { id: "upper",    name: "UP+B",      dmg: 18, kb: 12, color: "#a855f7", ms: 54, pad: "padB" },
  nspec:    { id: "nspec",    name: "NEUT-B",    dmg: 15, kb: 10, color: "#c084fc", ms: 58, pad: "padB" },
  sideb:    { id: "sideb",    name: "SIDE-B →",  dmg: 19, kb: 14, color: "#c084fc", ms: 60, dashHit: true, pad: "padB" },
  downb:    { id: "downb",    name: "DOWN-B ↓",  dmg: 16, kb: 11, color: "#a855f7", ms: 56, pad: "padB" },
  guard:    { id: "guard",    name: "SHIELD",    dmg: 0,  kb: 0,  color: "#38bdf8", ms: 34, shield: true, pad: "padL" },
  roll:     { id: "roll",     name: "ROLL",      dmg: 0,  kb: 0,  color: "#7dd3fc", ms: 36, shield: true, pad: "padL" },
  roll_f:   { id: "roll_f",   name: "ROLL →",    dmg: 0,  kb: 0,  color: "#38bdf8", ms: 34, rollDir: 1,  pad: "padL" },
  roll_b:   { id: "roll_b",   name: "ROLL ←",    dmg: 0,  kb: 0,  color: "#7dd3fc", ms: 34, rollDir: -1, pad: "padL" },
  jump:     { id: "jump",     name: "JUMP ↑",    dmg: 0,  kb: 0,  color: "#fde047", ms: 24, jump: true,  pad: "padB" },
  walk_r:   { id: "walk_r",   name: "WALK →",    dmg: 0,  kb: 0,  color: "#34d399", ms: 24, walkDir: 1,  pad: "padA" },
  walk_l:   { id: "walk_l",   name: "WALK ←",    dmg: 0,  kb: 0,  color: "#34d399", ms: 24, walkDir: -1, pad: "padA" },
  dash_r:   { id: "dash_r",   name: "DASH →",    dmg: 0,  kb: 0,  color: "#fde047", ms: 22, dashDir: 1,  pad: "padS" },
  dash_l:   { id: "dash_l",   name: "DASH ←",    dmg: 0,  kb: 0,  color: "#fde047", ms: 22, dashDir: -1, pad: "padS" },
  grab:     { id: "grab",     name: "GRAB (Z)",  dmg: 13, kb: 10, color: "#2dd4bf", ms: 50, pad: "padZ" },
  fsmash:   { id: "fsmash",   name: "F-SMASH",   dmg: 22, kb: 15, color: "#f59e0b", ms: 62, pad: "padS" },
  fireball: { id: "fireball", name: "FIREBALL!", dmg: 26, kb: 16, color: "#f97316", ms: 70, proj: "🔥", pad: "padF" },
  chidori:  { id: "chidori",  name: "CHIDORI!",  dmg: 34, kb: 22, color: "#38bdf8", ms: 64, dashHit: true, pad: "padC" },
};

export const JUTSU_RECIPES = [
  { id: "fireball", name: "FIREBALL!", seq: ["OPEN", "FIST", "POINT"], glyphs: ["✋", "✊", "☝"], move: "fireball" },
  { id: "chidori",  name: "CHIDORI!",  seq: ["PEACE", "FIST", "ROCK"], glyphs: ["✌", "✊", "🤘"], move: "chidori" },
];

export function buildBodyTemplates() {
  const mk = (o = {}) => {
    const pts = {
      [NOSE]: [0.5, 0.17, -0.03], [L_SH]: [0.41, 0.28, 0], [R_SH]: [0.59, 0.28, 0],
      [L_EL]: o.le ?? [0.37, 0.4, 0], [R_EL]: o.re ?? [0.63, 0.4, 0],
      [L_WR]: o.lw ?? [0.36, 0.52, -0.02], [R_WR]: o.rw ?? [0.64, 0.52, -0.02],
      [L_HP]: [0.44, 0.54, 0], [R_HP]: [0.56, 0.54, 0], [L_KN]: [0.44, 0.72, 0], [R_KN]: [0.56, 0.72, 0],
      [L_AN]: [0.44, 0.9, 0], [R_AN]: [0.56, 0.9, 0],
    };
    const out = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0 }));
    for (const [k, v] of Object.entries(pts)) out[k] = { x: v[0], y: v[1], z: v[2], visibility: 1 };
    return normalizeLandmarks(out, true, 0.45);
  };
  return {
    guard: mk({ le: [0.39, 0.37, -0.08], lw: [0.45, 0.23, -0.14], re: [0.61, 0.37, -0.08], rw: [0.55, 0.23, -0.14] }),
    jab:   mk({ le: [0.39, 0.36, -0.06], lw: [0.44, 0.25, -0.1],  re: [0.62, 0.28, -0.16], rw: [0.65, 0.27, -0.34] }),
    upper: mk({ le: [0.38, 0.36, -0.05], lw: [0.43, 0.26, -0.08], re: [0.61, 0.21, -0.06], rw: [0.58, 0.06, -0.08] }),
  };
}

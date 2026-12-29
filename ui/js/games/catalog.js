// Registry of Motion Smash Game Discs (Manifold Console-inspired manifest aggregation).
import { SMASH_MANIFEST } from "./smash/manifest.js";
import { ZONES_MANIFEST } from "./zones/manifest.js";
import { EXPLORE_MANIFEST } from "./explore/manifest.js";
import { RACE_MANIFEST } from "./race/manifest.js";
import { PONG_MANIFEST } from "./pong/manifest.js";

export const GAME_DISCS = [
  SMASH_MANIFEST,
  ZONES_MANIFEST,
  EXPLORE_MANIFEST,
  RACE_MANIFEST,
  PONG_MANIFEST,
  {
    id: "zones_party",
    folder: "ui/js/games/zones",
    icon: "🎈",
    title: "Zones Rush (Disc Concept)",
    genre: "Family Microgame Party",
    status: "planned",
    splitScreen: true,
    twoPlayer: "2P split-screen reaction duels & rhythm bubbles",
    capabilities: ["hand.zones", "body.zones_future", "hand.2p_dropin"],
    controls: "Hand/body zones — zero memorization, instant fun for kids/family",
  },
  {
    id: "world_hop",
    folder: null,
    icon: "🍄",
    title: "Sky-Course 3D (Disc Concept)",
    genre: "Nintendo-style 3D Platformer",
    status: "planned",
    splitScreen: true,
    twoPlayer: "2P co-op stars & bouncing pads",
    capabilities: ["hand.pose", "hand.tilt", "hand.2p_dropin", "render.canvas3d"],
    controls: "PEACE+Tilt=Run · L-Shape=Jump · OK=Ground-Pound/Spin",
  },
];

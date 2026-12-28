// Manifold-style disc contract for Smash Arena (core fighter lives in ui/js/engine.js & renderer.js).
export const SMASH_MANIFEST = {
  id: "boxing",
  folder: "ui/js/games/smash",
  icon: "🥊",
  title: "Smash Arena",
  genre: "2P Stick-Figure Fighter",
  status: "playable",
  splitScreen: false,
  twoPlayer: "Shared stage (auto drop-in P2 hand)",
  capabilities: ["hand.pose", "hand.twist", "hand.2p_dropin", "render.stage2d", "audio.sfx"],
  controls: "FIST twist=Roll · SNAKE=A · FISH=Z · TEETH=B · L-Shape=Jump",
};

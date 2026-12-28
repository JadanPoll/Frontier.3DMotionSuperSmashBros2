// Manifold-style disc contract for All-Stars Turbo.
export const RACE_MANIFEST = {
  id: "race",
  folder: "ui/js/games/race",
  icon: "🏎",
  title: "All-Stars Turbo",
  genre: "Pseudo-3D Arcade Kart Racer",
  status: "playable",
  splitScreen: true,
  twoPlayer: "Auto split-screen drop-in when 2nd hand appears!",
  capabilities: ["hand.pose", "hand.tilt", "hand.2p_dropin", "render.pseudo3d"],
  controls: "Tilt(±14°)=Steer · OK=Gas · PEACE=Nitro · L-Shape=Hop · FIST=Brake",
};

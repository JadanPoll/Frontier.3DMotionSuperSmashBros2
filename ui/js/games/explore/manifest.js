// Manifold-style disc contract for Pal & Trail Explore.
export const EXPLORE_MANIFEST = {
  id: "loco3d",
  folder: "ui/js/games/explore",
  icon: "🧭",
  title: "Pal & Trail Explore",
  genre: "3D Creature-Catch / Adventure",
  status: "playable",
  splitScreen: true,
  twoPlayer: "Auto split-screen drop-in when 2nd hand appears!",
  capabilities: ["hand.pose", "hand.tilt", "hand.2p_dropin", "render.canvas3d", "audio.chime"],
  controls: "PEACE+Tilt(±14°)=Sprint & Turn · L-Shape=Jump · OK=Capture Orb · FIST=Brake · BACK=Crouch",
};

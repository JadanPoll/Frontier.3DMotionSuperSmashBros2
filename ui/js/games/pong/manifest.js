// Manifold-style disc contract for PongMaster 3D (motion-calibrated table tennis).
export const PONG_MANIFEST = {
  id: "pong",
  folder: "ui/js/games/pong",
  icon: "🏓",
  title: "PongMaster 3D",
  genre: "Motion-Calibrated 3D Table Tennis",
  status: "playable",
  splitScreen: true,
  twoPlayer: "Auto 2P split-screen duel when 2nd hand appears (each player sees their own end!)",
  capabilities: ["hand.pose", "hand.tilt", "hand.velocity", "hand.2p_dropin", "render.canvas3d"],
  controls: "Hand X/Y=Paddle · Tilt=Shot Angle & Spin · Velocity/FIST=Smash · BACK=Slice · L-Shape=Serve",
};

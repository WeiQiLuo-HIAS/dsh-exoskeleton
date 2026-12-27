const defaultMaxWorkers = Math.max(1, Math.min(8, Math.floor(Number(process.env.VITEST_MAX_WORKERS) || 2)));

export default {
  test: {
    maxWorkers: defaultMaxWorkers,
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.worktrees/**",
      "shells/antigravity/test/**",
      "apps/desktop/test/**",
      "daemon/dual-speed-room-ui.test.mjs",
      "daemon/room-thread-contract.test.mjs",
      "daemon/swarm-deploy.test.mjs",
      "daemon/team-swarm.test.mjs",
      "daemon/unified-relay.test.mjs",
      "daemon/wire-roundtrip.test.mjs",
    ],
  },
};

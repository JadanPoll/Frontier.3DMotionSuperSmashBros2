/**
 * Frontier Motion Smash — Single Source of Truth Version & GitHack Guard
 *
 * Sets window.SMASH_VERSION once for every page/module and updates any
 * [data-version-badge] element after DOM ready. On raw.githack.com, checks
 * commits/main at most once per 5 minutes per session to avoid hitting
 * GitHub's unauthenticated 60 req/hr API rate limit.
 */
(() => {
  'use strict';
  const REPO = 'JadanPoll/Frontier.3DMotionSuperSmashBros2';
  const BRANCH = 'main';
  const VERSION = '5.5.11';
  window.SMASH_VERSION = VERSION;

  const shaRe = /\/([a-f0-9]{40})\//i;
  const currentShaMatch = location.pathname.match(shaRe);
  const currentSha = currentShaMatch ? currentShaMatch[1].toLowerCase() : null;

  function applyBadges() {
    document.querySelectorAll('[data-version-badge]').forEach((badge) => {
      badge.textContent = `v${VERSION}` + (currentSha ? ` · ${currentSha.slice(0, 7)}` : '');
      badge.title = currentSha ? `Pinned commit ${currentSha}` : `Version ${VERSION}`;
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyBadges, { once: true });
  } else {
    applyBadges();
  }

  const isGithack = /(^|\.)githack\.com$/i.test(location.hostname);
  if (!isGithack) return;

  const guardKey = 'smash.latestCheck.global';
  const lastCheck = Number(sessionStorage.getItem(guardKey) || 0);
  if (Date.now() - lastCheck < 5 * 60 * 1000) return;

  sessionStorage.setItem(guardKey, String(Date.now()));
  fetch(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`, {
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json' },
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      const latestSha = data && typeof data.sha === 'string' ? data.sha.toLowerCase() : null;
      if (!latestSha || !/^[a-f0-9]{40}$/.test(latestSha)) return;
      if (currentSha === latestSha) return;

      const marker = '/Frontier.3DMotionSuperSmashBros2/';
      const idx = location.pathname.indexOf(marker);
      if (idx === -1) return;
      const afterRepo = location.pathname.slice(idx + marker.length);
      const relPath = afterRepo.replace(/^(?:refs\/heads\/[^/]+\/|[a-f0-9]{40}\/|main\/)/i, '');
      const target = `https://rawcdn.githack.com/${REPO}/${latestSha}/${relPath}${location.search}${location.hash}`;
      if (target !== location.href) location.replace(target);
    })
    .catch(() => {
      // Offline or rate-limited: stay on current copy silently.
    });
})();

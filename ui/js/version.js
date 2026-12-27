/**
 * Frontier Motion Smash — GitHack Latest-Commit Redirect & Version Guard
 *
 * When opened via raw.githack.com / rawcdn.githack.com, checks GitHub for the
 * latest commit SHA on `main` (cache: 'no-store') and redirects to the
 * immutable commit-pinned rawcdn.githack.com URL so CDN caching never serves
 * a stale HTML or JS module. Skips redirects on localhost / file://.
 */
(() => {
  'use strict';
  const REPO = 'JadanPoll/Frontier.3DMotionSuperSmashBros2';
  const BRANCH = 'main';
  const VERSION = '2.6.0';
  window.SMASH_VERSION = VERSION;

  const isGithack = /(^|\.)githack\.com$/i.test(location.hostname);
  const shaRe = /\/([a-f0-9]{40})\//i;
  const currentShaMatch = location.pathname.match(shaRe);
  const currentSha = currentShaMatch ? currentShaMatch[1].toLowerCase() : null;

  // Populate optional version label if the page provides [data-version-badge].
  const badge = document.querySelector('[data-version-badge]');
  if (badge) {
    badge.textContent = `v${VERSION}` + (currentSha ? ` · ${currentSha.slice(0, 7)}` : '');
    badge.title = currentSha ? `Pinned commit ${currentSha}` : `Version ${VERSION}`;
  }

  if (!isGithack) return;

  const guardKey = `smash.latestCheck.${location.pathname}`;
  const lastCheck = Number(sessionStorage.getItem(guardKey) || 0);
  if (Date.now() - lastCheck < 15000) return;

  fetch(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`, {
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json' },
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      const latestSha = data && typeof data.sha === 'string' ? data.sha.toLowerCase() : null;
      if (!latestSha || !/^[a-f0-9]{40}$/.test(latestSha)) return;
      if (currentSha === latestSha) return;

      // Preserve the repo-relative path (e.g. ui/index.html, ui/dojo.html, ui/puppet.html).
      const marker = `/Frontier.3DMotionSuperSmashBros2/`;
      const idx = location.pathname.indexOf(marker);
      if (idx === -1) return;
      const afterRepo = location.pathname.slice(idx + marker.length);
      // Strip leading commit SHA or branch prefix (e.g. main/, refs/heads/main/, <sha>/).
      const relPath = afterRepo.replace(/^(?:refs\/heads\/[^/]+\/|[a-f0-9]{40}\/|main\/)/i, '');
      const target = `https://rawcdn.githack.com/${REPO}/${latestSha}/${relPath}${location.search}${location.hash}`;

      sessionStorage.setItem(guardKey, String(Date.now()));
      if (target !== location.href) location.replace(target);
    })
    .catch(() => {
      // Offline or GitHub API rate-limited: stay on current copy silently.
    });
})();

// The five real projects behind the chips on the page, the README table and
// stores/projects.rl. Each has a dated snapshot in public/examples/<id>/: its
// lockfile at the pinned commit and npm's exact write-access lists, so the page
// shows the same numbers as the CLI (scripts/snapshot-projects.ts).
export interface RealProject { id: string; repo: string; title: string; sha: string }

export const PROJECTS: RealProject[] = [
  { id: "uptime-kuma", repo: "louislam/uptime-kuma", title: "Uptime Kuma", sha: "e24ab8732dc395234c8824c47a57465f86f9ecd1" },
  { id: "node-red", repo: "node-red/node-red", title: "Node-RED", sha: "cb41af94cd1e0bece24280e49b846ec5d6e85e47" },
  { id: "juice-shop", repo: "juice-shop/juice-shop", title: "OWASP Juice Shop", sha: "bbcf269708853b5b0456566e66f812e9104117cc" },
  { id: "jellyfin-web", repo: "jellyfin/jellyfin-web", title: "Jellyfin Web", sha: "6d967b1e8b1662bcbe03d27c41f391dd3288fcae" },
  { id: "nest", repo: "nestjs/nest", title: "NestJS", sha: "61580e2bd747fe8af8679443c27d856863701d25" },
];

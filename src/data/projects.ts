// The real projects behind the chips on the page, the README table and
// stores/projects.rl. Each has a dated snapshot in public/examples/<id>/: its
// lockfile at the pinned commit and npm's exact write-access lists, so the page
// shows the same numbers as the CLI (scripts/snapshot-projects.ts).
// lockfile: the file at the root of the repository. store: part of
// stores/projects.rl (the five npm projects measured together).
export interface RealProject { id: string; repo: string; title: string; sha: string; lockfile: "package-lock.json" | "pnpm-lock.yaml" | "yarn.lock"; store: boolean }

export const PROJECTS: RealProject[] = [
  { id: "uptime-kuma", lockfile: "package-lock.json", store: true, repo: "louislam/uptime-kuma", title: "Uptime Kuma", sha: "e24ab8732dc395234c8824c47a57465f86f9ecd1" },
  { id: "node-red", lockfile: "package-lock.json", store: true, repo: "node-red/node-red", title: "Node-RED", sha: "cb41af94cd1e0bece24280e49b846ec5d6e85e47" },
  { id: "juice-shop", lockfile: "package-lock.json", store: true, repo: "juice-shop/juice-shop", title: "OWASP Juice Shop", sha: "bbcf269708853b5b0456566e66f812e9104117cc" },
  { id: "jellyfin-web", lockfile: "package-lock.json", store: true, repo: "jellyfin/jellyfin-web", title: "Jellyfin Web", sha: "6d967b1e8b1662bcbe03d27c41f391dd3288fcae" },
  { id: "nest", lockfile: "package-lock.json", store: true, repo: "nestjs/nest", title: "NestJS", sha: "61580e2bd747fe8af8679443c27d856863701d25" },
  { id: "outline", lockfile: "yarn.lock", store: false, repo: "outline/outline", title: "Outline (Yarn)", sha: "f43e077389a4614d0aa54fc056fee2f7ff9dc4e9" },
  { id: "excalidraw", lockfile: "pnpm-lock.yaml", store: false, repo: "excalidraw/excalidraw", title: "Excalidraw (pnpm)", sha: "c2fe379867cca5c275efa78a443b20fdcf02af0d" },
];

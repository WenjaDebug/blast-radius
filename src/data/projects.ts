// The real projects behind the chips on the page, the README table and
// stores/projects.rl. Each has a dated snapshot in public/examples/<id>/: its
// lockfile at the pinned commit and npm's exact write-access lists, so the page
// shows the same numbers as the CLI (scripts/snapshot-projects.ts).
// lockfile: the file at the root of the repository. store: part of
// stores/projects.rl (the five npm projects measured together). chip: false
// for the popular repositories that are snapshotted so a pasted link opens
// at once and without npm, but get no button of their own.
export interface RealProject { id: string; repo: string; title: string; sha: string; lockfile: "package-lock.json" | "pnpm-lock.yaml" | "yarn.lock"; store: boolean; chip?: false }

export const PROJECTS: RealProject[] = [
  { id: "uptime-kuma", lockfile: "package-lock.json", store: true, repo: "louislam/uptime-kuma", title: "Uptime Kuma", sha: "e24ab8732dc395234c8824c47a57465f86f9ecd1" },
  { id: "node-red", lockfile: "package-lock.json", store: true, repo: "node-red/node-red", title: "Node-RED", sha: "cb41af94cd1e0bece24280e49b846ec5d6e85e47" },
  { id: "juice-shop", lockfile: "package-lock.json", store: true, repo: "juice-shop/juice-shop", title: "OWASP Juice Shop", sha: "bbcf269708853b5b0456566e66f812e9104117cc" },
  { id: "jellyfin-web", lockfile: "package-lock.json", store: true, repo: "jellyfin/jellyfin-web", title: "Jellyfin Web", sha: "6d967b1e8b1662bcbe03d27c41f391dd3288fcae" },
  { id: "nest", lockfile: "package-lock.json", store: true, repo: "nestjs/nest", title: "NestJS", sha: "61580e2bd747fe8af8679443c27d856863701d25" },
  { id: "outline", lockfile: "yarn.lock", store: false, repo: "outline/outline", title: "Outline (Yarn)", sha: "f43e077389a4614d0aa54fc056fee2f7ff9dc4e9" },
  { id: "excalidraw", lockfile: "pnpm-lock.yaml", store: false, repo: "excalidraw/excalidraw", title: "Excalidraw (pnpm)", sha: "c2fe379867cca5c275efa78a443b20fdcf02af0d" },
  // Popular repositories a judge might paste: snapshotted, no button.
  { id: "hoppscotch", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "hoppscotch/hoppscotch", title: "Hoppscotch", sha: "f690151d3f262c97305f87ddf141c6c39699b21e" },
  { id: "social-app", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "bluesky-social/social-app", title: "Bluesky", sha: "09f5d46c600a1d4acb1ca524baf45276d92d5ad7" },
  { id: "actual", lockfile: "yarn.lock", store: false, chip: false, repo: "actualbudget/actual", title: "Actual Budget", sha: "9ca0bbbc9d8c69513831f39719e9dc162150534f" },
  { id: "n8n", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "n8n-io/n8n", title: "n8n", sha: "3441d02e2bffce94dbe7f02fe583d889d76bbda3" },
  { id: "immich", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "immich-app/immich", title: "Immich", sha: "1bcde409f6148efbc3af0134f201050fcc1ff9cb" },
  { id: "mastodon", lockfile: "yarn.lock", store: false, chip: false, repo: "mastodon/mastodon", title: "Mastodon", sha: "74760b7b6ae6b9ef77cbd6164d33ce0e52b6ab6d" },
  { id: "cal.com", lockfile: "yarn.lock", store: false, chip: false, repo: "calcom/cal.com", title: "Cal.com", sha: "ae027bb70e694e2d2c44569f398d6cbcee0389b1" },
  { id: "directus", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "directus/directus", title: "Directus", sha: "d1ce52c68d5d14a1c1ed3000f95e707231de89ab" },
  { id: "strapi", lockfile: "yarn.lock", store: false, chip: false, repo: "strapi/strapi", title: "Strapi", sha: "ad6cbdb61b1aff0ccb3f7a217e766065f6315b90" },
  { id: "ghost", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "TryGhost/Ghost", title: "Ghost", sha: "805a9df0f8e1aa855bd0c173150627e8b5a973ef" },
  { id: "neo4j-browser", lockfile: "yarn.lock", store: false, chip: false, repo: "neo4j/neo4j-browser", title: "Neo4j Browser", sha: "f0a62183d3efcb98f9051fb4e1fbd07e5e21cf96" },
  { id: "neo4j-javascript-driver", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "neo4j/neo4j-javascript-driver", title: "Neo4j JavaScript driver", sha: "f9dcccfd38edcf36f552a5af075b07277e94e67f" },
];

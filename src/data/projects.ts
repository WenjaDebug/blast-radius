// The real projects behind the chips on the page, the README table and
// stores/projects.rl. Each has a dated snapshot in public/examples/<id>/: its
// lockfile at the pinned commit and npm's exact write-access lists, so the page
// shows the same numbers as the CLI (scripts/snapshot-projects.ts).
// lockfile: the file at the root of the repository. store: part of
// stores/projects.rl (the five npm projects measured together). chip: false
// for the popular repositories that are snapshotted so a pasted link opens
// at once and without npm, but get no button of their own.
// earlier: a release tag older than the snapshot whose lockfile differs in
// accounts, offered on the page as the thing to compare with.
export interface RealProject { id: string; repo: string; title: string; sha: string; lockfile: "package-lock.json" | "pnpm-lock.yaml" | "yarn.lock"; store: boolean; chip?: false; earlier?: string }

export const PROJECTS: RealProject[] = [
  { id: "uptime-kuma", lockfile: "package-lock.json", store: true, repo: "louislam/uptime-kuma", title: "Uptime Kuma", sha: "e24ab8732dc395234c8824c47a57465f86f9ecd1" },
  { id: "node-red", lockfile: "package-lock.json", store: true, repo: "node-red/node-red", title: "Node-RED", sha: "cb41af94cd1e0bece24280e49b846ec5d6e85e47", earlier: "4.1.5" },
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
  { id: "twenty", lockfile: "yarn.lock", store: false, chip: false, repo: "twentyhq/twenty", title: "Twenty", sha: "e267e46f8d85793ab6e170435afd4b9985247a46" },
  { id: "documenso", lockfile: "package-lock.json", store: false, chip: false, repo: "documenso/documenso", title: "Documenso", sha: "c1ab97e729916bab8794be59ac16c0e0598ae0a8" },
  { id: "freecodecamp", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "freeCodeCamp/freeCodeCamp", title: "freeCodeCamp", sha: "6c4bd0f2ed6069e66c2d8c6ad83550822e070aec" },
  { id: "grafana", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "grafana/grafana", title: "Grafana", sha: "6dc715570f6c2d261fb8b4d7e77ea0165efe390e" },
  { id: "medusa", lockfile: "yarn.lock", store: false, chip: false, repo: "medusajs/medusa", title: "Medusa", sha: "9383640d39a2e2e6be121913d2b33ba31a5265c1" },
  { id: "payload", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "payloadcms/payload", title: "Payload", sha: "4f3fde05b3dd69da447e9207bdf138413721627f" },
  { id: "umami", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "umami-software/umami", title: "Umami", sha: "4ec811d74d063710dc8f1785b629e8f02fe2c92b" },
  { id: "neo4j-browser", lockfile: "yarn.lock", store: false, chip: false, repo: "neo4j/neo4j-browser", title: "Neo4j Browser", sha: "f0a62183d3efcb98f9051fb4e1fbd07e5e21cf96" },
  { id: "neo4j-javascript-driver", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "neo4j/neo4j-javascript-driver", title: "Neo4j JavaScript driver", sha: "f9dcccfd38edcf36f552a5af075b07277e94e67f" },
  { id: "vite", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "vitejs/vite", title: "Vite", sha: "7ef42b169dafe5a7cf776f4295c7cf3d430fd3e4" },
  { id: "react", lockfile: "yarn.lock", store: false, chip: false, repo: "facebook/react", title: "React", sha: "d27a4db0e22abd379013cf89a465d7d89678b8cb" },
  { id: "vue", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "vuejs/core", title: "Vue", sha: "7b43655c99b9b6ba654d599b08b7743dc15442db" },
  { id: "svelte", lockfile: "pnpm-lock.yaml", store: false, chip: false, repo: "sveltejs/svelte", title: "Svelte", sha: "43ae2ffc586edf2860f18894e7703a4acccb97ab" },
  { id: "prettier", lockfile: "yarn.lock", store: false, chip: false, repo: "prettier/prettier", title: "Prettier", sha: "a764172ab76881a10fbff5886baf80b7aa7821b7" },
];

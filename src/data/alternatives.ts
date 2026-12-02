// Well-known lighter alternatives, to try when the fix plan names a package.
// `to` is the npm package to try instead; an empty `to` means Node.js (22 or
// newer) has it built in, so the dependency can simply go. These are leads to
// measure, not advice: the CLI measures each one (`--replace old=new`), and a
// replacement can bring more accounts than it removes.
export interface Alternative { to: string; why: string }

export const ALTERNATIVES: Record<string, Alternative> = {
  axios: { to: "", why: "fetch is built into Node.js 18 and newer" },
  "node-fetch": { to: "", why: "fetch is built into Node.js 18 and newer" },
  got: { to: "", why: "fetch is built into Node.js 18 and newer" },
  request: { to: "", why: "deprecated; fetch is built into Node.js 18 and newer" },
  dotenv: { to: "", why: "node --env-file reads .env files since Node.js 20.6" },
  uuid: { to: "", why: "crypto.randomUUID() is built into Node.js" },
  rimraf: { to: "", why: "fs.rm(path, { recursive: true }) is built into Node.js" },
  mkdirp: { to: "", why: "fs.mkdir(path, { recursive: true }) is built into Node.js" },
  "body-parser": { to: "", why: "express.json() and express.urlencoded() are built into Express" },
  sqlite3: { to: "", why: "node:sqlite is built into Node.js 22.5 and newer" },
  "better-sqlite3": { to: "", why: "node:sqlite is built into Node.js 22.5 and newer" },
  chalk: { to: "", why: "util.styleText is built into Node.js 20.12 and newer" },
  winston: { to: "pino", why: "a logger with fewer dependencies" },
  moment: { to: "dayjs", why: "a small date library with a similar API" },
  lodash: { to: "es-toolkit", why: "a modern utility library without dependencies" },
  jsonwebtoken: { to: "jose", why: "JWTs without dependencies" },
  bcrypt: { to: "bcryptjs", why: "pure JavaScript, no native build" },
  express: { to: "fastify", why: "another web framework (measure it: it may bring more accounts)" },
};

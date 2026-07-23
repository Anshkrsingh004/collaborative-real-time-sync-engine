/**
 * Mint an access token from the command line.
 *
 *   AUTH_SECRET=... npm run mint --workspace @collab/server -- \
 *     --name "Ada" --rooms "demo:write,secret:read" --ttl 3600
 *
 * Use --rooms "*" to grant write access to every room.
 */
import { signToken, type AccessClaims, type Role } from "./auth.js";

const secret = process.env.AUTH_SECRET;
if (!secret) {
  console.error("error: set AUTH_SECRET in the environment first");
  process.exit(1);
}

function flag(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

const name = flag("name", "Anonymous");
const sub = flag("sub", `user-${Math.random().toString(36).slice(2, 8)}`);
const ttl = Number(flag("ttl", "3600"));
const roomsArg = flag("rooms", "*");

let rooms: AccessClaims["rooms"];
if (roomsArg === "*") {
  rooms = "*";
} else {
  rooms = {};
  for (const pair of roomsArg.split(",")) {
    const [room, role] = pair.split(":");
    if (room) rooms[room] = (role === "read" ? "read" : "write") as Role;
  }
}

const token = signToken({ sub, name, rooms }, secret, ttl);
console.log(token);

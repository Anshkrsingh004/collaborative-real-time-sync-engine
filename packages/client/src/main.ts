import { EditorView, basicSetup } from "codemirror";
import { Compartment, EditorState } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript";
import { oneDark } from "@codemirror/theme-one-dark";
import { CollabConnection } from "./collab.js";
import { remoteCursorsField, type RemotePeer } from "./remote-cursors.js";

// --------------------------------------------------------------- identity
const ADJECTIVES = [
  "Swift", "Lunar", "Neon", "Cosmic", "Quartz",
  "Vivid", "Turbo", "Amber", "Cobalt", "Zen",
];
const CREATURES = [
  "Otter", "Falcon", "Lynx", "Koala", "Heron",
  "Ibis", "Panda", "Raven", "Tapir", "Wren",
];

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

function getName(): string {
  const stored = sessionStorage.getItem("collab-name");
  if (stored) return stored;
  const name = `${pick(ADJECTIVES)} ${pick(CREATURES)}`;
  sessionStorage.setItem("collab-name", name);
  return name;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

// --------------------------------------------------------------- config
const params = new URLSearchParams(location.search);
const room = params.get("room") ?? (location.hash.replace("#", "") || "demo");
// In dev the sync server is a separate process on :8080; in production the same
// instance serves both the UI and the WebSocket, so use the current origin.
const defaultHost = import.meta.env.DEV ? `${location.hostname}:8080` : location.host;
const serverHost = params.get("server") ?? defaultHost;
const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${serverHost}`;
const token = params.get("token") ?? undefined;
const myName = getName();

// --------------------------------------------------------------- DOM refs
const $ = (id: string) => document.getElementById(id)!;
const statusEl = $("status");
const statusText = $("status-text");
const peersEl = $("peers");
const roomNameEl = $("room-name");
const syncStateEl = $("sync-state");
const revisionEl = $("revision");
const meEl = $("me");

roomNameEl.textContent = room;
document.title = `#${room} · SyncForge`;

let myColor = "#7c5cff";

function renderPeers(others: RemotePeer[]): void {
  peersEl.innerHTML = "";
  const me: RemotePeer = {
    clientId: "me",
    name: `${myName} (you)`,
    color: myColor,
    ranges: [],
  };
  for (const peer of [me, ...others]) {
    const avatar = document.createElement("div");
    avatar.className = "peer-avatar" + (peer.clientId === "me" ? " is-you" : "");
    avatar.style.background = peer.color;
    avatar.textContent = initials(peer.name);
    avatar.setAttribute("data-tip", peer.name);
    peersEl.appendChild(avatar);
  }
}

function setStatus(status: "connecting" | "connected" | "disconnected"): void {
  statusEl.className = `status status--${status}`;
  statusText.textContent =
    status === "connected"
      ? "Connected"
      : status === "connecting"
        ? "Connecting…"
        : "Reconnecting…";
}

// --------------------------------------------------------------- theme
const syncTheme = EditorView.theme(
  {
    "&": { backgroundColor: "transparent", color: "#e7e9f2", height: "100%" },
    ".cm-content": { caretColor: "#7c5cff", padding: "16px 0" },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#7c5cff",
      borderLeftWidth: "2px",
    },
    ".cm-activeLine": { backgroundColor: "rgba(255,255,255,0.03)" },
    ".cm-activeLineGutter": { backgroundColor: "rgba(255,255,255,0.03)" },
    ".cm-gutters": { backgroundColor: "transparent" },
    ".cm-selectionBackground": { backgroundColor: "rgba(124,92,255,0.22)" },
    "&.cm-focused .cm-selectionBackground": {
      backgroundColor: "rgba(124,92,255,0.30)",
    },
    ".cm-line": { padding: "0 16px" },
  },
  { dark: true },
);

// --------------------------------------------------------------- wire up
const editable = new Compartment();

const collab = new CollabConnection({
  url: wsUrl,
  room,
  name: myName,
  token,
  callbacks: {
    onStatus: setStatus,
    onWelcome: ({ color, role }) => {
      myColor = color;
      meEl.textContent = role === "read" ? `${myName} · read-only` : myName;
      meEl.style.color = color;
      renderPeers([]);
      // Enforce read-only access in the editor when the server says so.
      view.dispatch({
        effects: editable.reconfigure(EditorView.editable.of(role !== "read")),
      });
    },
    onPeers: renderPeers,
    onSync: (state, revision) => {
      revisionEl.textContent = String(revision);
      const synced = state === "synchronized";
      syncStateEl.textContent = synced ? "synchronized" : "syncing…";
      syncStateEl.className = "stat-value " + (synced ? "is-synced" : "is-pending");
    },
  },
});

const view = new EditorView({
  parent: $("editor"),
  state: EditorState.create({
    doc: "",
    extensions: [
      basicSetup,
      javascript({ typescript: true }),
      oneDark,
      syncTheme,
      remoteCursorsField,
      editable.of(EditorView.editable.of(true)),
      EditorView.updateListener.of((update) => collab.handleUpdate(update)),
      EditorView.lineWrapping,
    ],
  }),
});

collab.setView(view);
collab.start();

meEl.textContent = myName;
renderPeers([]);

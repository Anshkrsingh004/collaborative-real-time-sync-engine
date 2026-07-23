import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import { StateEffect, StateField, type Range } from "@codemirror/state";
import type { SelectionRange } from "@collab/protocol";

/** A remote peer whose cursor / selection should be drawn in our editor. */
export interface RemotePeer {
  clientId: string;
  name: string;
  color: string;
  ranges: SelectionRange[];
}

/** Effect that replaces the full set of remote peers to render. */
export const setRemotePeers = StateEffect.define<RemotePeer[]>();

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** A blinking caret with a floating name tag, drawn at a peer's cursor. */
class CaretWidget extends WidgetType {
  constructor(
    readonly color: string,
    readonly name: string,
  ) {
    super();
  }

  override eq(other: CaretWidget): boolean {
    return other.color === this.color && other.name === this.name;
  }

  override toDOM(): HTMLElement {
    const wrap = document.createElement("span");
    wrap.className = "remote-caret show-label";
    wrap.style.setProperty("--caret-color", this.color);

    const label = document.createElement("span");
    label.className = "remote-caret-label";
    label.textContent = this.name;
    wrap.appendChild(label);
    return wrap;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

function buildDecorations(peers: RemotePeer[], docLength: number): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const clamp = (n: number) => Math.max(0, Math.min(docLength, n));

  for (const peer of peers) {
    for (const range of peer.ranges) {
      const anchor = clamp(range.anchor);
      const head = clamp(range.head);
      const from = Math.min(anchor, head);
      const to = Math.max(anchor, head);

      if (from !== to) {
        ranges.push(
          Decoration.mark({
            class: "remote-selection",
            attributes: { style: `background:${hexToRgba(peer.color, 0.22)}` },
          }).range(from, to),
        );
      }

      ranges.push(
        Decoration.widget({
          widget: new CaretWidget(peer.color, peer.name),
          side: 1,
        }).range(head),
      );
    }
  }

  return Decoration.set(ranges, true);
}

/** Editor state field holding the remote-cursor decorations. */
export const remoteCursorsField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(deco, tr) {
    // Keep existing carets roughly positioned as the local doc changes…
    deco = deco.map(tr.changes);
    // …then rebuild whenever fresh presence arrives.
    for (const effect of tr.effects) {
      if (effect.is(setRemotePeers)) {
        deco = buildDecorations(effect.value, tr.state.doc.length);
      }
    }
    return deco;
  },
  provide: (field) => EditorView.decorations.from(field),
});

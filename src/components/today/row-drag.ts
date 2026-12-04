import type { CSSProperties, ReactNode } from "react";
import type { Ranked, TodoItem } from "@/domain/priority";
import type { RowMove } from "./row-menu";

/** What a draggable list gives its row: the node to move and the grip to put in it. */
export type RowDrag = {
  ref: (node: HTMLElement | null) => void;
  style: CSSProperties;
  dragging: boolean;
  handle: ReactNode;
};

export type RowProps<T extends TodoItem = TodoItem> = {
  item: Ranked<T>;
  pinned: boolean;
  move: RowMove | null;
  drag?: RowDrag;
};

/** The lifted row: opaque and above its neighbours. */
export const DRAGGING = "relative z-20 bg-card shadow-lg";

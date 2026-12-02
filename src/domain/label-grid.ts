/**
 * Cut-out device labels on plain A4 paper: 2 columns × 5 rows of 99×55 mm cards,
 * 6 mm side margins and 11 mm top/bottom margins (6 + 2·99 + 6 = 210; 11 + 5·55 + 11 = 297).
 */
export const LABEL_GRID = {
  pageWidthMm: 210,
  pageHeightMm: 297,
  widthMm: 99,
  heightMm: 55,
  columns: 2,
  rows: 5,
  marginXMm: 6,
  marginYMm: 11,
} as const;

export const LABELS_PER_PAGE = LABEL_GRID.columns * LABEL_GRID.rows;

export type LabelSlot = { page: number; xMm: number; yMm: number };

/** Top-left corner (mm from the page's top-left) of each of `count` labels, row by row. */
export function labelGrid(count: number): LabelSlot[] {
  const g = LABEL_GRID;
  return Array.from({ length: Math.max(0, Math.floor(count)) }, (_, i) => {
    const k = i % LABELS_PER_PAGE;
    return {
      page: Math.floor(i / LABELS_PER_PAGE),
      xMm: g.marginXMm + (k % g.columns) * g.widthMm,
      yMm: g.marginYMm + Math.floor(k / g.columns) * g.heightMm,
    };
  });
}

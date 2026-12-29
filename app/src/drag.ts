/**
 * Shared drag payload for “drag papers onto a folder/tag”.
 * One string-array JSON keeps table rows, cards and taxonomy targets decoupled.
 */
export const PAPER_DRAG_TYPE = "application/x-moonlight-paper-ids";
export const CATEGORY_DRAG_TYPE = "application/x-moonlight-category-id";

export function setPaperDragData(dataTransfer: DataTransfer, ids: string[]) {
  dataTransfer.setData(PAPER_DRAG_TYPE, JSON.stringify(ids));
  dataTransfer.setData("text/plain", ids.join(","));
  dataTransfer.effectAllowed = "copyMove";
}

export function readPaperDragData(dataTransfer: DataTransfer): string[] {
  try {
    const parsed = JSON.parse(dataTransfer.getData(PAPER_DRAG_TYPE) || "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string" && !!id) : [];
  } catch {
    return [];
  }
}

export function isPaperDrag(dataTransfer: DataTransfer): boolean {
  return Array.from(dataTransfer.types || []).includes(PAPER_DRAG_TYPE);
}

export function setCategoryDragData(dataTransfer: DataTransfer, id: string) {
  dataTransfer.setData(CATEGORY_DRAG_TYPE, id);
  dataTransfer.effectAllowed = "move";
}

export function readCategoryDragData(dataTransfer: DataTransfer): string {
  return dataTransfer.getData(CATEGORY_DRAG_TYPE).trim();
}

export function isCategoryDrag(dataTransfer: DataTransfer): boolean {
  return Array.from(dataTransfer.types || []).includes(CATEGORY_DRAG_TYPE);
}

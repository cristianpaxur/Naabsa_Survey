export interface PhotoAssignment {
  id: string;
  slot_id: string | null;
  position: number;
  crop: { x: number; y: number; width: number; height: number } | null;
  processed_path: string | null;
  status: string;
  ai_suggested: boolean;
}

export type PhotoCrop = NonNullable<PhotoAssignment['crop']>;

/** Frações da imagem processada. Aceita só a tolerância de arredondamento do editor. */
export function isValidPhotoCrop(value: unknown): value is PhotoCrop {
  if (!value || typeof value !== 'object') return false;
  const { x, y, width, height } = value as PhotoCrop;
  return [x, y, width, height].every(n => Number.isFinite(n) && n >= 0 && n <= 1) &&
    x < 1 && y < 1 && width > 0 && height > 0 &&
    x + width <= 1.000001 && y + height <= 1.000001;
}

/** Stable input for optimistic photo synchronization, independent of row order. */
export function serializePhotoAssignments(
  photos: readonly PhotoAssignment[],
): string {
  return JSON.stringify(
    [...photos]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((photo) => [
        photo.id,
        photo.slot_id,
        photo.position,
        photo.crop
          ? [photo.crop.x, photo.crop.y, photo.crop.width, photo.crop.height]
          : null,
        photo.processed_path,
        photo.status,
        photo.ai_suggested,
      ]),
  );
}
